/**
 * Media ingestion for the playout playlist.
 *
 * Channels stream through FFmpeg's concat demuxer, which requires every file in
 * the playlist to share the same codecs and raster. Uploads and folder imports
 * accept any video format, so files that do not match are converted once to a
 * normalized H.264/AAC MP4 (cached in a `.playout` folder next to the source)
 * before they are added to a playlist.
 */

import { spawn } from "child_process";
import * as fs from "fs";
import { mkdir, rename, rm } from "fs/promises";
import * as path from "path";
import { asc, eq } from "drizzle-orm";
import { getDb } from "./db";
import { episodes } from "../drizzle/schema";
import { ffmpegMissingMessage, resolveFfmpegBinary } from "./ffmpeg";
import { probeMedia, type MediaInfo } from "./mediaProbe";

export interface Raster {
  width: number;
  height: number;
}

export interface PlayableFile {
  /** Path that must be written to the concat playlist. */
  path: string;
  durationSeconds: number;
  /** True when the file was converted for playout. */
  transcoded: boolean;
  raster: Raster | null;
}

/** H.264 + AAC/MP3 is what the concat playlist can play back reliably. */
const CONCAT_SAFE_VIDEO = new Set(["h264"]);
const CONCAT_SAFE_AUDIO = new Set(["aac", "mp3"]);

export function isConcatSafe(info: MediaInfo, reference?: Raster): boolean {
  if (!info.hasVideo || !info.videoCodec) return false;
  if (!CONCAT_SAFE_VIDEO.has(info.videoCodec)) return false;
  if (info.audioCodec && !CONCAT_SAFE_AUDIO.has(info.audioCodec)) return false;
  if (reference && (info.width !== reference.width || info.height !== reference.height)) {
    return false;
  }
  return true;
}

/** Strip path separators/control characters from a client supplied filename. */
export function sanitizeFilename(name: string): string {
  const base = path
    .basename(name)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "_")
    .trim()
    .replace(/^\.+/, "");
  return base || `video-${Date.now()}.mp4`;
}

/** Never overwrite an existing media file: foo.mp4 → foo-1.mp4 → foo-2.mp4 */
export function uniqueFilePath(dir: string, filename: string): string {
  const ext = path.extname(filename);
  const stem = path.basename(filename, ext);
  let candidate = path.join(dir, filename);
  for (let i = 1; fs.existsSync(candidate); i++) {
    candidate = path.join(dir, `${stem}-${i}${ext}`);
  }
  return candidate;
}

function runFfmpeg(args: string[], onProgress?: (seconds: number) => void): Promise<void> {
  const ffmpegPath = resolveFfmpegBinary("ffmpeg");
  if (!ffmpegPath) return Promise.reject(new Error(ffmpegMissingMessage("ffmpeg")));

  return new Promise((resolve, reject) => {
    const trackProgress = Boolean(onProgress);
    const proc = spawn(
      ffmpegPath,
      // -progress must come before the input/output pair to be parsed as a global option
      trackProgress ? ["-progress", "pipe:1", "-nostats", ...args] : args,
      { stdio: ["ignore", trackProgress ? "pipe" : "ignore", "pipe"] }
    );
    let stderr = "";
    proc.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    let progressBuffer = "";
    proc.stdout?.on("data", (chunk: Buffer) => {
      progressBuffer += chunk.toString();
      const lines = progressBuffer.split("\n");
      progressBuffer = lines.pop() ?? "";
      for (const line of lines) {
        const [key, value] = line.split("=");
        if (key !== "out_time_us" && key !== "out_time_ms") continue;
        const seconds = Number(value) / 1_000_000;
        if (Number.isFinite(seconds) && seconds >= 0) onProgress?.(seconds);
      }
    });
    proc.on("error", (error) => reject(new Error(`FFmpeg failed to start: ${error.message}`)));
    proc.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      const detail = stderr.trim().split("\n").filter(Boolean).slice(-2).join(" | ");
      reject(new Error(`FFmpeg conversion failed (exit ${code})${detail ? `: ${detail}` : ""}`));
    });
  });
}

/** Convert any decodable video into a concat-safe H.264/AAC MP4. */
export async function transcodeForPlayout(
  sourcePath: string,
  outputPath: string,
  info: MediaInfo,
  reference?: Raster,
  onProgress?: (percent: number) => void
): Promise<void> {
  await mkdir(path.dirname(outputPath), { recursive: true });

  const args = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    sourcePath,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "21",
    "-pix_fmt",
    "yuv420p",
    "-profile:v",
    "baseline",
    "-level:v",
    "4.0",
    "-r",
    "25",
    "-g",
    "50",
  ];

  const raster = reference ?? (info.width && info.height ? { width: info.width, height: info.height } : null);
  if (raster) args.push("-s", `${raster.width}x${raster.height}`);

  if (info.audioCodec) {
    args.push("-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2");
  } else {
    args.push("-an");
  }

  // Encode to a temp name and rename on success: a killed conversion must not
  // leave a truncated file behind that later imports would reuse as complete.
  const tempPath = `${outputPath}.part.mp4`;
  args.push("-movflags", "+faststart", tempPath);
  const durationSeconds = info.durationSeconds;
  const reportProgress =
    onProgress && durationSeconds > 0
      ? (seconds: number) =>
          onProgress(Math.min(99, Math.round((seconds / durationSeconds) * 100)))
      : undefined;
  try {
    await runFfmpeg(args, reportProgress);
    await rename(tempPath, outputPath);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
}

/**
 * Return a playlist-ready version of `filePath`, converting it first when the
 * codecs or the raster do not match what the concat demuxer expects.
 */
export async function preparePlayableFile(
  filePath: string,
  reference?: Raster,
  onProgress?: (percent: number) => void
): Promise<PlayableFile> {
  const info = await probeMedia(filePath);
  if (!info.hasVideo) {
    throw new Error(`no video stream found — ${path.basename(filePath)} is not a playable video`);
  }

  const raster = info.width && info.height ? { width: info.width, height: info.height } : null;
  if (isConcatSafe(info, reference)) {
    return { path: filePath, durationSeconds: info.durationSeconds, transcoded: false, raster };
  }

  const outputPath = path.join(
    path.dirname(filePath),
    ".playout",
    `${path.basename(filePath, path.extname(filePath))}.playout.mp4`
  );

  if (!fs.existsSync(outputPath)) {
    await transcodeForPlayout(filePath, outputPath, info, reference, onProgress);
  } else {
    onProgress?.(100);
  }

  const converted = await probeMedia(outputPath);
  return {
    path: outputPath,
    durationSeconds: converted.durationSeconds || info.durationSeconds,
    transcoded: true,
    raster: converted.width && converted.height
      ? { width: converted.width, height: converted.height }
      : raster,
  };
}

/** Raster of the channel's first playlist entry, used as conversion target. */
export async function referenceRasterForChannel(channelId: number): Promise<Raster | undefined> {
  const db = getDb();
  if (!db) return undefined;

  const [first] = await db
    .select({ filePath: episodes.filePath })
    .from(episodes)
    .where(eq(episodes.channelId, channelId))
    .orderBy(asc(episodes.sortOrder))
    .limit(1);

  if (!first?.filePath) return undefined;

  const info = await probeMedia(first.filePath);
  return info.width && info.height ? { width: info.width, height: info.height } : undefined;
}
