/**
 * Browser video upload.
 *
 * The client posts the File as the raw request body (application/octet-stream)
 * so multi-gigabyte videos stream straight to disk without buffering or a
 * multipart parser. `channelId` and `filename` travel in the query string.
 *
 * POST /api/upload?channelId=1&filename=clip.mkv
 */

import type { Express, Request, Response } from "express";
import { createWriteStream } from "fs";
import { access, mkdir, rename, unlink } from "fs/promises";
import * as path from "path";
import { pipeline } from "stream/promises";
import { desc, eq } from "drizzle-orm";
import { getDb } from "./db";
import { channels, episodes } from "../drizzle/schema";
import { isVideoFile } from "./mediaTypes";
import {
  preparePlayableFile,
  referenceRasterForChannel,
  sanitizeFilename,
  uniqueFilePath,
} from "./mediaIngest";
import { streamEngine } from "./streamEngine";
import {
  UPLOAD_READY_MARKER,
  channelUploadFolder,
  configuredUploadDir,
} from "./uploadPaths";

export function registerUploadRoute(app: Express) {
  // Express 4 never awaits async handlers: a rejection that escapes one reaches
  // Node as an unhandled rejection, which ends the process and drops every live
  // stream — the browser then reports "is the server reachable?". Catch here and
  // answer with JSON, so a bad upload can never take the playout server down.
  app.post("/api/upload", (req: Request, res: Response) => {
    handleUpload(req, res).catch((error: unknown) => {
      console.error("[Upload] Upload handler failed:", error);
      if (!res.headersSent) {
        res.status(500).json({ error: `Upload failed: ${(error as Error).message}` });
      }
    });
  });
}

async function handleUpload(req: Request, res: Response): Promise<void> {
  const channelId = Number(req.query.channelId);
  const filename = sanitizeFilename(String(req.query.filename ?? ""));

  if (!Number.isInteger(channelId) || channelId <= 0) {
    res.status(400).json({ error: "A valid channelId is required" });
    return;
  }
  if (!isVideoFile(filename)) {
    res.status(400).json({
      error: `Unsupported file type: ${path.extname(filename) || "(no extension)"}`,
    });
    return;
  }

  const db = getDb();
  if (!db) {
    res.status(500).json({ error: "Database not available" });
    return;
  }

  const [channel] = await db.select().from(channels).where(eq(channels.id, channelId)).limit(1);
  if (!channel) {
    res.status(404).json({ error: "Channel not found" });
    return;
  }

  // A configured NAS upload directory applies to every channel. Require the
  // marker file created inside the mounted share so an unmounted FUSE
  // directory can never silently accept uploads onto the local disk.
  const configuredFolder = await configuredUploadDir();
  let folderPath: string;
  if (configuredFolder) {
    folderPath = channelUploadFolder(configuredFolder, channel.channelNumber);
    try {
      await access(path.join(configuredFolder, UPLOAD_READY_MARKER));
    } catch {
      res.status(503).json({
        error:
          `The NAS upload folder (${configuredFolder}) is not mounted or ready. ` +
          `Check the QNAP mount and upload again.`,
      });
      return;
    }
  } else {
    // Tracked uploads live in the channel folder so "Scan & Add" still lists them.
    folderPath = channel.folderPath?.trim() ?? "";
    if (!folderPath) {
      folderPath = path.join(process.cwd(), "media", `channel-${channelId}`);
      await db.update(channels).set({ folderPath }).where(eq(channels.id, channelId));
    }
  }

  try {
    await mkdir(folderPath, { recursive: true });
  } catch (error) {
    // A root-owned path or an unmounted drive (for example /twinmos) must come
    // back as a readable message instead of killing the server.
    const fallback = path.join(process.cwd(), "media", `channel-${channelId}`);
    res.status(400).json({
      error: configuredFolder
        ? `Cannot write to the NAS folder for channel ${channel.channelNumber} (${folderPath}): ` +
          `${(error as Error).message}`
        : `Cannot write to the folder of channel ${channel.channelNumber} (${folderPath}): ` +
          `${(error as Error).message}. Set a writable folder path on the channel page ` +
          `(for example ${fallback}) and upload again.`,
    });
    return;
  }

  const tempPath = path.join(
    folderPath,
    `.upload-${Date.now()}-${Math.random().toString(36).slice(2)}${path.extname(filename)}`
  );
  const destination = uniqueFilePath(folderPath, filename);

  try {
    await pipeline(req, createWriteStream(tempPath));
    await rename(tempPath, destination);
  } catch (error) {
    await unlink(tempPath).catch(() => {});
    res.status(500).json({ error: `Upload failed: ${(error as Error).message}` });
    return;
  }

  try {
    const reference = await referenceRasterForChannel(channelId);
    const playable = await preparePlayableFile(destination, reference);
    if (playable.path !== destination) {
      // Converted copy lives in .playout/ — the original upload is no longer needed.
      await unlink(destination).catch(() => {});
    }

    const [last] = await db
      .select({ sortOrder: episodes.sortOrder })
      .from(episodes)
      .where(eq(episodes.channelId, channelId))
      .orderBy(desc(episodes.sortOrder))
      .limit(1);

    await db.insert(episodes).values({
      channelId,
      filename,
      filePath: playable.path,
      sortOrder: (last?.sortOrder ?? -1) + 1,
      durationSeconds: playable.durationSeconds,
    });

    await streamEngine.addLog(
      channelId,
      "info",
      `Uploaded ${filename}${playable.transcoded ? " (converted for playout)" : ""}`
    );
    streamEngine.schedulePlaylistRefresh(channelId);

    res.json({
      success: true,
      filename,
      filePath: playable.path,
      durationSeconds: playable.durationSeconds,
      transcoded: playable.transcoded,
    });
  } catch (error) {
    await unlink(destination).catch(() => {});
    res.status(400).json({ error: `Could not add ${filename}: ${(error as Error).message}` });
  }
}
