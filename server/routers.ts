import { COOKIE_NAME } from "@shared/const";
import { readdir, readFile } from "fs/promises";
import { join } from "path";
import { networkInterfaces } from "os";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, protectedProcedure, router } from "./_core/trpc";
import { z } from "zod";
import { getDb } from "./db";
import {
  channels,
  episodes,
  streamConfigs,
  qamConfig,
  streamLogs,
  conversionJobs as conversionJobRows,
} from "../drizzle/schema";
import { eq, asc, desc, and } from "drizzle-orm";
import { streamEngine } from "./streamEngine";
import { probeDurationSeconds } from "./mediaProbe";
import { isVideoFile } from "./mediaTypes";
import { preparePlayableFile, referenceRasterForChannel, type Raster } from "./mediaIngest";
import { ensureChannelUploadFolder } from "./uploadPaths";
import { TRPCError } from "@trpc/server";
import {
  findLocalTarget,
  inSameSubnet,
  localTargets,
  routeDeviceFor,
  subnetLabel,
  targetForOutputs,
  unreachableMessage,
  isUsbInterface,
  isMulticastIpv4,
} from "./netTargets";
import { runOutputTest } from "./outputTest";
import { discoverModulators } from "./outputDiscovery";
import { readSystemStats, getMetricHistory } from "./systemInfo";
import { usageSummary } from "./usage";
import { getDownloadQueueStatus } from "./downloadQueue";
import { getTaskManagerStatus } from "./taskManager";

/** Background playlist conversion jobs, one per channel. */
type ConversionItemState = "pending" | "converting" | "done" | "already" | "failed" | "interrupted";

interface ConversionItem {
  episodeId: number;
  state: ConversionItemState;
}

interface ConversionJob {
  running: boolean;
  total: number;
  done: number;
  converted: number;
  already: number;
  failed: number;
  currentEpisodeId: number | null;
  currentFilename: string | null;
  currentPercent: number;
  items: ConversionItem[];
  interrupted: boolean;
  startedAt: string | null;
  finishedAt: string | null;
}

/** Jobs of this process; the database keeps the last known state of each. */
const liveConversionJobs = new Map<number, ConversionJob>();

function emptyConversionJob(): ConversionJob {
  return {
    running: false,
    total: 0,
    done: 0,
    converted: 0,
    already: 0,
    failed: 0,
    currentEpisodeId: null,
    currentFilename: null,
    currentPercent: 0,
    items: [],
    interrupted: false,
    startedAt: null,
    finishedAt: null,
  };
}

function conversionJobFromRow(row: typeof conversionJobRows.$inferSelect): ConversionJob {
  let items: ConversionItem[] = [];
  try {
    const parsed: unknown = JSON.parse(row.items);
    if (Array.isArray(parsed)) {
      items = parsed.filter(
        (item): item is ConversionItem =>
          typeof item === "object" &&
          item !== null &&
          typeof (item as ConversionItem).episodeId === "number"
      );
    }
  } catch {
    items = [];
  }

  return {
    running: row.running,
    total: row.total,
    done: row.done,
    converted: row.converted,
    already: row.already,
    failed: row.failed,
    currentEpisodeId: row.currentEpisodeId ?? null,
    currentFilename: row.currentFilename ?? null,
    currentPercent: row.currentPercent,
    items,
    interrupted: row.interrupted,
    startedAt: row.startedAt ?? null,
    finishedAt: row.finishedAt ?? null,
  };
}

/** Persist the job so its progress is still readable after a restart. */
async function saveConversionJob(channelId: number, job: ConversionJob): Promise<void> {
  const db = getDb();
  if (!db) return;
  const values = {
    running: job.running,
    total: job.total,
    done: job.done,
    converted: job.converted,
    already: job.already,
    failed: job.failed,
    currentEpisodeId: job.currentEpisodeId,
    currentFilename: job.currentFilename,
    currentPercent: job.currentPercent,
    items: JSON.stringify(job.items),
    interrupted: job.interrupted,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  };
  try {
    const existing = await db
      .select({ id: conversionJobRows.id })
      .from(conversionJobRows)
      .where(eq(conversionJobRows.channelId, channelId))
      .limit(1);
    if (existing.length === 0) {
      await db.insert(conversionJobRows).values({ channelId, ...values });
    } else {
      await db.update(conversionJobRows).set(values).where(eq(conversionJobRows.channelId, channelId));
    }
  } catch (error) {
    // Progress reporting must never take a conversion down with it
    console.warn(`[Conversion] Could not persist job for channel ${channelId}:`, (error as Error).message);
  }
}

export function isValidIpv4(value: string): boolean {
  const octets = value.split(".");
  return (
    octets.length === 4 &&
    octets.every(
      (octet) =>
        /^\d{1,3}$/.test(octet) &&
        (octet === "0" || !octet.startsWith("0")) &&
        Number(octet) >= 0 &&
        Number(octet) <= 255
    )
  );
}

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query((opts) => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),

  // ─── Channels ─────────────────────────────────────────────────────────────
  channels: router({
    list: publicProcedure.query(async () => {
      const db = getDb();
      if (!db) return [];
      const rows = await db.select().from(channels).orderBy(asc(channels.channelNumber));
      // Merge live states
      return rows.map((ch) => {
        const state = streamEngine.getState(ch.id);
        return {
          ...ch,
          status: state?.status ?? ch.status,
          currentEpisodeIndex: state?.currentEpisodeIndex ?? ch.currentEpisodeIndex,
          currentEpisodeName: state?.currentEpisodeName ?? ch.currentEpisodeName ?? "",
          elapsedSeconds: state?.elapsedSeconds ?? ch.elapsedSeconds,
          totalSeconds: state?.totalSeconds ?? ch.totalSeconds,
        };
      });
    }),

    get: publicProcedure.input(z.object({ id: z.number() })).query(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const [ch] = await db.select().from(channels).where(eq(channels.id, input.id)).limit(1);
      if (!ch) throw new TRPCError({ code: "NOT_FOUND" });
      const state = streamEngine.getState(ch.id);
      return {
        ...ch,
        status: state?.status ?? ch.status,
        currentEpisodeIndex: state?.currentEpisodeIndex ?? ch.currentEpisodeIndex,
        currentEpisodeName: state?.currentEpisodeName ?? ch.currentEpisodeName ?? "",
        elapsedSeconds: state?.elapsedSeconds ?? ch.elapsedSeconds,
        totalSeconds: state?.totalSeconds ?? ch.totalSeconds,
      };
    }),

    create: publicProcedure
      .input(
        z.object({
          name: z.string().trim().min(1, "Channel name is required").max(60),
          channelNumber: z.number().int().min(1).max(1000).optional(),
          folderPath: z.string().optional(),
          streamUrl: z.string().trim().max(2048).optional(),
        })
      )
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        const existing = await db.select({ channelNumber: channels.channelNumber }).from(channels);
        const used = new Set(existing.map((c) => c.channelNumber));

        let channelNumber = input.channelNumber;
        if (channelNumber === undefined) {
          channelNumber = 1;
          while (used.has(channelNumber)) channelNumber += 1;
        } else if (used.has(channelNumber)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `Channel number ${channelNumber} is already in use`,
          });
        }

        // Create the channel's upload folder immediately when the NAS upload root
        // is available; otherwise keep the configured root null so uploads still
        // use the fallback per-channel path.
        const streamUrl = input.streamUrl?.trim() || null;
        if (streamUrl && !/^https?:\/\//i.test(streamUrl)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Live stream URL must start with http:// or https://" });
        }

        const uploadFolder = await ensureChannelUploadFolder(channelNumber);
        await db.insert(channels).values({
          name: input.name,
          channelNumber,
          folderPath: input.folderPath?.trim() || uploadFolder || null,
          streamUrl,
          status: "idle",
        });

        const [created] = await db
          .select({ id: channels.id, channelNumber: channels.channelNumber })
          .from(channels)
          .where(eq(channels.channelNumber, channelNumber))
          .limit(1);
        if (!created) {
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not create channel" });
        }

        // startChannel() requires a stream config row — insert the defaults so a
        // new channel can be started (and edited) right away.
        await db.insert(streamConfigs).values({ channelId: created.id });

        return { success: true, id: created.id, channelNumber: created.channelNumber };
      }),

    update: publicProcedure
      .input(
        z.object({
          id: z.number(),
          name: z.string().trim().min(1, "Channel name is required").max(60).optional(),
          folderPath: z.string().optional(),
          streamUrl: z.string().trim().max(2048).nullable().optional(),
          loopEnabled: z.boolean().optional(),
        })
      )
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const { id, ...data } = input;
        if (data.streamUrl !== undefined) {
          data.streamUrl = data.streamUrl?.trim() || null;
          if (data.streamUrl && !/^https?:\/\//i.test(data.streamUrl)) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Live stream URL must start with http:// or https://" });
          }
        }
        await db.update(channels).set(data).where(eq(channels.id, id));
        return { success: true };
      }),

    delete: publicProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [channel] = await db
          .select()
          .from(channels)
          .where(eq(channels.id, input.id))
          .limit(1);
        if (!channel) throw new TRPCError({ code: "NOT_FOUND", message: "Channel not found" });

        // Stop the stream first so no FFmpeg process keeps feeding a removed channel
        await streamEngine.stopChannel(input.id);

        await db.delete(episodes).where(eq(episodes.channelId, input.id));
        await db.delete(streamConfigs).where(eq(streamConfigs.channelId, input.id));
        await db.delete(streamLogs).where(eq(streamLogs.channelId, input.id));
        await db.delete(conversionJobRows).where(eq(conversionJobRows.channelId, input.id));
        await db.delete(channels).where(eq(channels.id, input.id));
        liveConversionJobs.delete(input.id);

        return { success: true, name: channel.name, channelNumber: channel.channelNumber };
      }),

    start: publicProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return streamEngine.startChannel(input.id);
      }),

    stop: publicProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return streamEngine.stopChannel(input.id);
      }),

    restart: publicProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return streamEngine.restartChannel(input.id);
      }),

    skipEpisode: publicProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return streamEngine.skipEpisode(input.id);
      }),

    playEpisode: publicProcedure
      .input(z.object({ id: z.number(), episodeId: z.number() }))
      .mutation(async ({ input }) => {
        return streamEngine.playEpisode(input.id, input.episodeId);
      }),

    resume: publicProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return streamEngine.resumeChannel(input.id);
      }),

    resumeAll: publicProcedure.mutation(async () => {
      return streamEngine.resumeAll();
    }),

    startAll: publicProcedure.mutation(async () => {
      await streamEngine.startAll();
      return { success: true };
    }),

    stopAll: publicProcedure.mutation(async () => {
      await streamEngine.stopAll();
      return { success: true };
    }),

    liveStates: publicProcedure.query(() => {
      return streamEngine.getAllStates();
    }),
  }),

  // ─── Episodes ─────────────────────────────────────────────────────────────
  episodes: router({
    list: publicProcedure
      .input(z.object({ channelId: z.number() }))
      .query(async ({ input }) => {
        const db = getDb();
        if (!db) return [];
        const logoApplied = streamEngine.isLogoOverlayEnabled();
        const rows = await db
          .select()
          .from(episodes)
          .where(eq(episodes.channelId, input.channelId))
          .orderBy(asc(episodes.sortOrder));
        return rows.map((ep) => ({ ...ep, logoApplied }));
      }),

    add: publicProcedure
      .input(
        z.object({
          channelId: z.number(),
          filename: z.string(),
          filePath: z.string(),
          sortOrder: z.number().default(0),
          durationSeconds: z.number().default(0),
        })
      )
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await db.insert(episodes).values(input);
        streamEngine.schedulePlaylistRefresh(input.channelId);
        return { success: true };
      }),

    addBatch: publicProcedure
      .input(
        z.object({
          channelId: z.number(),
          files: z.array(
            z.object({
              filename: z.string(),
              filePath: z.string(),
              durationSeconds: z.number().default(0),
            })
          ),
        })
      )
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        // Conversion target comes from the playlist that is still in place
        const reference = await referenceRasterForChannel(input.channelId);
        // Remove existing episodes for this channel
        await db.delete(episodes).where(eq(episodes.channelId, input.channelId));
        // Insert new batch — convert anything the concat playlist cannot play
        const prepared: { filename: string; filePath: string; durationSeconds: number }[] = [];
        for (const file of input.files) {
          try {
            const playable = await preparePlayableFile(file.filePath, reference);
            prepared.push({
              filename: file.filename,
              filePath: playable.path,
              durationSeconds: playable.durationSeconds || file.durationSeconds,
            });
          } catch (error) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `${file.filename}: ${(error as Error).message}`,
            });
          }
        }
        if (prepared.length > 0) {
          await db.insert(episodes).values(
            prepared.map((f, i) => ({
              channelId: input.channelId,
              filename: f.filename,
              filePath: f.filePath,
              sortOrder: i,
              durationSeconds: f.durationSeconds,
            }))
          );
        }
        await streamEngine.addLog(input.channelId, "info", `Playlist updated: ${input.files.length} episodes`);
        streamEngine.schedulePlaylistRefresh(input.channelId);
        return { success: true };
      }),

    // One-time cleanup for playlists imported before conversion existed:
    // convert every episode the concat demuxer cannot play to H.264/AAC.
    // Encoding takes minutes for long files, so the job runs in the background
    // and reports per-episode progress to the channel log.
    convertAll: publicProcedure
      .input(z.object({ channelId: z.number() }))
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        if (liveConversionJobs.get(input.channelId)?.running) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "A playlist conversion is already running for this channel",
          });
        }

        const rows = await db
          .select()
          .from(episodes)
          .where(eq(episodes.channelId, input.channelId))
          .orderBy(asc(episodes.sortOrder));

        const job: ConversionJob = {
          ...emptyConversionJob(),
          running: rows.length > 0,
          total: rows.length,
          items: rows.map((row) => ({ episodeId: row.id, state: "pending" as const })),
          startedAt: new Date().toISOString(),
        };
        liveConversionJobs.set(input.channelId, job);
        await saveConversionJob(input.channelId, job);
        if (rows.length === 0) return { started: false, total: 0 };

        void (async () => {
          const startedAt = Date.now();
          let lastSavedAt = 0;
          await streamEngine.addLog(
            input.channelId,
            "info",
            `Playlist conversion started: ${rows.length} episode(s)`
          );

          try {
            // Keep every converted file at the raster of the first episode
            const reference = await referenceRasterForChannel(input.channelId);

            for (let index = 0; index < rows.length; index++) {
              const ep = rows[index]!;
              const item = job.items[index];
              if (item) item.state = "converting";
              job.currentEpisodeId = ep.id;
              job.currentFilename = ep.filename;
              job.currentPercent = 0;
              await saveConversionJob(input.channelId, job);
              await streamEngine.addLog(
                input.channelId,
                "info",
                `Converting ${index + 1}/${rows.length}: ${ep.filename}`
              );
              try {
                const playable = await preparePlayableFile(ep.filePath, reference, (percent) => {
                  // Live status reads memory; persist a few times a minute at most
                  job.currentPercent = percent;
                  if (Date.now() - lastSavedAt < 2000) return;
                  lastSavedAt = Date.now();
                  void saveConversionJob(input.channelId, job);
                });
                if (!playable.transcoded) {
                  if (item) item.state = "already";
                  job.already += 1;
                  await streamEngine.addLog(
                    input.channelId,
                    "debug",
                    `Already playable: ${ep.filename}`
                  );
                } else {
                  await db
                    .update(episodes)
                    .set({
                      filePath: playable.path,
                      durationSeconds: playable.durationSeconds || ep.durationSeconds,
                    })
                    .where(eq(episodes.id, ep.id));
                  if (item) item.state = "done";
                  job.converted += 1;
                  await streamEngine.addLog(
                    input.channelId,
                    "info",
                    `Converted ${index + 1}/${rows.length}: ${ep.filename} → ${playable.path}`
                  );
                }
              } catch (error) {
                if (item) item.state = "failed";
                job.failed += 1;
                await streamEngine.addLog(
                  input.channelId,
                  "error",
                  `Conversion failed: ${ep.filename}: ${(error as Error).message}`
                );
              }
              job.done += 1;
              job.currentEpisodeId = null;
              job.currentFilename = null;
              job.currentPercent = 0;
              await saveConversionJob(input.channelId, job);
            }
          } catch (error) {
            job.failed = job.total;
            await streamEngine.addLog(
              input.channelId,
              "error",
              `Playlist conversion aborted: ${(error as Error).message}`
            );
          } finally {
            job.running = false;
            job.finishedAt = new Date().toISOString();
            job.currentEpisodeId = null;
            job.currentFilename = null;
            job.currentPercent = 0;
            await saveConversionJob(input.channelId, job);
            await streamEngine.addLog(
              input.channelId,
              "info",
              `Playlist conversion finished: ${job.converted} converted, ${job.already} already playable` +
                (job.failed > 0 ? `, ${job.failed} failed` : "") +
                ` (${Math.round((Date.now() - startedAt) / 1000)}s)`
            );
          }
        })();

        return { started: true, total: rows.length };
      }),

    conversionStatus: publicProcedure
      .input(z.object({ channelId: z.number() }))
      .query(async ({ input }) => {
        const live = liveConversionJobs.get(input.channelId);
        if (live) return live;

        const db = getDb();
        if (!db) return emptyConversionJob();
        const [row] = await db
          .select()
          .from(conversionJobRows)
          .where(eq(conversionJobRows.channelId, input.channelId))
          .limit(1);
        if (!row) return emptyConversionJob();

        const job = conversionJobFromRow(row);
        // No live job means the process that reported `running` is gone.
        if (!job.running) return job;

        job.running = false;
        job.interrupted = true;
        job.currentEpisodeId = null;
        job.currentFilename = null;
        job.currentPercent = 0;
        job.items = job.items.map((item) =>
          item.state === "converting" ? { ...item, state: "interrupted" as const } : item
        );
        await saveConversionJob(input.channelId, job);
        await streamEngine.addLog(
          input.channelId,
          "warn",
          `Playlist conversion was interrupted by a server restart: ${job.done}/${job.total} episode(s) finished. Run Make Playlist-Safe again to resume.`
        );
        return job;
      }),

    remove: publicProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await db.delete(episodes).where(eq(episodes.id, input.id));
        return { success: true };
      }),

    reorder: publicProcedure
      .input(
        z.object({
          channelId: z.number(),
          orderedIds: z.array(z.number()),
        })
      )
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        for (let i = 0; i < input.orderedIds.length; i++) {
          await db
            .update(episodes)
            .set({ sortOrder: i })
            .where(eq(episodes.id, input.orderedIds[i]!));
        }
        return { success: true };
      }),

    // Append-mode import: scans a folder and adds only NEW files (skips duplicates by filePath)
    importFromFolder: publicProcedure
      .input(
        z.object({
          channelId: z.number(),
          folderPath: z.string(),
        })
      )
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        // 1. Scan folder for video files (any format FFmpeg can decode)
        let scannedFiles: { filename: string; filePath: string }[] = [];
        try {
          const files = await readdir(input.folderPath);
          scannedFiles = files
            .filter((f) => isVideoFile(f))
            .sort() // alphabetical order
            .map((f) => ({
              filename: f,
              filePath: join(input.folderPath, f),
            }));
        } catch {
          throw new TRPCError({ code: "BAD_REQUEST", message: `Cannot read folder: ${input.folderPath}` });
        }

        if (scannedFiles.length === 0) {
          return { added: 0, skipped: 0, total: 0 };
        }

        // 1b. Convert files the concat playlist cannot play and probe real
        //     durations so playlist progress and "now playing" are accurate
        let reference: Raster | undefined = await referenceRasterForChannel(input.channelId);
        const scannedWithDuration: {
          filename: string;
          filePath: string;
          durationSeconds: number;
        }[] = [];
        for (const file of scannedFiles) {
          try {
            const playable = await preparePlayableFile(file.filePath, reference);
            reference ??= playable.raster ?? undefined;
            scannedWithDuration.push({
              filename: file.filename,
              filePath: playable.path,
              durationSeconds: playable.durationSeconds,
            });
          } catch {
            // Unreadable file — skipped, still counted in the scan total
          }
        }

        // 2. Get existing episodes for this channel
        const existing = await db
          .select({ filePath: episodes.filePath })
          .from(episodes)
          .where(eq(episodes.channelId, input.channelId));
        const existingPaths = new Set(existing.map((e) => e.filePath));

        // 3. Filter to only NEW files not already in playlist
        const newFiles = scannedWithDuration.filter((f) => !existingPaths.has(f.filePath));
        const skipped = scannedFiles.length - newFiles.length;

        // 4. Get current max sortOrder so we append after existing episodes
        const existingEps = await db
          .select({ sortOrder: episodes.sortOrder })
          .from(episodes)
          .where(eq(episodes.channelId, input.channelId))
          .orderBy(desc(episodes.sortOrder))
          .limit(1);
        const maxOrder = existingEps[0]?.sortOrder ?? -1;

        // 5. Insert new episodes
        if (newFiles.length > 0) {
          await db.insert(episodes).values(
            newFiles.map((f, i) => ({
              channelId: input.channelId,
              filename: f.filename,
              filePath: f.filePath,
              sortOrder: maxOrder + 1 + i,
              durationSeconds: f.durationSeconds,
            }))
          );
        }

        await streamEngine.addLog(
          input.channelId,
          "info",
          `Folder scan: ${newFiles.length} new episodes added, ${skipped} already existed (folder: ${input.folderPath})`
        );
        if (newFiles.length > 0) streamEngine.schedulePlaylistRefresh(input.channelId);

        return { added: newFiles.length, skipped, total: scannedFiles.length };
      }),

    clearAll: publicProcedure
      .input(z.object({ channelId: z.number() }))
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await db.delete(episodes).where(eq(episodes.channelId, input.channelId));
        await streamEngine.addLog(input.channelId, "info", "All episodes cleared");
        return { success: true };
      }),
  }),

  // ─── Stream Config ─────────────────────────────────────────────────────────
  streamConfig: router({
    get: publicProcedure
      .input(z.object({ channelId: z.number() }))
      .query(async ({ input }) => {
        const db = getDb();
        if (!db) return null;
        const [cfg] = await db
          .select()
          .from(streamConfigs)
          .where(eq(streamConfigs.channelId, input.channelId))
          .limit(1);
        return cfg ?? null;
      }),

      update: publicProcedure
      .input(
        z.object({
          channelId: z.number(),
          outputIp: z.string().refine(isValidIpv4, "Output IP must be a valid IPv4 address").optional(),
          outputPort: z.number().min(1).max(65535).optional(),
          bitrateMbps: z.number().min(5).max(10).optional(),
          resolution: z.enum(["1080p", "720p", "SD"]).optional(),
          protocol: z.enum(["rtp", "udp"]).optional(),
          secondaryIp: z.string().refine(isValidIpv4, "Secondary IP must be a valid IPv4 address").nullable().optional(),
          secondaryPort: z.number().min(1).max(65535).nullable().optional(),
        })
      )
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const { channelId, ...data } = input;
        // Refuse a destination that no interface on this host can deliver to:
        // FFmpeg would still stream happily out the wrong NIC. Multicast groups
        // are the exception: they carry no subnet, so any LAN player can join.
        if (data.outputIp && !isMulticastIpv4(data.outputIp) && !findLocalTarget(data.outputIp)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: unreachableMessage(data.outputIp) });
        }
        if (data.secondaryIp && !isMulticastIpv4(data.secondaryIp) && !findLocalTarget(data.secondaryIp)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: unreachableMessage(data.secondaryIp) });
        }
        const existing = await db
          .select()
          .from(streamConfigs)
          .where(eq(streamConfigs.channelId, channelId))
          .limit(1);
        if (existing.length === 0) {
          await db.insert(streamConfigs).values({ channelId, ...data });
        } else {
          await db.update(streamConfigs).set(data).where(eq(streamConfigs.channelId, channelId));
        }
        await streamEngine.addLog(channelId, "info", `Stream config updated`);
        return { success: true };
      }),

    // Send a short test stream to the saved destination and report the traffic
    // that actually left each interface.
    testOutput: publicProcedure
      .input(z.object({ channelId: z.number() }))
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [config] = await db
          .select()
          .from(streamConfigs)
          .where(eq(streamConfigs.channelId, input.channelId))
          .limit(1);
        if (!config) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Save a stream config for this channel first" });
        }

        const target = findLocalTarget(config.outputIp);
        if (!target) {
          throw new TRPCError({ code: "BAD_REQUEST", message: unreachableMessage(config.outputIp) });
        }

        // Bind to the configured source address when it is on the same network,
        // otherwise use the address of the interface that can reach the target.
        const [nic] = await db.select().from(qamConfig).limit(1);
        const savedSourceIp = nic?.sourceIp?.trim();
        const sourceIp =
          savedSourceIp && localTargets().some((entry) => entry.address === savedSourceIp) &&
          findLocalTarget(config.outputIp)?.name ===
            localTargets().find((entry) => entry.address === savedSourceIp)?.name
            ? savedSourceIp
            : target.address;

        const result = await runOutputTest({
          outputIp: config.outputIp,
          outputPort: config.outputPort,
          bitrateMbps: config.bitrateMbps,
          resolution: config.resolution,
          sourceIp,
        });
        await streamEngine.addLog(
          input.channelId,
          result.ok ? "info" : "warn",
          `Output test: ${result.message}`
        );
        return result;
      }),

    // Stop every stream and blank every destination, so no channel claims an
    // output until the modulator is plugged in and its IP is picked again.
    clearAll: publicProcedure.mutation(async () => {
      const db = getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const configs = await db.select().from(streamConfigs);
      for (const config of configs) {
        try {
          await streamEngine.stopChannel(config.channelId);
        } catch {
          // A channel that is already idle needs no stop
        }
      }
      await db
        .update(streamConfigs)
        .set({ outputIp: "", outputPort: 0, secondaryIp: null, secondaryPort: null });
      for (const config of configs) {
        await streamEngine.addLog(
          config.channelId,
          "info",
          "Output destination cleared — pick the modulator IP and port again"
        );
      }
      return { cleared: configs.length };
    }),

    listAll: publicProcedure.query(async () => {
      const db = getDb();
      if (!db) return [];
      return db.select().from(streamConfigs);
    }),

    getFfmpegCommand: publicProcedure
      .input(z.object({ channelId: z.number() }))
      .query(async ({ input }) => {
        const db = getDb();
        if (!db) return "";
        const [cfg] = await db
          .select()
          .from(streamConfigs)
          .where(eq(streamConfigs.channelId, input.channelId))
          .limit(1);
        if (!cfg) return "";
        const [ch] = await db
          .select()
          .from(channels)
          .where(eq(channels.id, input.channelId))
          .limit(1);
        let filePath = ch?.streamUrl?.trim() ?? "";
        const live = filePath.length > 0;
        if (!live) {
          const allEps = await db
            .select()
            .from(episodes)
            .where(eq(episodes.channelId, input.channelId))
            .orderBy(asc(episodes.sortOrder))
            .limit(1);
          const ep = allEps[0];
          if (!ep) {
            console.log(`[FFmpeg] No episodes found for channel ${input.channelId}`);
          } else {
            console.log(`[FFmpeg] Using episode: ${ep.filePath}`);
          }
          // Strip Arabic text from filename, keep only the episode code (S##E##)
          filePath = ep?.filePath ?? "D:\\channels\\channel1\\S01E001.mp4";
          if (ep?.filePath) {
            // Extract S##E## pattern from filename
            const match = ep.filePath.match(/S\d{2}E\d{3}/);
            if (match) {
              const dir = ep.filePath.substring(0, ep.filePath.lastIndexOf('\\') + 1);
              filePath = dir + match[0] + '.mp4';
            }
          }
        }
        // Fetch selected NIC source IP
        const qamRows = await db.select().from(qamConfig).limit(1);
        const sourceIp = qamRows[0]?.sourceIp ?? "";
        const cmd = streamEngine.buildFfmpegCommand(
          filePath,
          cfg.outputIp,
          cfg.outputPort,
          cfg.bitrateMbps,
          cfg.resolution,
          cfg.protocol,
          sourceIp,
          live
        );
        return cmd.replace(/-c:a aac/g, '-c:a libmp3lame');
      }),
  }),

  // ─── NIC Config (stores selected network interface for stream binding) ────────
  nicConfig: router({
    // Used to persist selected NIC (sourceIp + selectedNicName) — no QAM params needed
    getConfig: publicProcedure.query(async () => {
      const db = getDb();
      if (!db) return null;
      const rows = await db.select().from(qamConfig).limit(1);
      if (rows.length === 0) {
        // Seed a minimal row so NIC selection has somewhere to persist
        await db.insert(qamConfig).values({
          frequencyMhz: 114,
          symbolRateKs: 6875,
          modulation: "QAM256",
        });
        const [row] = await db.select().from(qamConfig).limit(1);
        return row ?? null;
      }
      return rows[0]!;
    }),
  }),

  // ─── Network Interfaces ──────────────────────────────────────────────────────
  network: router({
    listInterfaces: publicProcedure.query(async () => {
      const db = getDb();
      // Outputs the streams are configured to reach; the card that can reach
      // them is the one that will carry the traffic, so mark it as recommended.
      const outputIps = db
        ? (await db.select().from(streamConfigs)).map((row) => row.outputIp).filter(Boolean)
        : [];
      const recommended = targetForOutputs(outputIps);

      const nets = networkInterfaces();
      const result: Array<{
        name: string;
        address: string;
        mac: string;
        family: string;
        internal: boolean;
        netmask: string;
        subnet: string;
        recommended: boolean;
        reachable: boolean;
        usb: boolean;
      }> = [];

      for (const [name, addrs] of Object.entries(nets)) {
        if (!addrs) continue;
        for (const addr of addrs) {
          // Only include IPv4 addresses
          if (addr.family === "IPv4") {
            result.push({
              name,
              address: addr.address,
              mac: addr.mac,
              family: addr.family,
              internal: addr.internal,
              netmask: addr.netmask,
              subnet: subnetLabel(addr.address, addr.netmask),
              recommended: recommended?.name === name && recommended?.address === addr.address,
              reachable: outputIps.some((ip) => inSameSubnet(ip, addr.address, addr.netmask)),
              usb: isUsbInterface(name),
            });
          }
        }
      }

      // Cards without any IPv4 address (eno2 waiting on DHCP, or no address at
      // all) are listed too, so the port is visible in the UI and it is clear
      // why it cannot be used. os.networkInterfaces() omits interfaces that have
      // no addresses whatsoever, so /sys/class/net is merged in on Linux.
      const named = new Set(result.map((entry) => entry.name));
      const candidates = new Map<string, string>();
      for (const [name, addrs] of Object.entries(nets)) {
        candidates.set(name, addrs?.[0]?.mac ?? "");
      }
      try {
        for (const name of await readdir("/sys/class/net")) {
          if (candidates.has(name)) continue;
          let mac = "";
          try {
            mac = (await readFile(`/sys/class/net/${name}/address`, "utf8")).trim();
          } catch {
            // MAC is optional for the listing
          }
          candidates.set(name, mac);
        }
      } catch {
        // Not Linux: the os interface list is all we have.
      }
      for (const [name, mac] of Array.from(candidates.entries())) {
        if (name === "lo" || named.has(name)) continue;
        result.push({
          name,
          address: "",
          mac,
          family: "IPv4",
          internal: false,
          netmask: "",
          subnet: "",
          recommended: false,
          reachable: false,
          usb: isUsbInterface(name),
        });
      }

      // Sort: the built-in card first, then USB adapters, loopback last
      return result.sort((a, b) => {
        if (a.internal !== b.internal) return a.internal ? 1 : -1;
        if (a.usb !== b.usb) return a.usb ? 1 : -1;
        if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    }),

    // Sweep the network of every local interface and return the devices that
    // answered, so the modulator can be picked from a list after it is plugged
    // in instead of typing an address from memory.
    discover: publicProcedure.mutation(async () => discoverModulators()),

    // Pick and persist the interface that can actually reach the configured
    // stream outputs — no manual selection needed.
    autoSelect: publicProcedure.mutation(async () => {
      const db = getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

      const configs = await db.select().from(streamConfigs);
      const outputIps = configs
        .map((config) => config.outputIp)
        .filter((ip) => ip && ip.trim());

      // A subnet match is not proof of a path: a port can hold an address on the
      // modulator's network while its cable reaches nothing, or while another
      // port on that network owns the route. Keep only candidates the kernel
      // would really send from, and fall back to the subnet match when the
      // routing table cannot be consulted (non-Linux hosts).
      const candidates = localTargets().filter((entry) =>
        outputIps.some((ip) => inSameSubnet(ip, entry.address, entry.netmask))
      );
      const verified = candidates.find((candidate) => {
        const outputIp = outputIps.find((ip) =>
          inSameSubnet(ip, candidate.address, candidate.netmask)
        );
        if (!outputIp) return false;
        const device = routeDeviceFor(outputIp, candidate.address);
        return device === undefined || device === candidate.name;
      });
      const target = verified ?? candidates[0];
      if (!target) {
        const available = localTargets()
          .map((entry) => `${entry.name} ${entry.address} (${entry.subnet})`)
          .join(", ") || "none";
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            `No interface can reach the configured outputs (${outputIps.join(", ") || "none configured"}). ` +
            `Interfaces on this server: ${available}`,
        });
      }

      const [nicRow] = await db.select().from(qamConfig).limit(1);
      if (nicRow) {
        await db
          .update(qamConfig)
          .set({ sourceIp: target.address, selectedNicName: target.name })
          .where(eq(qamConfig.id, nicRow.id));
      } else {
        await db.insert(qamConfig).values({
          frequencyMhz: 114,
          symbolRateKs: 6875,
          modulation: "QAM256",
          sourceIp: target.address,
          selectedNicName: target.name,
        });
      }

      return {
        nicName: target.name,
        sourceIp: target.address,
        subnet: target.subnet,
        matchedOutputs: outputIps.filter((ip) => inSameSubnet(ip, target.address, target.netmask)),
      };
    }),

    selectInterface: publicProcedure
      .input(
        z.object({
          nicName: z.string(),
          sourceIp: z.string().min(1, "That interface has no IPv4 address yet"),
        })
      )
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        // Output runs over the built-in PCI card only, so a USB dongle cannot
        // become the interface every stream depends on.
        if (isUsbInterface(input.nicName)) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message:
              `${input.nicName} is a USB network adapter — outputs use the built-in PCI network card. ` +
              `Select that card instead.`,
          });
        }

        // A card can hold an address on the modulator's subnet while its cable
        // reaches nothing, or while a second card on that subnet owns the
        // route. Ask the kernel which interface really sends from this source
        // and refuse a card that would not carry the stream.
        const self = localTargets().find((entry) => entry.address === input.sourceIp);
        if (self) {
          const configs = await db.select().from(streamConfigs);
          const outputsOnCard = Array.from(
            new Set(
              configs
                .map((config) => config.outputIp?.trim())
                .filter(
                  (ip): ip is string => Boolean(ip) && inSameSubnet(ip, self.address, self.netmask)
                )
            )
          );
          for (const outputIp of outputsOnCard) {
            const device = routeDeviceFor(outputIp, input.sourceIp);
            if (device && device !== input.nicName) {
              throw new TRPCError({
                code: "PRECONDITION_FAILED",
                message:
                  `${input.nicName} (${input.sourceIp}) is not the interface that carries traffic to ${outputIp} — ` +
                  `the kernel sends it via ${device}. Select ${device} so the modulator receives the stream.`,
              });
            }
          }
        }

        const rows = await db.select().from(qamConfig).limit(1);
        if (rows.length === 0) {
          await db.insert(qamConfig).values({
            frequencyMhz: 114,
            symbolRateKs: 6875,
            modulation: "QAM256",
            sourceIp: input.sourceIp,
            selectedNicName: input.nicName,
          });
        } else {
          await db
            .update(qamConfig)
            .set({ sourceIp: input.sourceIp, selectedNicName: input.nicName })
            .where(eq(qamConfig.id, rows[0]!.id));
        }
        return { success: true, nicName: input.nicName, sourceIp: input.sourceIp };
      }),
  }),

  // ─── Folder Scan ────────────────────────────────────────────────────────────
  folderScan: router({
    list: publicProcedure
      .input(z.object({ folderPath: z.string() }))
      .query(async ({ input }) => {
        try {
          const files = await readdir(input.folderPath);
          const videoFiles = files
            .filter((f) => isVideoFile(f))
            .map((f) => ({
              filename: f,
              filePath: join(input.folderPath, f),
            }));

          const probed: { filename: string; filePath: string; durationSeconds: number }[] = [];
          for (const file of videoFiles) {
            probed.push({
              ...file,
              durationSeconds: await probeDurationSeconds(file.filePath),
            });
          }
          return probed;
        } catch {
          return [];
        }
      }),
  }),

  // ─── Data Usage ────────────────────────────────────────────────────────────
  usage: router({
    summary: publicProcedure.query(() => usageSummary()),
  }),

  // ─── Download Queue ────────────────────────────────────────────────────────
  downloads: router({
    status: publicProcedure
      .input(z.object({ queue: z.enum(["ar", "en"]).default("ar") }).optional())
      .query(({ input }) => getDownloadQueueStatus(input?.queue ?? "ar")),
  }),

  // ─── Task Manager ──────────────────────────────────────────────────────────
  taskManager: router({
    status: publicProcedure.query(() => getTaskManagerStatus()),
  }),

  // ─── Logs ────────────────────────────────────────────────────────────────────────────
  logs: router({
    list: publicProcedure
      .input(
        z.object({
          channelId: z.number().optional(),
          limit: z.number().default(100),
        })
      )
      .query(async ({ input }) => {
        const db = getDb();
        if (!db) return [];
        const query = db
          .select()
          .from(streamLogs)
          .orderBy(desc(streamLogs.createdAt))
          .limit(input.limit);
        if (input.channelId) {
          return db
            .select()
            .from(streamLogs)
            .where(eq(streamLogs.channelId, input.channelId))
            .orderBy(desc(streamLogs.createdAt))
            .limit(input.limit);
        }
        return query;
      }),

    clear: publicProcedure
      .input(z.object({ channelId: z.number().optional() }))
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        if (input.channelId) {
          await db.delete(streamLogs).where(eq(streamLogs.channelId, input.channelId));
        }
        return { success: true };
      }),
  }),

  // ─── System ────────────────────────────────────────────────────────────────
  systemStatus: router({
    // Live device metrics: CPU, memory, disk and per-interface throughput
    device: publicProcedure.query(() => ({ ...readSystemStats(), history: getMetricHistory(40) })),

    summary: publicProcedure.query(async () => {
      const db = getDb();
      if (!db) return { total: 0, active: 0, idle: 0, error: 0, uptime: 0 };
      const allChannels = await db.select().from(channels);
      const states = streamEngine.getAllStates();
      const active = states.filter((s) => s.status === "active").length;
      const error = states.filter((s) => s.status === "error").length;
      const idle = states.filter((s) => s.status === "idle").length;
      return {
        total: allChannels.length,
        active,
        idle,
        error,
        uptime: process.uptime(),
        nodeVersion: process.version,
        platform: process.platform,
        memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      };
    }),
  }),
});

export type AppRouter = typeof appRouter;
