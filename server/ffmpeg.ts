/**
 * FFmpeg binary resolution.
 *
 * Spawning the bare name "ffmpeg" fails with ENOENT whenever the binary is not
 * on the PATH of the process running the server — the usual case on Windows
 * (FFmpeg unpacked to C:\ffmpeg\bin) and on Linux servers where FFmpeg was
 * installed for one user only. Resolve the executable once, in this order:
 *
 *   1. FFMPEG_PATH / FFPROBE_PATH environment variable (explicit override)
 *   2. bundled ffmpeg-static / ffprobe-static binary from node_modules
 *   3. well-known install locations (/usr/bin, /usr/local/bin, C:\ffmpeg\bin, …)
 *   4. directories listed in PATH
 *
 * Returns the absolute path, or null when no binary can be found.
 */

import { existsSync } from "fs";
import { createRequire } from "module";
import * as path from "path";

export type FfmpegBinaryName = "ffmpeg" | "ffprobe";

const requireModule = createRequire(import.meta.url);

function isFile(candidate: string | undefined | null): candidate is string {
  if (!candidate) return false;
  try {
    return existsSync(candidate);
  } catch {
    return false;
  }
}

/** Path of the optional ffmpeg-static / ffprobe-static npm package, if installed. */
function bundledBinary(name: FfmpegBinaryName): string | null {
  try {
    const mod: unknown = requireModule(`${name}-static`);
    const candidate = typeof mod === "string" ? mod : (mod as { path?: string } | null)?.path;
    return isFile(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

function wellKnownLocations(name: FfmpegBinaryName): string[] {
  const exe = process.platform === "win32" ? `${name}.exe` : name;
  const locations: string[] = [];

  if (process.platform === "win32") {
    for (const root of [
      process.env.ProgramFiles,
      process.env["ProgramFiles(x86)"],
      process.env.LOCALAPPDATA,
    ]) {
      if (root) locations.push(path.join(root, "ffmpeg", "bin", exe));
    }
    locations.push(`C:\\ffmpeg\\bin\\${exe}`);
  } else {
    locations.push(
      `/usr/bin/${exe}`,
      `/usr/local/bin/${exe}`,
      `/opt/homebrew/bin/${exe}`,
      `/snap/bin/${exe}`
    );
  }

  // A static build unpacked next to the project (see UBUNTU_SETUP.md)
  locations.push(path.join(process.cwd(), "ffmpeg", exe));
  return locations;
}

function searchPath(name: FfmpegBinaryName): string | null {
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const extensions =
    process.platform === "win32"
      ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").filter(Boolean)
      : [""];

  for (const dir of dirs) {
    const cleanDir = dir.replace(/^"(.*)"$/, "$1");
    for (const ext of extensions) {
      const candidate = path.join(cleanDir, `${name}${ext}`);
      if (isFile(candidate)) return candidate;
    }
  }
  return null;
}

const cache = new Map<FfmpegBinaryName, string | null>();

export function resolveFfmpegBinary(name: FfmpegBinaryName = "ffmpeg"): string | null {
  if (cache.has(name)) return cache.get(name) ?? null;

  const envOverride = process.env[`${name.toUpperCase()}_PATH`]?.trim();
  const resolved =
    (isFile(envOverride) ? envOverride : null) ??
    bundledBinary(name) ??
    wellKnownLocations(name).find(isFile) ??
    searchPath(name);

  cache.set(name, resolved ?? null);
  return resolved ?? null;
}

/** Clear the resolution cache (used after the environment changes in tests). */
export function resetFfmpegBinaryCache(): void {
  cache.clear();
}

/** Actionable message shown in the UI/logs when FFmpeg cannot be located. */
export function ffmpegMissingMessage(name: FfmpegBinaryName = "ffmpeg"): string {
  return (
    `${name} binary not found. Install FFmpeg (Ubuntu: sudo apt install -y ffmpeg, ` +
    `Windows: winget install Gyan.FFmpeg) or set the ${name.toUpperCase()}_PATH ` +
    `environment variable to the full path of ${name}. See UBUNTU_SETUP.md / WINDOWS_SETUP.md.`
  );
}
