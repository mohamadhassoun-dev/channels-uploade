/**
 * Minimal WebDAV server for the Public NAS folder.
 *
 * URL: /public/dav/ (same HTTP Basic auth as /public/)
 * Supports mounting as a network folder on laptops and mobile file-manager
 * apps: OPTIONS, PROPFIND, PROPPATCH, GET/HEAD, PUT, DELETE, MKCOL, MOVE,
 * COPY, LOCK, and UNLOCK. Only the Public folder is exposed.
 */

import { randomUUID } from "crypto";
import * as path from "path";
import type { Express, NextFunction, Request, Response } from "express";
import {
  PublicFolderError,
  copyPublicItem,
  createPublicFolder,
  deletePublicItem,
  getPublicItem,
  listPublicDirectory,
  movePublicItem,
  normalizeRelative,
  writePublicFile,
} from "./publicFolderStore";

const DAV_PREFIX = "/public/dav";
const ALLOWED_METHODS = "OPTIONS, GET, HEAD, PUT, DELETE, MKCOL, PROPFIND, PROPPATCH, MOVE, COPY, LOCK, UNLOCK";

interface DavEntry {
  relative: string;
  name: string;
  isDir: boolean;
  size: number;
  mtimeMs: number;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function hrefFor(relative: string, isDir: boolean): string {
  const encoded = relative
    ? relative
        .split("/")
        .map((segment) => encodeURIComponent(segment))
        .join("/")
    : "";
  if (!encoded) return `${DAV_PREFIX}/`;
  return `${DAV_PREFIX}/${encoded}${isDir ? "/" : ""}`;
}

function mimeTypeFor(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  const types: Record<string, string> = {
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".mkv": "video/x-matroska",
    ".avi": "video/x-msvideo",
    ".mov": "video/quicktime",
    ".ts": "video/mp2t",
    ".webm": "video/webm",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".aac": "audio/aac",
    ".flac": "audio/flac",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".txt": "text/plain; charset=utf-8",
    ".json": "application/json",
    ".xml": "application/xml",
    ".html": "text/html; charset=utf-8",
    ".pdf": "application/pdf",
    ".zip": "application/zip",
  };
  return types[ext] || "application/octet-stream";
}

function requestRelative(req: Request): string | null {
  const rawPath = req.path || "/";
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  return normalizeRelative(decoded);
}

function destinationRelative(req: Request): string | null {
  const header = req.headers.destination;
  if (typeof header !== "string" || !header.trim()) return null;
  let pathname: string;
  try {
    pathname = new URL(header, "http://localhost").pathname;
  } catch {
    return null;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  if (decoded !== DAV_PREFIX && !decoded.startsWith(`${DAV_PREFIX}/`)) return null;
  return normalizeRelative(decoded.slice(DAV_PREFIX.length));
}

function entryXml(entry: DavEntry, index: number): string {
  const name = entry.relative ? entry.name : "Public";
  const href = hrefFor(entry.relative, entry.isDir);
  const resourceType = entry.isDir ? "<D:resourcetype><D:collection/></D:resourcetype>" : "<D:resourcetype/>";
  const etag = `"${entry.size.toString(16)}-${Math.floor(entry.mtimeMs).toString(16)}-${index}"`;
  const props = `
        <D:displayname>${escapeXml(name)}</D:displayname>
        ${resourceType}
        <D:getcontentlength>${entry.size}</D:getcontentlength>
        ${entry.isDir ? "" : `<D:getcontenttype>${escapeXml(mimeTypeFor(name))}</D:getcontenttype>`}
        <D:getetag>${escapeXml(etag)}</D:getetag>
        <D:getlastmodified>${new Date(entry.mtimeMs).toUTCString()}</D:getlastmodified>
        <D:creationdate>${new Date(entry.mtimeMs).toISOString()}</D:creationdate>
        <D:supportedlock>
          <D:lockentry>
            <D:lockscope><D:exclusive/></D:lockscope>
            <D:locktype><D:write/></D:locktype>
          </D:lockentry>
        </D:supportedlock>`;
  return `  <D:response>
    <D:href>${escapeXml(href)}</D:href>
    <D:propstat>
      <D:prop>${props}
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>`;
}

function multiStatusXml(entries: DavEntry[]): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
${entries.map((entry, index) => entryXml(entry, index)).join("\n")}
</D:multistatus>
`;
}

function lockXml(token: string, relative: string, isDir: boolean): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<D:prop xmlns:D="DAV:">
  <D:lockdiscovery>
    <D:activelock>
      <D:locktype><D:write/></D:locktype>
      <D:lockscope><D:exclusive/></D:lockscope>
      <D:depth>${isDir ? "infinity" : "0"}</D:depth>
      <D:owner><D:href>${escapeXml(DAV_PREFIX)}</D:href></D:owner>
      <D:timeout>Second-3600</D:timeout>
      <D:locktoken><D:href>${escapeXml(token)}</D:href></D:locktoken>
      <D:lockroot><D:href>${escapeXml(hrefFor(relative, isDir))}</D:href></D:lockroot>
    </D:activelock>
  </D:lockdiscovery>
</D:prop>
`;
}

function sendDavError(res: Response, error: unknown) {
  if (res.headersSent) return;
  const code = (error as NodeJS.ErrnoException)?.code;
  const status =
    error instanceof PublicFolderError
      ? error.statusCode
      : code === "ENOENT"
        ? 404
        : code === "EACCES" || code === "EROFS"
          ? 503
          : 500;
  const message =
    error instanceof PublicFolderError
      ? error.message
      : (error as Error)?.message || "Public folder request failed";
  res.status(status).type("text/plain").send(message);
}

function wrapDav(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, _next: NextFunction) => {
    handler(req, res).catch((error: unknown) => {
      console.error(`[PublicWebDAV] ${req.method} failed:`, error);
      sendDavError(res, error);
    });
  };
}

export function registerPublicWebDavRoute(app: Express) {
  app.use("/public/dav", (_req, res, next) => {
    res.setHeader("DAV", "1, 2");
    res.setHeader("MS-Author-Via", "DAV");
    res.setHeader("Accept-Ranges", "bytes");
    next();
  });

  app.use(
    "/public/dav",
    wrapDav(async (req, res) => {
      const method = req.method.toUpperCase();

      if (method === "OPTIONS") {
        res.setHeader("Allow", ALLOWED_METHODS);
        res.status(200).end();
        return;
      }

      if (method === "PROPFIND") {
        const relative = requestRelative(req);
        if (relative === null) throw new PublicFolderError("Invalid path", 400);
        const target = await getPublicItem(relative);
        const isDir = target.info.isDirectory();
        const entries: DavEntry[] = [
          {
            relative: target.relative,
            name: target.relative ? path.posix.basename(target.relative) : "Public",
            isDir,
            size: Number(target.info.size),
            mtimeMs: Number(target.info.mtimeMs),
          },
        ];
        const depth = String(req.headers.depth ?? "infinity").toLowerCase();
        if (isDir && depth !== "0") {
          const listing = await listPublicDirectory(relative);
          for (const item of listing.items) {
            entries.push({
              relative: item.relative,
              name: item.name,
              isDir: item.isDir,
              size: item.size,
              mtimeMs: item.mtimeMs,
            });
          }
        }
        res.status(207).setHeader("Content-Type", "application/xml; charset=utf-8");
        res.send(multiStatusXml(entries));
        return;
      }

      if (method === "PROPPATCH") {
        const relative = requestRelative(req);
        if (relative === null) throw new PublicFolderError("Invalid path", 400);
        const target = await getPublicItem(relative);
        req.resume();
        const href = escapeXml(hrefFor(target.relative, target.info.isDirectory()));
        const xml = `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>${href}</D:href>
    <D:propstat>
      <D:prop/>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>
</D:multistatus>
`;
        res.status(207).setHeader("Content-Type", "application/xml; charset=utf-8");
        res.send(xml);
        return;
      }

      if (method === "GET" || method === "HEAD") {
        const relative = requestRelative(req);
        if (relative === null) throw new PublicFolderError("Invalid path", 400);
        if (!relative) {
          res.setHeader("Allow", ALLOWED_METHODS);
          res.status(405).type("text/plain").send("WebDAV folder listing requires PROPFIND");
          return;
        }
        const item = await getPublicItem(relative);
        if (!item.info.isFile()) {
          res.setHeader("Allow", ALLOWED_METHODS);
          res.status(405).type("text/plain").send("GET only supports files");
          return;
        }
        res.setHeader("Cache-Control", "private, max-age=0, must-revalidate");
        res.sendFile(item.absolute, { dotfiles: "deny" }, (error) => {
          if (error && !res.headersSent) sendDavError(res, error);
        });
        return;
      }

      if (method === "PUT") {
        const relative = requestRelative(req);
        if (relative === null) throw new PublicFolderError("Invalid path", 400);
        if (!relative) {
          res.status(405).type("text/plain").send("Cannot PUT the root folder");
          return;
        }
        const result = await writePublicFile(relative, req, true);
        res.status(result.overwritten ? 204 : 201).end();
        return;
      }

      if (method === "DELETE") {
        const relative = requestRelative(req);
        if (relative === null) throw new PublicFolderError("Invalid path", 400);
        if (!relative) {
          res.status(405).type("text/plain").send("Cannot delete the root folder");
          return;
        }
        await deletePublicItem(relative);
        res.status(204).end();
        return;
      }

      if (method === "MKCOL") {
        const relative = requestRelative(req);
        if (relative === null) throw new PublicFolderError("Invalid path", 400);
        if (!relative) {
          res.status(405).type("text/plain").send("Root folder already exists");
          return;
        }
        const parent = path.posix.dirname(relative);
        const name = path.posix.basename(relative);
        try {
          await createPublicFolder(parent === "." ? "" : parent, name);
        } catch (error) {
          if (error instanceof PublicFolderError) {
            if (error.statusCode === 409) {
              res.status(405).type("text/plain").send("Folder already exists");
              return;
            }
            if (error.statusCode === 404) {
              res.status(409).type("text/plain").send("Parent folder does not exist");
              return;
            }
          }
          throw error;
        }
        res.status(201).end();
        return;
      }

      if (method === "MOVE" || method === "COPY") {
        const sourceRelative = requestRelative(req);
        if (sourceRelative === null) throw new PublicFolderError("Invalid path", 400);
        if (!sourceRelative) {
          res.status(405).type("text/plain").send("Cannot move or copy the root folder");
          return;
        }
        const destRelative = destinationRelative(req);
        if (destRelative === null || !destRelative) {
          res.status(400).type("text/plain").send("A valid Destination header is required");
          return;
        }
        const overwrite = String(req.headers.overwrite ?? "T").toUpperCase() !== "F";
        const result =
          method === "MOVE"
            ? await movePublicItem(sourceRelative, destRelative, overwrite)
            : await copyPublicItem(sourceRelative, destRelative, overwrite);
        if (result.overwritten || result.from === result.to) {
          res.status(204).end();
        } else {
          res.status(201).end();
        }
        return;
      }

      if (method === "LOCK") {
        const relative = requestRelative(req);
        if (relative === null) throw new PublicFolderError("Invalid path", 400);
        const target = await getPublicItem(relative);
        req.resume();
        const token = `opaquelocktoken:${randomUUID()}`;
        res.status(200);
        res.setHeader("Lock-Token", `<${token}>`);
        res.setHeader("Content-Type", "application/xml; charset=utf-8");
        res.send(lockXml(token, target.relative, target.info.isDirectory()));
        return;
      }

      if (method === "UNLOCK") {
        req.resume();
        res.status(204).end();
        return;
      }

      res.setHeader("Allow", ALLOWED_METHODS);
      res.status(405).type("text/plain").send("Method not supported");
    })
  );
}
