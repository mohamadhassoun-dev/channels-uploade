/**
 * Password-protected public NAS folder browser.
 *
 * Serves only the `Public` folder inside the mounted NAS upload share (or
 * PLAYOUT_PUBLIC_DIR when explicitly configured) so it can be opened from
 * another device in a browser. The rest of the playout server and the channel
 * folders remain behind their own access controls.
 *
 * URL: http://<server-ip>:<port>/public/
 * Login defaults: admin / admin@123 (override with PLAYOUT_PUBLIC_USER and
 * PLAYOUT_PUBLIC_PASSWORD).
 */

import { createWriteStream } from "fs";
import { mkdir, rename, rm, stat, unlink } from "fs/promises";
import * as path from "path";
import { pipeline } from "stream/promises";
import type { Express, NextFunction, Request, Response } from "express";
import {
  PublicFolderError,
  listPublicItems,
  normalizeRelative,
  requirePublicAuth,
  resolvePublicRoot,
  resolveWithin,
  sanitizeEntryName,
  uniqueDestination,
  type PublicItem,
} from "./publicFolderStore";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = -1;
  do {
    value /= 1024;
    unit++;
  } while (value >= 1024 && unit < units.length - 1);
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[unit]}`;
}

function formatDate(time: number): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(time));
  } catch {
    return "";
  }
}

function folderHref(relative: string): string {
  return relative ? `/public/?path=${encodeURIComponent(relative)}` : "/public/";
}

function fileHref(relative: string, download = false): string {
  const query = new URLSearchParams({ path: relative });
  if (download) query.set("download", "1");
  return `/public/file?${query.toString()}`;
}

function shapeIcon(isDir: boolean): string {
  return isDir
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2h8l4 4v16H6z"/><path d="M14 2v4h4"/></svg>';
}

function renderDirectoryPage(root: string, relative: string, items: PublicItem[]): string {
  const segments = relative ? relative.split("/") : [];
  const breadcrumbs: string[] = [`<a href="/public/">Public</a>`];
  let accumulated = "";
  for (const segment of segments) {
    accumulated = accumulated ? `${accumulated}/${segment}` : segment;
    breadcrumbs.push(`<span class="sep">/</span><a href="${folderHref(accumulated)}">${escapeHtml(segment)}</a>`);
  }

  const rows = items
    .map((item) => {
      const href = item.isDir ? folderHref(item.relative) : fileHref(item.relative);
      const deleteButton = `<button type="button" class="button danger delete-button" data-path="${escapeHtml(item.relative)}" data-name="${escapeHtml(item.name)}" data-dir="${item.isDir ? "1" : "0"}">Delete</button>`;
      const action = item.isDir
        ? `<a class="button" href="${href}">Open</a>${deleteButton}`
        : `<a class="button" href="${href}">Open</a><a class="button secondary" href="${fileHref(item.relative, true)}">Download</a>${deleteButton}`;
      const meta = item.isDir ? "Folder" : `${formatSize(item.size)} · ${formatDate(item.mtimeMs)}`;
      return `<div class="row">
        <div class="file-icon ${item.isDir ? "folder" : "file"}">${shapeIcon(item.isDir)}</div>
        <div class="file-main">
          <a class="name" href="${href}" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</a>
          <div class="meta">${escapeHtml(meta)}</div>
        </div>
        <div class="actions">${action}</div>
      </div>`;
    })
    .join("\n");

  const listing = rows || `<div class="empty">This folder is empty yet. Use <strong>Upload files</strong> or <strong>New folder</strong> to add content.</div>`;
  const title = relative ? `Public / ${relative}` : "Public NAS";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    :root { color-scheme: dark; --bg:#0b1220; --panel:#121c31; --panel-2:#182541; --line:#263657; --text:#e8eefc; --muted:#94a6c7; --accent:#4f8cff; --accent-2:#22c55e; --danger:#ff6b6b; }
    * { box-sizing: border-box; }
    body { margin:0; font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; background: radial-gradient(1200px 600px at 15% -10%, #173261 0%, transparent 55%), var(--bg); color:var(--text); min-height:100vh; }
    .wrap { max-width: 980px; margin: 0 auto; padding: 28px 16px 60px; }
    header { display:flex; flex-wrap:wrap; gap:16px; align-items:center; justify-content:space-between; margin-bottom:18px; }
    .brand { display:flex; align-items:center; gap:12px; min-width:0; }
    .brand-mark { width:46px; height:46px; border-radius:14px; display:grid; place-items:center; background:linear-gradient(135deg,#2b5fd9,#1a3d91); box-shadow:0 8px 24px rgba(38,90,210,.35); flex:0 0 auto; }
    .brand-mark svg { width:26px; height:26px; fill:none; stroke:#fff; stroke-width:1.8; }
    .brand h1 { font-size:20px; margin:0; line-height:1.2; }
    .brand p { margin:3px 0 0; color:var(--muted); font-size:12px; }
    .toolbar { display:flex; gap:8px; flex-wrap:wrap; }
    button, .button { appearance:none; border:1px solid transparent; border-radius:10px; padding:9px 14px; font-size:13px; font-weight:600; color:#fff; background:var(--accent); cursor:pointer; text-decoration:none; display:inline-flex; align-items:center; justify-content:center; gap:6px; transition:filter .15s ease, background .15s ease; white-space:nowrap; }
    button:hover, .button:hover { filter:brightness(1.1); }
    button:disabled { opacity:.55; cursor:not-allowed; }
    button.success { background:#1f9d55; }
    .button.secondary { background:var(--panel-2); border-color:var(--line); color:var(--text); }
    .button.danger { background:rgba(255,107,107,.14); border-color:rgba(255,107,107,.45); color:#ff9c9c; }
    .button.danger:hover { background:rgba(255,107,107,.24); }
    .panel { background:rgba(18,28,49,.9); border:1px solid var(--line); border-radius:16px; overflow:hidden; box-shadow:0 18px 50px rgba(0,0,0,.28); }
    .crumbs { padding:12px 16px; border-bottom:1px solid var(--line); color:var(--muted); font-size:13px; overflow-wrap:anywhere; }
    .crumbs a { color:var(--text); text-decoration:none; }
    .crumbs a:hover { color:#8ab4ff; }
    .crumbs .sep { margin:0 7px; color:#506486; }
    .rows { display:flex; flex-direction:column; }
    .row { display:flex; align-items:center; gap:12px; padding:11px 14px; border-bottom:1px solid rgba(38,54,87,.7); }
    .row:last-child { border-bottom:0; }
    .row:hover { background:rgba(79,140,255,.06); }
    .file-icon { width:38px; height:38px; border-radius:10px; display:grid; place-items:center; flex:0 0 auto; }
    .file-icon svg { width:21px; height:21px; fill:none; stroke:currentColor; stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round; }
    .file-icon.folder { color:#ffc857; background:rgba(255,200,87,.12); }
    .file-icon.file { color:#7fb0ff; background:rgba(127,176,255,.12); }
    .file-main { min-width:0; flex:1; }
    .name { color:var(--text); text-decoration:none; font-size:14px; font-weight:600; display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .name:hover { color:#8ab4ff; }
    .meta { color:var(--muted); font-size:11.5px; margin-top:3px; }
    .actions { display:flex; gap:6px; flex:0 0 auto; }
    .actions .button { padding:7px 10px; font-size:12px; }
    .empty { padding:44px 20px; text-align:center; color:var(--muted); font-size:14px; }
    .status { min-height:22px; margin:12px 2px 0; font-size:12.5px; color:var(--muted); }
    .status.error { color:var(--danger); }
    .progress { height:4px; background:rgba(255,255,255,.08); border-radius:99px; overflow:hidden; margin:8px 0 0; display:none; }
    .progress > div { height:100%; width:0; background:linear-gradient(90deg,#4f8cff,#22c55e); transition:width .15s linear; }
    .foot { margin-top:14px; color:var(--muted); font-size:11.5px; text-align:center; line-height:1.7; }
    .foot code { color:#cbd9f5; background:rgba(255,255,255,.06); padding:1px 5px; border-radius:5px; }
    /* Buffy browser terminal launcher */
    .chat-launcher { position:fixed; right:18px; bottom:18px; z-index:99; border-radius:999px; padding:11px 16px; background:linear-gradient(135deg,#6f5cff,#2c6cff); box-shadow:0 12px 35px rgba(43,108,255,.45); display:flex; align-items:center; gap:8px; color:#fff; text-decoration:none; }
    .chat-launcher svg { width:17px; height:17px; fill:none; stroke:currentColor; stroke-width:2; stroke-linecap:round; stroke-linejoin:round; }
    @media (max-width: 640px) {
      .chat-launcher { right:14px; bottom:14px; }
    }
    @media (max-width: 640px) {
      .wrap { padding:16px 10px 40px; }
      .brand h1 { font-size:17px; }
      .row { padding:10px; gap:9px; flex-wrap:wrap; }
      .actions { width:100%; padding-left:47px; }
      .actions .button { flex:1; }
      .toolbar { width:100%; }
      .toolbar button { flex:1; }
    }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div class="brand">
        <div class="brand-mark"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M8 12h8M8 15h5"/></svg></div>
        <div>
          <h1>Playout Public NAS</h1>
          <p>Password-protected share · ${escapeHtml(root)}</p>
        </div>
      </div>
      <div class="toolbar">
        <a class="button" id="chat-open-button" href="/public/buffy-terminal/" target="_blank" rel="noopener" aria-label="Chat with Buffy">Chat with Buffy</a>
        <button type="button" class="success" id="upload-button">Upload files</button>
        <button type="button" id="new-folder-button">New folder</button>
        <input type="file" id="upload-input" multiple hidden>
      </div>
    </header>
    <div class="panel">
      <div class="crumbs">${breadcrumbs.join(" ")}</div>
      <div class="rows">${listing}</div>
    </div>
    <div class="progress" id="progress"><div id="progress-bar"></div></div>
    <div class="status" id="status">Signed in as admin. Files are stored directly in the NAS folder.</div>
    <div class="foot">Playout Public Share · only the Public folder is exposed here<br>WebDAV folder: <code>/public/dav/</code> · REST API: <code>/public/api/files</code> · MCP: <code>/public/mcp</code></div>
  </div>

  <a class="chat-launcher" id="chat-launcher" href="/public/buffy-terminal/" target="_blank" rel="noopener" aria-label="Chat with Buffy">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/></svg>
    <span>Chat with Buffy</span>
  </a>

  <script>
    (function () {
      const currentPath = new URLSearchParams(location.search).get("path") || "";
      const uploadButton = document.getElementById("upload-button");
      const uploadInput = document.getElementById("upload-input");
      const newFolderButton = document.getElementById("new-folder-button");
      const status = document.getElementById("status");
      const progress = document.getElementById("progress");
      const progressBar = document.getElementById("progress-bar");

      function setStatus(message, isError) {
        status.textContent = message;
        status.className = isError ? "status error" : "status";
      }

      function requestJson(url, method) {
        return fetch(url, { method: method || "POST" }).then(async function (response) {
          const text = await response.text();
          let data = null;
          try { data = JSON.parse(text); } catch (error) {}
          if (!response.ok) throw new Error((data && data.error) || text || ("Request failed (" + response.status + ")"));
          return data;
        });
      }

      function postJson(url) {
        return requestJson(url, "POST");
      }

      function uploadOne(file) {
        return new Promise(function (resolve, reject) {
          const xhr = new XMLHttpRequest();
          const query = new URLSearchParams({ path: currentPath, filename: file.name });
          xhr.open("POST", "/public/upload?" + query.toString());
          xhr.setRequestHeader("Content-Type", "application/octet-stream");
          xhr.upload.onprogress = function (event) {
            if (event.lengthComputable) {
              const percent = Math.round((event.loaded / event.total) * 100);
              progressBar.style.width = percent + "%";
              setStatus("Uploading " + file.name + " — " + percent + "%");
            }
          };
          xhr.onload = function () {
            let data = null;
            try { data = JSON.parse(xhr.responseText); } catch (error) {}
            if (xhr.status >= 200 && xhr.status < 300) resolve(data || {});
            else reject(new Error((data && data.error) || ("Upload failed (" + xhr.status + ")")));
          };
          xhr.onerror = function () { reject(new Error("Network error while uploading " + file.name)); };
          xhr.onabort = function () { reject(new Error("Upload aborted")); };
          xhr.send(file);
        });
      }

      uploadButton.addEventListener("click", function () { uploadInput.click(); });

      uploadInput.addEventListener("change", async function () {
        const files = Array.from(uploadInput.files || []);
        if (!files.length) return;
        uploadButton.disabled = true;
        newFolderButton.disabled = true;
        progress.style.display = "block";
        let completed = 0;
        try {
          for (const file of files) {
            setStatus("Uploading " + file.name + " (" + (completed + 1) + "/" + files.length + ")…");
            await uploadOne(file);
            completed++;
          }
          progressBar.style.width = "100%";
          setStatus("Upload complete. Refreshing…");
          setTimeout(function () { location.reload(); }, 450);
        } catch (error) {
          setStatus(error.message || String(error), true);
        } finally {
          uploadButton.disabled = false;
          newFolderButton.disabled = false;
          uploadInput.value = "";
        }
      });

      newFolderButton.addEventListener("click", async function () {
        const name = window.prompt("New folder name:");
        if (!name || !name.trim()) return;
        newFolderButton.disabled = true;
        try {
          const query = new URLSearchParams({ path: currentPath, name: name.trim() });
          await postJson("/public/folder?" + query.toString());
          setStatus("Folder created. Refreshing…");
          setTimeout(function () { location.reload(); }, 350);
        } catch (error) {
          setStatus(error.message || String(error), true);
        } finally {
          newFolderButton.disabled = false;
        }
      });

      document.querySelectorAll(".delete-button").forEach(function (button) {
        button.addEventListener("click", async function () {
          const targetPath = button.dataset.path || "";
          const name = button.dataset.name || targetPath;
          const isDir = button.dataset.dir === "1";
          const message = isDir
            ? 'Delete folder "' + name + '" and everything inside it? This cannot be undone.'
            : 'Delete "' + name + '"? This cannot be undone.';
          if (!window.confirm(message)) return;
          button.disabled = true;
          setStatus("Deleting " + name + "…");
          try {
            await requestJson("/public/item?path=" + encodeURIComponent(targetPath), "DELETE");
            setStatus("Deleted. Refreshing…");
            setTimeout(function () { location.reload(); }, 350);
          } catch (error) {
            setStatus(error.message || String(error), true);
            button.disabled = false;
          }
        });
      });

      window.addEventListener("dragover", function (event) { event.preventDefault(); });
      window.addEventListener("drop", async function (event) {
        event.preventDefault();
        const files = Array.from((event.dataTransfer && event.dataTransfer.files) || []);
        if (!files.length) return;
        uploadButton.disabled = true;
        newFolderButton.disabled = true;
        progress.style.display = "block";
        try {
          for (let i = 0; i < files.length; i++) {
            setStatus("Uploading " + files[i].name + " (" + (i + 1) + "/" + files.length + ")…");
            await uploadOne(files[i]);
          }
          progressBar.style.width = "100%";
          setStatus("Upload complete. Refreshing…");
          setTimeout(function () { location.reload(); }, 450);
        } catch (error) {
          setStatus(error.message || String(error), true);
        } finally {
          uploadButton.disabled = false;
          newFolderButton.disabled = false;
        }
      });
    })();
  </script>
</body>
</html>`;
}

function wrapAsync(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch((error: unknown) => {
      if (res.headersSent) {
        next(error);
        return;
      }
      console.error("[PublicFolder] Request failed:", error);
      const code = (error as NodeJS.ErrnoException)?.code;
      const status =
        error instanceof PublicFolderError
          ? error.statusCode
          : code === "ENOENT"
            ? 404
            : code === "EACCES" || code === "EROFS"
              ? 503
              : 500;
      const message = error instanceof PublicFolderError ? error.message : (error as Error).message || "Public folder is unavailable";
      res.status(status).type("text/plain").send(message);
    });
  };
}

export function registerPublicFolderRoute(app: Express) {
  app.use("/public", requirePublicAuth);
  app.use("/public", (req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    // The embedded ttyd terminal serves its own xterm assets and websocket.
    if (!req.originalUrl.split("?")[0]!.startsWith("/public/buffy-terminal")) {
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; media-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
      );
    }
    next();
  });

  // Directory browser: GET /public/ or GET /public/?path=subfolder
  const directoryHandler = wrapAsync(async (req, res) => {
    const root = await resolvePublicRoot();
    const relative = normalizeRelative(req.query.path);
    if (relative === null) {
      res.status(400).type("text/plain").send("Invalid folder path");
      return;
    }
    const directory = resolveWithin(root, relative);
    if (!directory) {
      res.status(400).type("text/plain").send("Invalid folder path");
      return;
    }
    let info;
    try {
      info = await stat(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") info = null;
      else throw error;
    }
    if (!info?.isDirectory()) {
      res.status(404).type("text/plain").send("Folder not found");
      return;
    }
    const items = await listPublicItems(root, relative);
    res.setHeader("Cache-Control", "no-store");
    res.type("html").send(renderDirectoryPage(root, relative, items));
  });

  app.get("/public", directoryHandler);
  app.get("/public/", directoryHandler);

  // File open/download: GET /public/file?path=subfolder/file.mp4[&download=1]
  app.get(
    "/public/file",
    wrapAsync(async (req, res) => {
      const root = await resolvePublicRoot();
      const relative = normalizeRelative(req.query.path);
      if (!relative) {
        res.status(400).type("text/plain").send("A file path is required");
        return;
      }
      if (relative === null) {
        res.status(400).type("text/plain").send("Invalid file path");
        return;
      }
      const target = resolveWithin(root, relative);
      if (!target) {
        res.status(400).type("text/plain").send("Invalid file path");
        return;
      }
      let info;
      try {
        info = await stat(target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") info = null;
        else throw error;
      }
      if (!info?.isFile()) {
        res.status(404).type("text/plain").send("File not found");
        return;
      }
      res.setHeader("Cache-Control", "private, max-age=0, must-revalidate");
      if (req.query.download === "1") {
        res.download(target, path.basename(target), (error) => {
          if (error && !res.headersSent) res.status(404).type("text/plain").send("File not found");
        });
      } else {
        res.sendFile(target, { dotfiles: "deny" }, (error) => {
          if (error && !res.headersSent) res.status(404).type("text/plain").send("File not found");
        });
      }
    })
  );

  // Raw stream upload: POST /public/upload?path=subfolder&filename=clip.mp4
  app.post(
    "/public/upload",
    wrapAsync(async (req, res) => {
      const root = await resolvePublicRoot();
      const relative = normalizeRelative(req.query.path);
      const rawFilename = typeof req.query.filename === "string" ? req.query.filename : "";
      if (relative === null) {
        res.status(400).json({ error: "Invalid folder path" });
        return;
      }
      const filename = sanitizeEntryName(rawFilename);
      if (!filename) {
        res.status(400).json({ error: "A valid filename is required" });
        return;
      }
      const directory = resolveWithin(root, relative);
      if (!directory) {
        res.status(400).json({ error: "Invalid folder path" });
        return;
      }
      let info;
      try {
        info = await stat(directory);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") info = null;
        else throw error;
      }
      if (!info?.isDirectory()) {
        res.status(404).json({ error: "Target folder not found" });
        return;
      }

      const destination = await uniqueDestination(directory, filename);
      const tempPath = path.join(
        directory,
        `.upload-${Date.now()}-${Math.random().toString(36).slice(2)}.part`
      );
      try {
        await pipeline(req, createWriteStream(tempPath));
        await rename(tempPath, destination);
      } catch (error) {
        await unlink(tempPath).catch(() => {});
        res.status(500).json({ error: `Upload failed: ${(error as Error).message}` });
        return;
      }
      const saved = await stat(destination);
      const savedName = path.basename(destination);
      res.json({
        success: true,
        filename: savedName,
        path: relative ? `${relative}/${savedName}` : savedName,
        size: saved.size,
      });
    })
  );

  // Create subfolder: POST /public/folder?path=parent&name=NewFolder
  app.post(
    "/public/folder",
    wrapAsync(async (req, res) => {
      const root = await resolvePublicRoot();
      const relative = normalizeRelative(req.query.path);
      const rawName = typeof req.query.name === "string" ? req.query.name : "";
      if (relative === null) {
        res.status(400).json({ error: "Invalid folder path" });
        return;
      }
      const name = sanitizeEntryName(rawName);
      if (!name) {
        res.status(400).json({ error: "A valid folder name is required" });
        return;
      }
      const parent = resolveWithin(root, relative);
      if (!parent) {
        res.status(400).json({ error: "Invalid folder path" });
        return;
      }
      let parentInfo;
      try {
        parentInfo = await stat(parent);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") parentInfo = null;
        else throw error;
      }
      if (!parentInfo?.isDirectory()) {
        res.status(404).json({ error: "Parent folder not found" });
        return;
      }
      const target = path.join(parent, name);
      try {
        await mkdir(target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") {
          res.status(409).json({ error: `"${name}" already exists` });
          return;
        }
        throw error;
      }
      res.json({ success: true, name, path: relative ? `${relative}/${name}` : name });
    })
  );

  // Delete a file or folder (folders are removed recursively): DELETE /public/item?path=subfolder/file.mp4
  app.delete(
    "/public/item",
    wrapAsync(async (req, res) => {
      const root = await resolvePublicRoot();
      const relative = normalizeRelative(req.query.path);
      if (relative === null) {
        res.status(400).json({ error: "Invalid item path" });
        return;
      }
      if (!relative) {
        res.status(400).json({ error: "An item path is required" });
        return;
      }
      const target = resolveWithin(root, relative);
      if (!target || target === path.resolve(root)) {
        res.status(400).json({ error: "Invalid item path" });
        return;
      }
      let info;
      try {
        info = await stat(target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          res.status(404).json({ error: "Item not found" });
          return;
        }
        throw error;
      }
      if (!info.isFile() && !info.isDirectory()) {
        res.status(400).json({ error: "Only files and folders can be deleted" });
        return;
      }
      await rm(target, { recursive: info.isDirectory(), force: false });
      res.json({ success: true, path: relative });
    })
  );
}
