/**
 * Video file types accepted for import, folder scan and upload.
 *
 * Playback is handled by FFmpeg, so the list is deliberately broad: any
 * container FFmpeg can decode can be added to a channel. Files that the concat
 * playlist cannot concatenate directly (codec or raster mismatch) are converted
 * at import time — see mediaIngest.ts.
 */

import { extname } from "path";

export const VIDEO_EXTENSIONS = [
  ".mp4",
  ".m4v",
  ".mov",
  ".mkv",
  ".avi",
  ".webm",
  ".ts",
  ".m2ts",
  ".mts",
  ".mpg",
  ".mpeg",
  ".mxf",
  ".wmv",
  ".flv",
  ".ogv",
  ".3gp",
  ".vob",
  ".dv",
  ".asf",
  ".f4v",
  ".rm",
  ".rmvb",
  ".divx",
  ".m2v",
];

export function isVideoFile(filename: string): boolean {
  return VIDEO_EXTENSIONS.includes(extname(filename).toLowerCase());
}

/** Value for an <input type="file" accept="…"> attribute. */
export const VIDEO_ACCEPT = ["video/*", ...VIDEO_EXTENSIONS].join(",");
