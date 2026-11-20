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
import { mkdir, rename, unlink } from "fs/promises";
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

export function registerUploadRoute(app: Express) {
  app.post("/api/upload", async (req: Request, res: Response) => {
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

    // Tracked uploads live in the channel folder so "Scan & Add" still lists them.
    let folderPath = channel.folderPath?.trim();
    if (!folderPath) {
      folderPath = path.join(process.cwd(), "media", `channel-${channelId}`);
      await db.update(channels).set({ folderPath }).where(eq(channels.id, channelId));
    }
    await mkdir(folderPath, { recursive: true });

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
  });
}
