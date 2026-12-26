/**
 * REST API for the password-protected Public NAS folder.
 *
 * All endpoints live under /public/api and use the same HTTP Basic credentials
 * as the browser share (admin / admin@123 by default). Only files and folders
 * inside the Public folder are accessible.
 */

import type { Express, NextFunction, Request, Response } from "express";
import {
  PublicFolderError,
  copyPublicItem,
  createPublicFolder,
  deletePublicItem,
  getPublicItem,
  listPublicDirectory,
  movePublicItem,
  uploadPublicFile,
  writePublicFile,
  type PublicItem,
} from "./publicFolderStore";

function jsonError(res: Response, error: unknown) {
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
  res.status(status).json({ success: false, error: message });
}

function wrapJson(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, _next: NextFunction) => {
    handler(req, res).catch((error: unknown) => {
      console.error("[PublicAPI] Request failed:", error);
      if (res.headersSent) return;
      jsonError(res, error);
    });
  };
}

function publicUrlFor(item: Pick<PublicItem, "isDir" | "relative">): string {
  if (item.isDir) {
    return `/public/?${new URLSearchParams({ path: item.relative }).toString()}`;
  }
  return `/public/file?${new URLSearchParams({ path: item.relative }).toString()}`;
}

function apiUrlFor(item: Pick<PublicItem, "isDir" | "relative">): string {
  if (item.isDir) {
    return `/public/api/files?${new URLSearchParams({ path: item.relative }).toString()}`;
  }
  return `/public/api/file?${new URLSearchParams({ path: item.relative }).toString()}`;
}

function serializeItem(item: PublicItem) {
  return {
    name: item.name,
    path: item.relative,
    type: item.isDir ? "folder" : "file",
    isDirectory: item.isDir,
    size: item.size,
    modifiedAt: new Date(item.mtimeMs).toISOString(),
    publicUrl: publicUrlFor(item),
    apiUrl: apiUrlFor(item),
  };
}

export function registerPublicApiRoute(app: Express) {
  // List a folder: GET /public/api/files?path=subfolder
  app.get(
    "/public/api/files",
    wrapJson(async (req, res) => {
      const listing = await listPublicDirectory(req.query.path);
      res.json({
        success: true,
        path: listing.relative,
        count: listing.items.length,
        items: listing.items.map(serializeItem),
      });
    })
  );

  // Stat one item: GET /public/api/info?path=subfolder/file.mp4
  app.get(
    "/public/api/info",
    wrapJson(async (req, res) => {
      const item = await getPublicItem(req.query.path);
      const isDir = item.info.isDirectory();
      res.json({
        success: true,
        item: {
          name: item.relative ? item.relative.split("/").pop() : "Public",
          path: item.relative,
          type: isDir ? "folder" : "file",
          isDirectory: isDir,
          size: Number(item.info.size),
          modifiedAt: item.info.mtimeMs ? new Date(Number(item.info.mtimeMs)).toISOString() : null,
          publicUrl: publicUrlFor({ isDir, relative: item.relative }),
          apiUrl: apiUrlFor({ isDir, relative: item.relative }),
        },
      });
    })
  );

  // Download a file: GET /public/api/file?path=subfolder/file.mp4[&download=1]
  app.get(
    "/public/api/file",
    wrapJson(async (req, res) => {
      const item = await getPublicItem(req.query.path);
      if (!item.relative || !item.info.isFile()) {
        res.status(404).json({ success: false, error: "File not found" });
        return;
      }
      res.setHeader("Cache-Control", "private, max-age=0, must-revalidate");
      if (req.query.download === "1") {
        res.download(item.absolute, item.relative.split("/").pop() || "download", (error) => {
          if (error && !res.headersSent) jsonError(res, error);
        });
      } else {
        res.sendFile(item.absolute, { dotfiles: "deny" }, (error) => {
          if (error && !res.headersSent) jsonError(res, error);
        });
      }
    })
  );

  // Raw stream upload with automatic unique filename:
  // POST /public/api/upload?path=subfolder&filename=clip.mp4
  app.post(
    "/public/api/upload",
    wrapJson(async (req, res) => {
      const result = await uploadPublicFile(req.query.path, req.query.filename, req);
      res.json(result);
    })
  );

  // Raw stream write to an exact path:
  // PUT /public/api/file?path=subfolder/file.mp4[&overwrite=0]
  app.put(
    "/public/api/file",
    wrapJson(async (req, res) => {
      const overwrite = req.query.overwrite !== "0" && req.query.overwrite !== "false";
      const result = await writePublicFile(req.query.path, req, overwrite);
      res.status(result.overwritten ? 200 : 201).json(result);
    })
  );

  // Delete a file or folder recursively: DELETE /public/api/item?path=subfolder/file.mp4
  app.delete(
    "/public/api/item",
    wrapJson(async (req, res) => {
      const result = await deletePublicItem(req.query.path);
      res.json(result);
    })
  );

  // Create a subfolder: POST /public/api/folder?path=parent&name=NewFolder
  app.post(
    "/public/api/folder",
    wrapJson(async (req, res) => {
      const result = await createPublicFolder(req.query.path, req.query.name);
      res.json(result);
    })
  );

  // Move or rename: POST /public/api/move?from=a.txt&to=folder/b.txt[&overwrite=0]
  app.post(
    "/public/api/move",
    wrapJson(async (req, res) => {
      const overwrite = req.query.overwrite !== "0" && req.query.overwrite !== "false";
      const result = await movePublicItem(req.query.from, req.query.to, overwrite);
      res.json(result);
    })
  );

  // Copy: POST /public/api/copy?from=a.txt&to=folder/b.txt[&overwrite=0]
  app.post(
    "/public/api/copy",
    wrapJson(async (req, res) => {
      const overwrite = req.query.overwrite !== "0" && req.query.overwrite !== "false";
      const result = await copyPublicItem(req.query.from, req.query.to, overwrite);
      res.json(result);
    })
  );
}
