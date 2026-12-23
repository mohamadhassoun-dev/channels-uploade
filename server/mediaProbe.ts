import { execFile } from "child_process";
import { promisify } from "util";
import { resolveFfmpegBinary } from "./ffmpeg";

const execFileAsync = promisify(execFile);

/** Stream details needed to decide whether FFmpeg can concat a file as-is. */
export interface MediaInfo {
  hasVideo: boolean;
  videoCodec: string | null;
  audioCodec: string | null;
  videoTimeBase: string | null;
  audioTimeBase: string | null;
  width: number;
  height: number;
  durationSeconds: number;
}

const EMPTY_MEDIA_INFO: MediaInfo = {
  hasVideo: false,
  videoCodec: null,
  audioCodec: null,
  videoTimeBase: null,
  audioTimeBase: null,
  width: 0,
  height: 0,
  durationSeconds: 0,
};

/**
 * Probe streams, raster and duration of a media file. Returns an empty result
 * when the file cannot be probed (missing ffprobe, unreadable/corrupt file…).
 */
export async function probeMedia(filePath: string): Promise<MediaInfo> {
  const ffprobePath = resolveFfmpegBinary("ffprobe");
  if (!ffprobePath) return EMPTY_MEDIA_INFO;

  try {
    const { stdout } = await execFileAsync(
      ffprobePath,
      [
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        filePath,
      ],
      { maxBuffer: 16 * 1024 * 1024 }
    );
    const data = JSON.parse(stdout) as {
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        time_base?: string;
        width?: number;
        height?: number;
        disposition?: { attached_pic?: number };
      }>;
      format?: { duration?: string };
    };

    const streams = data.streams ?? [];
    // Cover art in MP3/MP4 shows up as a video stream; it is not real video.
    const video = streams.find(
      (s) => s.codec_type === "video" && s.disposition?.attached_pic !== 1
    );
    const audio = streams.find((s) => s.codec_type === "audio");
    const duration = Math.round(Number(data.format?.duration ?? 0));

    return {
      hasVideo: Boolean(video),
      videoCodec: video?.codec_name ?? null,
      audioCodec: audio?.codec_name ?? null,
      videoTimeBase: video?.time_base ?? null,
      audioTimeBase: audio?.time_base ?? null,
      width: Number(video?.width ?? 0),
      height: Number(video?.height ?? 0),
      durationSeconds: Number.isFinite(duration) ? duration : 0,
    };
  } catch {
    return EMPTY_MEDIA_INFO;
  }
}

/**
 * Read an episode's duration with ffprobe so the dashboard can show the
 * current episode and playlist progress. Returns 0 when the file cannot be
 * probed (missing ffprobe, unreadable file, audio-only, etc.).
 */
export async function probeDurationSeconds(filePath: string): Promise<number> {
  const ffprobePath = resolveFfmpegBinary("ffprobe");
  if (!ffprobePath) return 0;

  try {
    const { stdout } = await execFileAsync(
      ffprobePath,
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        filePath,
      ],
      { timeout: 15000, windowsHide: true }
    );
    const seconds = Number.parseFloat(String(stdout).trim());
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0;
  } catch {
    return 0;
  }
}
