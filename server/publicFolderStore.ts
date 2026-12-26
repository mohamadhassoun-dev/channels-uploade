/**
 * Shared file operations for the password-protected Public NAS folder.
 *
 * The browser page, REST API, MCP tools, and WebDAV endpoint all go through
 * these helpers so path validation, NAS readiness checks, and writes stay
 * consistent everywhere.
 */

import { createWriteStream } from "fs";
import { access, cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "fs/promises";
import * as path from "path";
import { pipeline } from "stream/promises";
import { timingSafeEqual } from "crypto";
import type { NextFunction, Request, Response } from "express";
import { UPLOAD_READY_MARKER, configuredUploadDir } from "./uploadPaths";

const PUBLIC_FOLDER_NAME = "Public";

export class PublicFolderError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 503) {
    super(message);
    this.statusCode = statusCode;
  }
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function publicCredentials(): { user: string; password: string } {
  return {
    user: process.env.PLAYOUT_PUBLIC_USER?.trim() || "admin",
    password: process.env.PLAYOUT_PUBLIC_PASSWORD || "admin@123",
  };
}

export function isPublicAuthAuthorized(req: { headers: { authorization?: string | string[] | undefined } }): boolean {
  const { user, password } = publicCredentials();
  const rawHeader = req.headers.authorization;
  const header = Array.isArray(rawHeader) ? rawHeader[0] ?? "" : rawHeader ?? "";
  const match = /^Basic\s+(.+)$/i.exec(header);
  if (!match) return false;
  const decoded = Buffer.from(match[1], "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  if (separator < 0) return false;
  const suppliedUser = decoded.slice(0, separator);
  const suppliedPassword = decoded.slice(separator + 1);
  return safeEqual(suppliedUser, user) && safeEqual(suppliedPassword, password);
}

export function requirePublicAuth(req: Request, res: Response, next: NextFunction): void {
  if (isPublicAuthAuthorized(req)) {
    next();
    return;
  }

  res.setHeader("WWW-Authenticate", 'Basic realm="Playout Public NAS", charset="UTF-8"');
  res.status(401).type("text/plain").send("Authentication required");
}

/**
 * The public folder lives inside the configured NAS upload root. Require the
 * mount readiness marker so an unmounted FUSE mount can never silently turn
 * into a local folder on the system disk.
 */
export async function resolvePublicRoot(): Promise<string> {
  const override = process.env.PLAYOUT_PUBLIC_DIR?.trim();
  if (override) {
    await mkdir(override, { recursive: true });
    return override;
  }

  const configuredRoot = await configuredUploadDir();
  if (configuredRoot) {
    try {
      await access(path.join(configuredRoot, UPLOAD_READY_MARKER));
    } catch {
      throw new PublicFolderError(
        `Public folder is unavailable: the NAS upload folder (${configuredRoot}) is not mounted or ready`
      );
    }
    const publicRoot = path.join(configuredRoot, PUBLIC_FOLDER_NAME);
    await mkdir(publicRoot, { recursive: true });
    return publicRoot;
  }

  const localRoot = path.join(process.cwd(), "media", PUBLIC_FOLDER_NAME);
  await mkdir(localRoot, { recursive: true });
  return localRoot;
}

/** Normalize a user-supplied relative path; null means hidden/traversal/invalid. */
export function normalizeRelative(input: unknown): string | null {
  if (typeof input !== "string") return "";
  const raw = input.replace(/\\/g, "/").trim();
  if (!raw || raw === "/" || raw === ".") return "";
  const segments = raw.split("/").filter((segment) => segment.length > 0);
  if (segments.some((segment) => segment === "." || segment === ".." || segment.startsWith("."))) {
    return null;
  }
  return segments.join("/");
}

export function resolveWithin(root: string, relative: string): string | null {
  const absoluteRoot = path.resolve(root);
  const target = path.resolve(absoluteRoot, relative);
  if (target === absoluteRoot) return target;
  return target.startsWith(absoluteRoot + path.sep) ? target : null;
}

export function sanitizeEntryName(input: string): string | null {
  const base = path
    .basename(input)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "_")
    .trim()
    .replace(/^\.+/, "");
  if (!base || base === "." || base === "..") return null;
  return base.slice(0, 240);
}

export async function uniqueDestination(dir: string, filename: string): Promise<string> {
  const ext = path.extname(filename);
  const stem = path.basename(filename, ext);
  let candidate = path.join(dir, filename);
  for (let i = 1; ; i++) {
    try {
      await access(candidate);
      candidate = path.join(dir, `${stem}-${i}${ext}`);
    } catch {
      return candidate;
    }
  }
}

export interface PublicItem {
  name: string;
  relative: string;
  isDir: boolean;
  size: number;
  mtimeMs: number;
}

export async function listPublicItems(root: string, relative: string): Promise<PublicItem[]> {
  const directory = resolveWithin(root, relative);
  if (!directory) throw new PublicFolderError("Invalid path", 400);
  const dirents = await readdir(directory, { withFileTypes: true });
  const items: PublicItem[] = [];
  for (const dirent of dirents) {
    if (dirent.name.startsWith(".")) continue;
    if (!dirent.isDirectory() && !dirent.isFile()) continue;
    const fullPath = path.join(directory, dirent.name);
    try {
      const info = await stat(fullPath);
      items.push({
        name: dirent.name,
        relative: relative ? `${relative}/${dirent.name}` : dirent.name,
        isDir: info.isDirectory(),
        size: Number(info.size),
        mtimeMs: Number(info.mtimeMs),
      });
    } catch {
      // Entry disappeared between readdir and stat; omit it.
    }
  }
  items.sort(
    (a, b) =>
      Number(b.isDir) - Number(a.isDir) ||
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
  );
  return items;
}

function requiredRelative(input: unknown, message = "Invalid path"): string {
  const relative = normalizeRelative(input);
  if (relative === null) throw new PublicFolderError(message, 400);
  return relative;
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException)?.code;
}

async function statOrNull(target: string) {
  try {
    return await stat(target);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
}

export interface ResolvedPublicItem {
  root: string;
  relative: string;
  absolute: string;
  info: Awaited<ReturnType<typeof stat>>;
}

/** Resolve and stat any file or folder inside Public. Empty relative means the root folder. */
export async function getPublicItem(relativeInput: unknown): Promise<ResolvedPublicItem> {
  const root = await resolvePublicRoot();
  const relative = requiredRelative(relativeInput);
  const absolute = resolveWithin(root, relative);
  if (!absolute) throw new PublicFolderError("Invalid path", 400);
  const info = await statOrNull(absolute);
  if (!info) throw new PublicFolderError("Item not found", 404);
  if (!info.isFile() && !info.isDirectory()) {
    throw new PublicFolderError("Only files and folders are supported", 400);
  }
  return { root, relative, absolute, info };
}

export interface PublicDirectoryListing {
  root: string;
  relative: string;
  items: PublicItem[];
  mtimeMs: number;
}

export async function listPublicDirectory(relativeInput: unknown): Promise<PublicDirectoryListing> {
  const item = await getPublicItem(relativeInput);
  if (!item.info.isDirectory()) throw new PublicFolderError("Folder not found", 404);
  const items = await listPublicItems(item.root, item.relative);
  return { root: item.root, relative: item.relative, items, mtimeMs: Number(item.info.mtimeMs) };
}

export async function createPublicFolder(parentInput: unknown, rawName: unknown) {
  const root = await resolvePublicRoot();
  const parentRelative = requiredRelative(parentInput, "Invalid folder path");
  const name = sanitizeEntryName(typeof rawName === "string" ? rawName : "");
  if (!name) throw new PublicFolderError("A valid folder name is required", 400);
  const parent = resolveWithin(root, parentRelative);
  if (!parent) throw new PublicFolderError("Invalid folder path", 400);
  const parentInfo = await statOrNull(parent);
  if (!parentInfo?.isDirectory()) throw new PublicFolderError("Parent folder not found", 404);
  const target = path.join(parent, name);
  try {
    await mkdir(target);
  } catch (error) {
    if (errorCode(error) === "EEXIST") throw new PublicFolderError(`"${name}" already exists`, 409);
    throw error;
  }
  return { success: true as const, name, path: parentRelative ? `${parentRelative}/${name}` : name };
}

export async function deletePublicItem(relativeInput: unknown) {
  const root = await resolvePublicRoot();
  const relative = requiredRelative(relativeInput, "Invalid item path");
  if (!relative) throw new PublicFolderError("An item path is required", 400);
  const target = resolveWithin(root, relative);
  if (!target || target === path.resolve(root)) throw new PublicFolderError("Invalid item path", 400);
  const info = await statOrNull(target);
  if (!info) throw new PublicFolderError("Item not found", 404);
  if (!info.isFile() && !info.isDirectory()) {
    throw new PublicFolderError("Only files and folders can be deleted", 400);
  }
  await rm(target, { recursive: info.isDirectory(), force: false });
  return { success: true as const, path: relative };
}

export interface UploadedPublicFile {
  success: true;
  filename: string;
  path: string;
  size: number;
}

/** Raw stream upload preserving the existing no-overwrite/unique-name behavior. */
export async function uploadPublicFile(
  parentInput: unknown,
  rawFilename: unknown,
  input: NodeJS.ReadableStream
): Promise<UploadedPublicFile> {
  const root = await resolvePublicRoot();
  const relative = requiredRelative(parentInput, "Invalid folder path");
  const filename = sanitizeEntryName(typeof rawFilename === "string" ? rawFilename : "");
  if (!filename) throw new PublicFolderError("A valid filename is required", 400);
  const directory = resolveWithin(root, relative);
  if (!directory) throw new PublicFolderError("Invalid folder path", 400);
  const info = await statOrNull(directory);
  if (!info?.isDirectory()) throw new PublicFolderError("Target folder not found", 404);

  const destination = await uniqueDestination(directory, filename);
  const tempPath = path.join(directory, `.upload-${Date.now()}-${Math.random().toString(36).slice(2)}.part`);
  try {
    await pipeline(input, createWriteStream(tempPath));
    await rename(tempPath, destination);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw new PublicFolderError(`Upload failed: ${(error as Error).message}`, 500);
  }
  const saved = await stat(destination);
  const savedName = path.basename(destination);
  return {
    success: true,
    filename: savedName,
    path: relative ? `${relative}/${savedName}` : savedName,
    size: saved.size,
  };
}

interface ExactFileTarget {
  root: string;
  relative: string;
  target: string;
  parent: string;
  existed: boolean;
}

async function prepareExactFileTarget(relativeInput: unknown, overwrite: boolean): Promise<ExactFileTarget> {
  const root = await resolvePublicRoot();
  const relative = requiredRelative(relativeInput, "Invalid file path");
  if (!relative) throw new PublicFolderError("A file path is required", 400);
  const target = resolveWithin(root, relative);
  if (!target) throw new PublicFolderError("Invalid file path", 400);
  const parent = path.dirname(target);
  const parentInfo = await statOrNull(parent);
  if (!parentInfo?.isDirectory()) throw new PublicFolderError("Destination folder not found", 409);
  const existing = await statOrNull(target);
  if (existing && !existing.isFile()) throw new PublicFolderError("Destination is a folder", 409);
  if (existing && !overwrite) throw new PublicFolderError("File already exists", 409);
  return { root, relative, target, parent, existed: Boolean(existing) };
}

/** Write to an exact file path, creating parent folders is not allowed; parent must exist. */
export async function writePublicFile(
  relativeInput: unknown,
  input: NodeJS.ReadableStream,
  overwrite = true
): Promise<UploadedPublicFile & { overwritten: boolean }> {
  const { relative, target, parent, existed } = await prepareExactFileTarget(relativeInput, overwrite);
  const tempPath = path.join(parent, `.upload-${Date.now()}-${Math.random().toString(36).slice(2)}.part`);
  try {
    await pipeline(input, createWriteStream(tempPath));
    await rename(tempPath, target);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw new PublicFolderError(`Upload failed: ${(error as Error).message}`, 500);
  }
  const saved = await stat(target);
  return {
    success: true,
    filename: path.basename(target),
    path: relative,
    size: saved.size,
    overwritten: existed,
  };
}

export async function writePublicBuffer(
  relativeInput: unknown,
  buffer: Buffer,
  overwrite = true
): Promise<UploadedPublicFile & { overwritten: boolean }> {
  const { relative, target, parent, existed } = await prepareExactFileTarget(relativeInput, overwrite);
  const tempPath = path.join(parent, `.upload-${Date.now()}-${Math.random().toString(36).slice(2)}.part`);
  try {
    await writeFile(tempPath, buffer);
    await rename(tempPath, target);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
  return {
    success: true,
    filename: path.basename(target),
    path: relative,
    size: buffer.length,
    overwritten: existed,
  };
}

export async function readPublicFileBuffer(relativeInput: unknown, maxBytes: number) {
  const item = await getPublicItem(relativeInput);
  if (!item.relative) throw new PublicFolderError("A file path is required", 400);
  if (!item.info.isFile()) throw new PublicFolderError("Not a file", 400);
  if (item.info.size > maxBytes) {
    throw new PublicFolderError(
      `File is too large to read through this tool (${item.info.size} bytes; limit ${maxBytes} bytes). Use the API or WebDAV to download it.`,
      413
    );
  }
  const buffer = await readFile(item.absolute);
  return { ...item, buffer };
}

async function prepareDestination(
  source: ResolvedPublicItem,
  destinationInput: unknown,
  overwrite: boolean
) {
  const destinationRelative = requiredRelative(destinationInput, "Invalid destination path");
  if (!destinationRelative) throw new PublicFolderError("A destination path is required", 400);
  const destination = resolveWithin(source.root, destinationRelative);
  if (!destination) throw new PublicFolderError("Invalid destination path", 400);
  if (destination === path.resolve(source.root)) {
    throw new PublicFolderError("Invalid destination path", 400);
  }
  if (destination === source.absolute) {
    return { destinationRelative, destination, samePath: true, existed: true };
  }
  if (source.info.isDirectory() && destination.startsWith(source.absolute + path.sep)) {
    throw new PublicFolderError("Cannot move or copy a folder into itself", 400);
  }
  const destinationParent = path.dirname(destination);
  const parentInfo = await statOrNull(destinationParent);
  if (!parentInfo?.isDirectory()) throw new PublicFolderError("Destination folder not found", 409);
  const existing = await statOrNull(destination);
  if (existing && !overwrite) throw new PublicFolderError("Destination already exists", 409);
  if (existing) await rm(destination, { recursive: existing.isDirectory(), force: false });
  return { destinationRelative, destination, samePath: false, existed: Boolean(existing) };
}

export async function movePublicItem(fromInput: unknown, toInput: unknown, overwrite = true) {
  const source = await getPublicItem(fromInput);
  if (!source.relative) throw new PublicFolderError("A source path is required", 400);
  const dest = await prepareDestination(source, toInput, overwrite);
  if (!dest.samePath) await rename(source.absolute, dest.destination);
  return {
    success: true as const,
    from: source.relative,
    to: dest.destinationRelative,
    overwritten: dest.existed && !dest.samePath,
  };
}

export async function copyPublicItem(fromInput: unknown, toInput: unknown, overwrite = true) {
  const source = await getPublicItem(fromInput);
  if (!source.relative) throw new PublicFolderError("A source path is required", 400);
  const dest = await prepareDestination(source, toInput, overwrite);
  if (!dest.samePath) {
    await cp(source.absolute, dest.destination, {
      recursive: source.info.isDirectory(),
      force: false,
      errorOnExist: true,
      preserveTimestamps: true,
    });
  }
  return {
    success: true as const,
    from: source.relative,
    to: dest.destinationRelative,
    overwritten: dest.existed && !dest.samePath,
  };
}
