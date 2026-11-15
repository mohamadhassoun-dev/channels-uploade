import { COOKIE_NAME } from "@shared/const";
import { readdir } from "fs/promises";
import { join, extname } from "path";
import { networkInterfaces } from "os";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, protectedProcedure, router } from "./_core/trpc";
import { z } from "zod";
import { getDb } from "./db";
import { channels, episodes, streamConfigs, qamConfig, streamLogs } from "../drizzle/schema";
import { eq, asc, desc, and } from "drizzle-orm";
import { streamEngine } from "./streamEngine";
import { probeDurationSeconds } from "./mediaProbe";
import { TRPCError } from "@trpc/server";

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
        currentEpisodeName: state?.currentEpisodeName ?? ch.currentEpisodeName ?? "",
        elapsedSeconds: state?.elapsedSeconds ?? ch.elapsedSeconds,
        totalSeconds: state?.totalSeconds ?? ch.totalSeconds,
      };
    }),

    update: publicProcedure
      .input(
        z.object({
          id: z.number(),
          name: z.string().optional(),
          folderPath: z.string().optional(),
          loopEnabled: z.boolean().optional(),
        })
      )
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const { id, ...data } = input;
        await db.update(channels).set(data).where(eq(channels.id, id));
        return { success: true };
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
        return db
          .select()
          .from(episodes)
          .where(eq(episodes.channelId, input.channelId))
          .orderBy(asc(episodes.sortOrder));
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
        // Remove existing episodes for this channel
        await db.delete(episodes).where(eq(episodes.channelId, input.channelId));
        // Insert new batch
        if (input.files.length > 0) {
          await db.insert(episodes).values(
            input.files.map((f, i) => ({
              channelId: input.channelId,
              filename: f.filename,
              filePath: f.filePath,
              sortOrder: i,
              durationSeconds: f.durationSeconds,
            }))
          );
        }
        await streamEngine.addLog(input.channelId, "info", `Playlist updated: ${input.files.length} episodes`);
        return { success: true };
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

        // 1. Scan folder for supported video files
        let scannedFiles: { filename: string; filePath: string }[] = [];
        try {
          const files = await readdir(input.folderPath);
          const supported = [".mp4", ".mxf"];
          scannedFiles = files
            .filter((f) => supported.includes(extname(f).toLowerCase()))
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

        // 1b. Probe real durations so playlist progress and "now playing" are accurate
        const scannedWithDuration: {
          filename: string;
          filePath: string;
          durationSeconds: number;
        }[] = [];
        for (const file of scannedFiles) {
          scannedWithDuration.push({
            ...file,
            durationSeconds: await probeDurationSeconds(file.filePath),
          });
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
        })
      )
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const { channelId, ...data } = input;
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
        let filePath = ep?.filePath ?? "D:\\channels\\channel1\\S01E001.mp4";
        if (ep?.filePath) {
          // Extract S##E## pattern from filename
          const match = ep.filePath.match(/S\d{2}E\d{3}/);
          if (match) {
            const dir = ep.filePath.substring(0, ep.filePath.lastIndexOf('\\') + 1);
            filePath = dir + match[0] + '.mp4';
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
          sourceIp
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
      return rows[0] ?? null;
    }),
  }),

  // ─── Network Interfaces ──────────────────────────────────────────────────────
  network: router({
    listInterfaces: publicProcedure.query(() => {
      const nets = networkInterfaces();
      const result: Array<{
        name: string;
        address: string;
        mac: string;
        family: string;
        internal: boolean;
        netmask: string;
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
            });
          }
        }
      }

      // Sort: non-internal first, then by name
      return result.sort((a, b) => {
        if (a.internal !== b.internal) return a.internal ? 1 : -1;
        return a.name.localeCompare(b.name);
      });
    }),

    selectInterface: publicProcedure
      .input(
        z.object({
          nicName: z.string(),
          sourceIp: z.string(),
        })
      )
      .mutation(async ({ input }) => {
        const db = getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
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
          const supported = [".mp4", ".mxf"];
          const videoFiles = files
            .filter((f) => supported.includes(extname(f).toLowerCase()))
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

  // ─── Logs ──────────────────────────────────────────────────────────────────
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
