/**
 * Authenticated reverse proxy for the local ttyd-powered Buffy terminal.
 *
 * URL: /public/buffy-terminal/ (same HTTP Basic auth as /public/)
 *
 * ttyd listens only on 127.0.0.1 and is spawned as a user service
 * (`ttyd-buffy.service`). The public Express server handles authentication and
 * proxies both the terminal page/assets and its WebSocket through the existing
 * Cloudflare tunnel, so no separate public port is needed.
 */

import crypto from "crypto";
import { mkdir, writeFile } from "fs/promises";
import http from "http";
import type { IncomingMessage, Server } from "http";
import net from "net";
import * as path from "path";
import type { Duplex } from "stream";
import type { Express, Request, Response } from "express";
import { BUFFY_TERMINAL_ATTACH_SCRIPT } from "./buffyTerminalAttachScript";
import { isPublicAuthAuthorized } from "./publicFolderStore";

const TTYD_HOST = "127.0.0.1";
const TTYD_PORT = Number(process.env.PLAYOUT_BUFFY_TTYD_PORT || 7681);
const BASE_PATH = "/public/buffy-terminal";
const ATTACHMENTS_RELATIVE_DIR = "references/chat-uploads";
const ATTACHMENTS_DIR = path.join(process.cwd(), "references", "chat-uploads");
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function requestPathname(rawUrl: string | undefined): string {
  try {
    return new URL(rawUrl || "/", "http://localhost").pathname;
  } catch {
    return "";
  }
}

function rejectSocket(socket: Duplex, statusLine: string, headers = ""): void {
  if (socket.writable) socket.write(`HTTP/1.1 ${statusLine}\r\n${headers}Connection: close\r\n\r\n`);
  socket.destroy();
}

function unauthorized(res: Response): void {
  res.setHeader("WWW-Authenticate", 'Basic realm="Playout Public NAS", charset="UTF-8"');
  res.status(401).type("text/plain").send("Authentication required");
}

function extensionForMime(rawMime: string): string {
  const mime = (rawMime || "").toLowerCase().split(";")[0]!.trim();
  if (mime === "image/png") return ".png";
  if (mime === "image/jpeg") return ".jpg";
  if (mime === "image/gif") return ".gif";
  if (mime === "image/webp") return ".webp";
  if (mime === "image/svg+xml") return ".svg";
  if (mime === "image/bmp") return ".bmp";
  if (mime === "application/pdf") return ".pdf";
  if (mime === "text/plain") return ".txt";
  if (mime === "application/json") return ".json";
  if (mime === "video/mp4") return ".mp4";
  return ".bin";
}

function sanitizeAttachmentName(rawName: string | undefined, mime: string): string {
  let name = rawName || "";
  try {
    name = decodeURIComponent(name);
  } catch {
    // Keep the raw value when it is not URL-encoded.
  }
  name = path.basename(name.replace(/\\/g, "/"));
  name = name.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!name) name = "pasted-file" + extensionForMime(mime);
  if (!path.extname(name)) name += extensionForMime(mime);
  name = name
    .replace(/[^A-Za-z0-9._()\- ]+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 100);
  if (!name) name = "pasted-file" + extensionForMime(mime);
  return name;
}

function injectAttachScript(html: string): string {
  const tag = `<script src="${BASE_PATH}/attach.js"></script>`;
  if (html.includes(tag)) return html;
  const marker = '<script type="text/javascript">';
  if (html.includes(marker)) return html.replace(marker, tag + marker);
  if (html.includes("</head>")) return html.replace("</head>", tag + "</head>");
  return tag + html;
}

function proxyHttpRequest(req: Request, res: Response): void {
  const pathname = requestPathname(req.originalUrl);
  const injectAttach =
    req.method === "GET" && (pathname === BASE_PATH + "/" || pathname === BASE_PATH + "/index.html");
  const upstream = http.request(
    {
      host: TTYD_HOST,
      port: TTYD_PORT,
      method: req.method,
      path: req.originalUrl || BASE_PATH + "/",
      headers: {
        ...req.headers,
        host: `${TTYD_HOST}:${TTYD_PORT}`,
        // Keep upstream HTML uncompressed so the attach helper can be injected.
        "accept-encoding": "identity",
      },
    },
    (upstreamRes) => {
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(upstreamRes.headers)) {
        if (value === undefined || HOP_BY_HOP_HEADERS.has(name.toLowerCase())) continue;
        headers[name] = Array.isArray(value) ? value.join(", ") : value;
      }
      const contentType = String(upstreamRes.headers["content-type"] || "");
      if (injectAttach && upstreamRes.statusCode === 200 && contentType.includes("text/html")) {
        const chunks: Buffer[] = [];
        upstreamRes.on("data", (chunk: Buffer) => chunks.push(chunk));
        upstreamRes.on("end", () => {
          if (res.writableEnded || res.destroyed) return;
          const body = Buffer.from(injectAttachScript(Buffer.concat(chunks).toString("utf8")), "utf8");
          delete headers["content-length"];
          delete headers["etag"];
          headers["content-length"] = String(body.length);
          headers["cache-control"] = "no-store";
          res.writeHead(upstreamRes.statusCode || 502, headers);
          res.end(body);
        });
        upstreamRes.on("error", () => {
          if (res.headersSent) res.destroy();
          else res.status(502).type("text/plain").send("Buffy terminal proxy error");
        });
        return;
      }
      res.writeHead(upstreamRes.statusCode || 502, headers);
      upstreamRes.pipe(res);
    }
  );

  upstream.on("error", (error) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const code = (error as NodeJS.ErrnoException).code;
    const message =
      code === "ECONNREFUSED"
        ? "Buffy terminal service is not running (ttyd-buffy). Start it with: systemctl --user start ttyd-buffy"
        : `Buffy terminal proxy error: ${error.message}`;
    res.status(code === "ECONNREFUSED" ? 503 : 502).type("text/plain").send(message);
  });

  req.on("aborted", () => upstream.destroy());
  req.pipe(upstream);
}

function proxyUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
  const pathname = requestPathname(req.url);
  if (pathname !== BASE_PATH && !pathname.startsWith(BASE_PATH + "/")) {
    rejectSocket(socket, "404 Not Found");
    return;
  }

  if (!isPublicAuthAuthorized(req)) {
    rejectSocket(socket, "401 Unauthorized", 'WWW-Authenticate: Basic realm="Playout Public NAS", charset="UTF-8"\r\n');
    return;
  }

  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin && host) {
    try {
      if (new URL(origin).host !== host) {
        rejectSocket(socket, "403 Forbidden");
        return;
      }
    } catch {
      rejectSocket(socket, "403 Forbidden");
      return;
    }
  }

  const upstream = net.connect(TTYD_PORT, TTYD_HOST, () => {
    const headerLines: string[] = [];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i] ?? "";
      const value = req.rawHeaders[i + 1] ?? "";
      if (name.toLowerCase() === "host") {
        headerLines.push(`Host: ${TTYD_HOST}:${TTYD_PORT}`);
      } else {
        headerLines.push(`${name}: ${value}`);
      }
    }
    upstream.write(`${req.method || "GET"} ${req.url || "/"} HTTP/1.1\r\n${headerLines.join("\r\n")}\r\n\r\n`);
    if (head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });

  upstream.on("error", () => {
    if (socket.writable) {
      socket.write("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
    }
    socket.destroy();
  });
  socket.on("error", () => upstream.destroy());
  socket.on("close", () => upstream.destroy());
}

export function registerPublicTerminalProxy(app: Express, server: Server): void {
  // Browser helper that turns pasted/dropped/attached files into prompt paths.
  app.get(`${BASE_PATH}/attach.js`, (req, res) => {
    if (!isPublicAuthAuthorized(req)) {
      unauthorized(res);
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.type("application/javascript").send(BUFFY_TERMINAL_ATTACH_SCRIPT);
  });

  // Raw upload for terminal attachments: POST /public/buffy-terminal/upload?filename=image.png
  app.post(`${BASE_PATH}/upload`, (req, res) => {
    if (!isPublicAuthAuthorized(req)) {
      unauthorized(res);
      return;
    }
    const rawFilename = typeof req.query.filename === "string" ? req.query.filename : undefined;
    const headerFilename = typeof req.headers["x-filename"] === "string" ? req.headers["x-filename"] : undefined;
    const mime = typeof req.headers["content-type"] === "string" ? req.headers["content-type"] : "application/octet-stream";
    const safeName = sanitizeAttachmentName(rawFilename || headerFilename, mime);
    const chunks: Buffer[] = [];
    let total = 0;
    let tooLarge = false;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_ATTACHMENT_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    req.on("error", () => {
      if (!res.headersSent) res.status(400).json({ error: "Upload interrupted" });
    });
    req.on("end", () => {
      if (res.headersSent) return;
      if (tooLarge) {
        res.status(413).json({ error: "Attachment is larger than 25 MB" });
        return;
      }
      if (total === 0) {
        res.status(400).json({ error: "The uploaded file is empty" });
        return;
      }
      void (async () => {
        try {
          await mkdir(ATTACHMENTS_DIR, { recursive: true });
          const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
          const suffix = crypto.randomBytes(4).toString("hex");
          const filename = `attach-${stamp}-${suffix}-${safeName}`;
          const destination = path.join(ATTACHMENTS_DIR, filename);
          await writeFile(destination, Buffer.concat(chunks), { flag: "wx" });
          res.json({
            success: true,
            path: `${ATTACHMENTS_RELATIVE_DIR}/${filename}`,
            name: safeName,
            size: total,
            mime,
          });
        } catch (error) {
          if (!res.headersSent) {
            res.status(500).json({ error: `Upload failed: ${(error as Error).message}` });
          }
        }
      })();
    });
  });

  app.use(BASE_PATH, (req, res, next) => {
    if (!isPublicAuthAuthorized(req)) {
      unauthorized(res);
      return;
    }
    if (req.originalUrl === BASE_PATH) {
      res.redirect(302, BASE_PATH + "/");
      return;
    }
    proxyHttpRequest(req, res);
  });

  server.on("upgrade", (req, socket, head) => {
    const pathname = requestPathname(req.url);
    if (pathname !== BASE_PATH && !pathname.startsWith(BASE_PATH + "/")) {
      socket.destroy();
      return;
    }
    proxyUpgrade(req, socket, head);
  });
}
