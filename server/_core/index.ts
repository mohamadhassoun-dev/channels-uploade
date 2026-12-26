import "dotenv/config";
import express from "express";
import { createServer } from "http";
import fs from "fs";
import net from "net";
import path from "path";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerStorageProxy } from "./storageProxy";
import { registerUploadRoute } from "../uploadRoute";
import { registerPublicFolderRoute } from "../publicFolderRoute";
import { registerPublicApiRoute } from "../publicApiRoute";
import { registerPublicMcpRoute } from "../publicMcpRoute";
import { registerPublicWebDavRoute } from "../publicWebDavRoute";
import { registerPublicTerminalProxy } from "../publicTerminalProxy";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { initDatabase } from "../dbInit";
import { streamEngine } from "../streamEngine";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

const LOCK_FILE = path.join(process.cwd(), ".playout.lock");

/**
 * Refuse to run a second server against the same database. A stray dev server
 * silently took port 3001 and shared playout.db, which produced lock errors on
 * every settings write and a duplicate FFmpeg per channel.
 */
function acquireInstanceLock(): void {
  const lockPid = (): number => {
    try {
      return Number(fs.readFileSync(LOCK_FILE, "utf8").trim());
    } catch {
      return Number.NaN;
    }
  };
  const isAlive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "EPERM";
    }
  };

  try {
    fs.writeFileSync(LOCK_FILE, String(process.pid), { flag: "wx" });
  } catch {
    const other = lockPid();
    if (Number.isFinite(other) && other > 0 && isAlive(other)) {
      console.error(
        `[Startup] Another playout server is already running (pid ${other}). ` +
          "Refusing to start a second instance against playout.db."
      );
      process.exit(1);
    }
    fs.writeFileSync(LOCK_FILE, String(process.pid));
  }

  const release = () => {
    try {
      if (lockPid() === process.pid) fs.unlinkSync(LOCK_FILE);
    } catch {
      // Nothing to release
    }
  };
  process.once("exit", release);
  process.once("SIGTERM", () => {
    release();
    process.exit(0);
  });
  process.once("SIGINT", () => {
    release();
    process.exit(0);
  });
}

async function startServer() {
  acquireInstanceLock();
  // Initialize SQLite database and seed channels on first run
  await initDatabase();
  // Load channel state only after the tables exist. Import-time initialization
  // raced with initDatabase and produced "no such table: channels" on a fresh DB.
  await streamEngine.init();

  const app = express();
  const server = createServer(app);
  // Configure body parser with larger size limit for file uploads. Raw stream
  // endpoints (WebDAV, public upload, API PUT) must keep their request stream
  // untouched even when the client sends a JSON content type.
  const jsonBody = express.json({ limit: "50mb" });
  const formBody = express.urlencoded({ limit: "50mb", extended: true });
  app.use((req, res, next) => {
    const requestPath = req.path;
    const isRawStream =
      requestPath === "/public/dav" ||
      requestPath.startsWith("/public/dav/") ||
      requestPath === "/public/upload" ||
      requestPath === "/public/buffy-terminal/upload" ||
      requestPath === "/public/api/upload" ||
      (requestPath === "/public/api/file" && req.method === "PUT");
    if (isRawStream) {
      next();
      return;
    }
    jsonBody(req, res, (jsonError) => {
      if (jsonError) {
        next(jsonError);
        return;
      }
      formBody(req, res, next);
    });
  });
  registerStorageProxy(app);
  registerOAuthRoutes(app);
  // Raw-body video upload endpoint (POST /api/upload)
  registerUploadRoute(app);
  // Password-protected NAS Public folder browser (/public/) plus REST API,
  // MCP endpoint, and WebDAV folder mount under the same auth.
  registerPublicFolderRoute(app);
  registerPublicApiRoute(app);
  registerPublicMcpRoute(app);
  registerPublicWebDavRoute(app);
  registerPublicTerminalProxy(app, server);
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });
}

// Last line of defence: this server runs the broadcast, so one bad request must
// not end the process and drop every stream.
process.on("unhandledRejection", (reason) => {
  console.error("[Process] Unhandled promise rejection:", reason);
});

startServer().catch(console.error);
