import { access, mkdir, readFile } from "fs/promises";
import { homedir } from "os";
import * as path from "path";

const UPLOAD_DIR_CONFIG = path.join(homedir(), ".playout-upload-dir");

export const UPLOAD_READY_MARKER = ".playout-upload-ready";

/** Root upload directory override, read from env or the configured home file. */
export async function configuredUploadDir(): Promise<string | null> {
  const envDir = process.env.PLAYOUT_UPLOAD_DIR?.trim();
  if (envDir) return envDir;
  try {
    const dir = (await readFile(UPLOAD_DIR_CONFIG, "utf8")).trim();
    return dir || null;
  } catch {
    return null;
  }
}

export function channelFolderName(channelNumber: number): string {
  return `channel-${channelNumber}`;
}

export function channelUploadFolder(root: string, channelNumber: number): string {
  return path.join(root, channelFolderName(channelNumber));
}

/**
 * Create the per-channel folder inside the mounted upload share. Returns null
 * when no upload root is configured or the NAS mount is not ready.
 */
export async function ensureChannelUploadFolder(channelNumber: number): Promise<string | null> {
  const root = await configuredUploadDir();
  if (!root) return null;
  try {
    await access(path.join(root, UPLOAD_READY_MARKER));
    const folder = channelUploadFolder(root, channelNumber);
    await mkdir(folder, { recursive: true });
    return folder;
  } catch {
    return null;
  }
}
