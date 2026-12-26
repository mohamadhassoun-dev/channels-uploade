// server/_core/index.ts
import "dotenv/config";
import express2 from "express";
import { createServer } from "http";
import fs10 from "fs";
import net3 from "net";
import path15 from "path";
import { createExpressMiddleware } from "@trpc/server/adapters/express";

// shared/const.ts
var COOKIE_NAME = "app_session_id";
var ONE_YEAR_MS = 1e3 * 60 * 60 * 24 * 365;
var AXIOS_TIMEOUT_MS = 3e4;
var UNAUTHED_ERR_MSG = "Please login (10001)";
var NOT_ADMIN_ERR_MSG = "You do not have required permission (10002)";

// server/db.ts
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { createClient } from "@libsql/client";

// drizzle/schema.ts
import {
  integer,
  sqliteTable,
  text,
  real
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
var users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  openId: text("openId").notNull().unique(),
  name: text("name"),
  email: text("email"),
  loginMethod: text("loginMethod"),
  role: text("role", { enum: ["user", "admin"] }).default("user").notNull(),
  createdAt: text("createdAt").default(sql`(datetime('now'))`).notNull(),
  updatedAt: text("updatedAt").default(sql`(datetime('now'))`).notNull(),
  lastSignedIn: text("lastSignedIn").default(sql`(datetime('now'))`).notNull()
});
var channels = sqliteTable("channels", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channelNumber: integer("channelNumber").notNull().unique(),
  // 1-2 (DEXIN SPTS inputs)
  name: text("name").notNull(),
  folderPath: text("folderPath"),
  /** Optional live HLS/stream URL; when set, playback ignores local episodes. */
  streamUrl: text("streamUrl"),
  loopEnabled: integer("loopEnabled", { mode: "boolean" }).default(true).notNull(),
  status: text("status", { enum: ["idle", "active", "error", "starting", "stopping"] }).default("idle").notNull(),
  currentEpisodeIndex: integer("currentEpisodeIndex").default(0).notNull(),
  currentEpisodeName: text("currentEpisodeName"),
  elapsedSeconds: integer("elapsedSeconds").default(0).notNull(),
  totalSeconds: integer("totalSeconds").default(0).notNull(),
  createdAt: text("createdAt").default(sql`(datetime('now'))`).notNull(),
  updatedAt: text("updatedAt").default(sql`(datetime('now'))`).notNull()
});
var episodes = sqliteTable("episodes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channelId: integer("channelId").notNull(),
  filename: text("filename").notNull(),
  filePath: text("filePath").notNull(),
  sortOrder: integer("sortOrder").default(0).notNull(),
  durationSeconds: integer("durationSeconds").default(0).notNull(),
  createdAt: text("createdAt").default(sql`(datetime('now'))`).notNull()
});
var streamConfigs = sqliteTable("stream_configs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channelId: integer("channelId").notNull().unique(),
  outputIp: text("outputIp").notNull().default("192.168.0.101"),
  outputPort: integer("outputPort").notNull().default(1234),
  bitrateMbps: real("bitrateMbps").notNull().default(5),
  resolution: text("resolution", { enum: ["1080p", "720p", "SD"] }).notNull().default("1080p"),
  codec: text("codec").notNull().default("h264"),
  protocol: text("protocol", { enum: ["rtp", "udp"] }).notNull().default("udp"),
  secondaryIp: text("secondaryIp"),
  secondaryPort: integer("secondaryPort"),
  createdAt: text("createdAt").default(sql`(datetime('now'))`).notNull(),
  updatedAt: text("updatedAt").default(sql`(datetime('now'))`).notNull()
});
var qamConfig = sqliteTable("qam_config", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  frequencyMhz: real("frequencyMhz").notNull().default(114),
  symbolRateKs: integer("symbolRateKs").notNull().default(6875),
  modulation: text("modulation", { enum: ["QAM64", "QAM128", "QAM256"] }).notNull().default("QAM256"),
  deviceIp: text("deviceIp").default("192.168.1.1"),
  devicePort: integer("devicePort").default(80),
  // Modulator management login, only used to read input lock state
  deviceUser: text("deviceUser"),
  devicePassword: text("devicePassword"),
  notes: text("notes"),
  sourceIp: text("sourceIp").default(""),
  selectedNicName: text("selectedNicName").default(""),
  // Modulator capacity: input (mux) slots and QAM carrier slots
  inputSlots: integer("inputSlots").notNull().default(32),
  outputSlots: integer("outputSlots").notNull().default(32),
  updatedAt: text("updatedAt").default(sql`(datetime('now'))`).notNull()
});
var qamChannelMap = sqliteTable("qam_channel_map", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channelId: integer("channelId").notNull().unique(),
  qamSlot: integer("qamSlot").notNull(),
  frequency: real("frequency").notNull().default(114),
  updatedAt: text("updatedAt").default(sql`(datetime('now'))`).notNull()
});
var streamLogs = sqliteTable("stream_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channelId: integer("channelId").notNull(),
  level: text("level", { enum: ["info", "warn", "error", "debug"] }).notNull().default("info"),
  message: text("message").notNull(),
  createdAt: text("createdAt").default(sql`(datetime('now'))`).notNull()
});
var conversionJobs = sqliteTable("conversion_jobs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channelId: integer("channelId").notNull().unique(),
  running: integer("running", { mode: "boolean" }).default(false).notNull(),
  total: integer("total").default(0).notNull(),
  done: integer("done").default(0).notNull(),
  converted: integer("converted").default(0).notNull(),
  already: integer("already").default(0).notNull(),
  failed: integer("failed").default(0).notNull(),
  currentEpisodeId: integer("currentEpisodeId"),
  currentFilename: text("currentFilename"),
  currentPercent: integer("currentPercent").default(0).notNull(),
  /** JSON array of per-episode states: [{ episodeId, state }] */
  items: text("items").default("[]").notNull(),
  interrupted: integer("interrupted", { mode: "boolean" }).default(false).notNull(),
  startedAt: text("startedAt"),
  finishedAt: text("finishedAt"),
  updatedAt: text("updatedAt").default(sql`(datetime('now'))`).notNull()
});
var usageHourly = sqliteTable("usage_hourly", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channelId: integer("channelId").notNull(),
  hour: text("hour").notNull(),
  bytes: integer("bytes").default(0).notNull()
});
var appMeta = sqliteTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updatedAt").default(sql`(datetime('now'))`).notNull()
});

// server/_core/env.ts
var ENV = {
  appId: process.env.VITE_APP_ID ?? "",
  cookieSecret: process.env.JWT_SECRET ?? "",
  databaseUrl: process.env.DATABASE_URL ?? "",
  oAuthServerUrl: process.env.OAUTH_SERVER_URL ?? "",
  ownerOpenId: process.env.OWNER_OPEN_ID ?? "",
  isProduction: process.env.NODE_ENV === "production",
  forgeApiUrl: process.env.BUILT_IN_FORGE_API_URL ?? "",
  forgeApiKey: process.env.BUILT_IN_FORGE_API_KEY ?? ""
};

// server/db.ts
import path from "path";
var DB_PATH = `file:${path.join(process.cwd(), "playout.db")}`;
var _db = null;
function getDb() {
  if (!_db) {
    try {
      const client = createClient({ url: DB_PATH });
      void client.execute("PRAGMA journal_mode=WAL").catch(() => {
      });
      void client.execute("PRAGMA busy_timeout=5000").catch(() => {
      });
      _db = drizzle(client);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}
async function upsertUser(user) {
  if (!user.openId) {
    throw new Error("User openId is required for upsert");
  }
  const db = getDb();
  if (!db) {
    console.warn("[Database] Cannot upsert user: database not available");
    return;
  }
  try {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const values = {
      openId: user.openId,
      name: user.name ?? null,
      email: user.email ?? null,
      loginMethod: user.loginMethod ?? null,
      role: user.role ?? (user.openId === ENV.ownerOpenId ? "admin" : "user"),
      lastSignedIn: user.lastSignedIn ?? now,
      createdAt: now,
      updatedAt: now
    };
    const existing = await db.select().from(users).where(eq(users.openId, user.openId)).limit(1);
    if (existing.length > 0) {
      await db.update(users).set({
        name: values.name,
        email: values.email,
        loginMethod: values.loginMethod,
        lastSignedIn: now,
        updatedAt: now
      }).where(eq(users.openId, user.openId));
    } else {
      await db.insert(users).values(values);
    }
  } catch (error) {
    console.error("[Database] Failed to upsert user:", error);
    throw error;
  }
}
async function getUserByOpenId(openId) {
  const db = getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return void 0;
  }
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result.length > 0 ? result[0] : void 0;
}

// server/_core/cookies.ts
function isSecureRequest(req) {
  if (req.protocol === "https") return true;
  const forwardedProto = req.headers["x-forwarded-proto"];
  if (!forwardedProto) return false;
  const protoList = Array.isArray(forwardedProto) ? forwardedProto : forwardedProto.split(",");
  return protoList.some((proto) => proto.trim().toLowerCase() === "https");
}
function getSessionCookieOptions(req) {
  return {
    httpOnly: true,
    path: "/",
    sameSite: "none",
    secure: isSecureRequest(req)
  };
}

// shared/_core/errors.ts
var HttpError = class extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
    this.name = "HttpError";
  }
};
var ForbiddenError = (msg) => new HttpError(403, msg);

// server/_core/sdk.ts
import axios from "axios";
import { parse as parseCookieHeader } from "cookie";
import { SignJWT, jwtVerify } from "jose";
var isNonEmptyString = (value) => typeof value === "string" && value.length > 0;
var EXCHANGE_TOKEN_PATH = `/webdev.v1.WebDevAuthPublicService/ExchangeToken`;
var GET_USER_INFO_PATH = `/webdev.v1.WebDevAuthPublicService/GetUserInfo`;
var GET_USER_INFO_WITH_JWT_PATH = `/webdev.v1.WebDevAuthPublicService/GetUserInfoWithJwt`;
var OAuthService = class {
  constructor(client) {
    this.client = client;
    console.log("[OAuth] Initialized with baseURL:", ENV.oAuthServerUrl);
    if (!ENV.oAuthServerUrl) {
      console.error(
        "[OAuth] ERROR: OAUTH_SERVER_URL is not configured! Set OAUTH_SERVER_URL environment variable."
      );
    }
  }
  decodeState(state) {
    const redirectUri = atob(state);
    return redirectUri;
  }
  async getTokenByCode(code, state) {
    const payload = {
      clientId: ENV.appId,
      grantType: "authorization_code",
      code,
      redirectUri: this.decodeState(state)
    };
    const { data } = await this.client.post(
      EXCHANGE_TOKEN_PATH,
      payload
    );
    return data;
  }
  async getUserInfoByToken(token) {
    const { data } = await this.client.post(
      GET_USER_INFO_PATH,
      {
        accessToken: token.accessToken
      }
    );
    return data;
  }
};
var createOAuthHttpClient = () => axios.create({
  baseURL: ENV.oAuthServerUrl,
  timeout: AXIOS_TIMEOUT_MS
});
var SDKServer = class {
  client;
  oauthService;
  constructor(client = createOAuthHttpClient()) {
    this.client = client;
    this.oauthService = new OAuthService(this.client);
  }
  deriveLoginMethod(platforms, fallback) {
    if (fallback && fallback.length > 0) return fallback;
    if (!Array.isArray(platforms) || platforms.length === 0) return null;
    const set = new Set(
      platforms.filter((p) => typeof p === "string")
    );
    if (set.has("REGISTERED_PLATFORM_EMAIL")) return "email";
    if (set.has("REGISTERED_PLATFORM_GOOGLE")) return "google";
    if (set.has("REGISTERED_PLATFORM_APPLE")) return "apple";
    if (set.has("REGISTERED_PLATFORM_MICROSOFT") || set.has("REGISTERED_PLATFORM_AZURE"))
      return "microsoft";
    if (set.has("REGISTERED_PLATFORM_GITHUB")) return "github";
    const first = Array.from(set)[0];
    return first ? first.toLowerCase() : null;
  }
  /**
   * Exchange OAuth authorization code for access token
   * @example
   * const tokenResponse = await sdk.exchangeCodeForToken(code, state);
   */
  async exchangeCodeForToken(code, state) {
    return this.oauthService.getTokenByCode(code, state);
  }
  /**
   * Get user information using access token
   * @example
   * const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);
   */
  async getUserInfo(accessToken) {
    const data = await this.oauthService.getUserInfoByToken({
      accessToken
    });
    const loginMethod = this.deriveLoginMethod(
      data?.platforms,
      data?.platform ?? data.platform ?? null
    );
    return {
      ...data,
      platform: loginMethod,
      loginMethod
    };
  }
  parseCookies(cookieHeader) {
    if (!cookieHeader) {
      return /* @__PURE__ */ new Map();
    }
    const parsed = parseCookieHeader(cookieHeader);
    return new Map(Object.entries(parsed));
  }
  getSessionSecret() {
    const secret = ENV.cookieSecret;
    return new TextEncoder().encode(secret);
  }
  /**
   * Create a session token for a Manus user openId
   * @example
   * const sessionToken = await sdk.createSessionToken(userInfo.openId);
   */
  async createSessionToken(openId, options = {}) {
    return this.signSession(
      {
        openId,
        appId: ENV.appId,
        name: options.name || ""
      },
      options
    );
  }
  async signSession(payload, options = {}) {
    const issuedAt = Date.now();
    const expiresInMs = options.expiresInMs ?? ONE_YEAR_MS;
    const expirationSeconds = Math.floor((issuedAt + expiresInMs) / 1e3);
    const secretKey = this.getSessionSecret();
    return new SignJWT({
      openId: payload.openId,
      appId: payload.appId,
      name: payload.name
    }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setExpirationTime(expirationSeconds).sign(secretKey);
  }
  async verifySession(cookieValue) {
    if (!cookieValue) {
      console.warn("[Auth] Missing session cookie");
      return null;
    }
    try {
      const secretKey = this.getSessionSecret();
      const { payload } = await jwtVerify(cookieValue, secretKey, {
        algorithms: ["HS256"]
      });
      const { openId, appId, name } = payload;
      if (!isNonEmptyString(openId) || !isNonEmptyString(appId) || !isNonEmptyString(name)) {
        console.warn("[Auth] Session payload missing required fields");
        return null;
      }
      return {
        openId,
        appId,
        name
      };
    } catch (error) {
      console.warn("[Auth] Session verification failed", String(error));
      return null;
    }
  }
  async getUserInfoWithJwt(jwtToken) {
    const payload = {
      jwtToken,
      projectId: ENV.appId
    };
    const { data } = await this.client.post(
      GET_USER_INFO_WITH_JWT_PATH,
      payload
    );
    const loginMethod = this.deriveLoginMethod(
      data?.platforms,
      data?.platform ?? data.platform ?? null
    );
    return {
      ...data,
      platform: loginMethod,
      loginMethod
    };
  }
  async authenticateRequest(req) {
    const cookies = this.parseCookies(req.headers.cookie);
    const sessionCookie = cookies.get(COOKIE_NAME);
    const session = await this.verifySession(sessionCookie);
    if (!session) {
      throw ForbiddenError("Invalid session cookie");
    }
    if (session.openId.startsWith(CRON_OPEN_ID_PREFIX)) {
      const userInfo = await this.getUserInfoWithJwt(sessionCookie ?? "");
      const taskUid = userInfo.taskUid ?? null;
      if (!taskUid) {
        throw ForbiddenError("Cron session missing task_uid");
      }
      return buildCronUser(userInfo);
    }
    const sessionUserId = session.openId;
    const signedInAt = (/* @__PURE__ */ new Date()).toISOString();
    let user = await getUserByOpenId(sessionUserId);
    if (!user) {
      try {
        const userInfo = await this.getUserInfoWithJwt(sessionCookie ?? "");
        await upsertUser({
          openId: userInfo.openId,
          name: userInfo.name || null,
          email: userInfo.email ?? null,
          loginMethod: userInfo.loginMethod ?? userInfo.platform ?? null,
          lastSignedIn: signedInAt
        });
        user = await getUserByOpenId(userInfo.openId);
      } catch (error) {
        console.error("[Auth] Failed to sync user from OAuth:", error);
        throw ForbiddenError("Failed to sync user info");
      }
    }
    if (!user) {
      throw ForbiddenError("User not found");
    }
    await upsertUser({
      openId: user.openId,
      lastSignedIn: signedInAt
    });
    return user;
  }
};
var CRON_OPEN_ID_PREFIX = "cron_";
function buildCronUser(userInfo) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  return {
    id: -1,
    openId: userInfo.openId,
    name: userInfo.name || "Manus Scheduled Task",
    email: null,
    loginMethod: null,
    role: "user",
    createdAt: now,
    updatedAt: now,
    lastSignedIn: now,
    taskUid: userInfo.taskUid ?? void 0,
    isCron: true
  };
}
var sdk = new SDKServer();

// server/_core/oauth.ts
function getQueryParam(req, key) {
  const value = req.query[key];
  return typeof value === "string" ? value : void 0;
}
function registerOAuthRoutes(app) {
  app.get("/api/oauth/callback", async (req, res) => {
    const code = getQueryParam(req, "code");
    const state = getQueryParam(req, "state");
    if (!code || !state) {
      res.status(400).json({ error: "code and state are required" });
      return;
    }
    try {
      const tokenResponse = await sdk.exchangeCodeForToken(code, state);
      const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);
      if (!userInfo.openId) {
        res.status(400).json({ error: "openId missing from user info" });
        return;
      }
      await upsertUser({
        openId: userInfo.openId,
        name: userInfo.name || null,
        email: userInfo.email ?? null,
        loginMethod: userInfo.loginMethod ?? userInfo.platform ?? null,
        lastSignedIn: (/* @__PURE__ */ new Date()).toISOString()
      });
      const sessionToken = await sdk.createSessionToken(userInfo.openId, {
        name: userInfo.name || "",
        expiresInMs: ONE_YEAR_MS
      });
      const cookieOptions = getSessionCookieOptions(req);
      res.cookie(COOKIE_NAME, sessionToken, { ...cookieOptions, maxAge: ONE_YEAR_MS });
      res.redirect(302, "/");
    } catch (error) {
      console.error("[OAuth] Callback failed", error);
      res.status(500).json({ error: "OAuth callback failed" });
    }
  });
}

// server/_core/storageProxy.ts
function registerStorageProxy(app) {
  app.get("/manus-storage/*", async (req, res) => {
    const key = req.params[0];
    if (!key) {
      res.status(400).send("Missing storage key");
      return;
    }
    if (!ENV.forgeApiUrl || !ENV.forgeApiKey) {
      res.status(500).send("Storage proxy not configured");
      return;
    }
    try {
      const forgeUrl = new URL(
        "v1/storage/presign/get",
        ENV.forgeApiUrl.replace(/\/+$/, "") + "/"
      );
      forgeUrl.searchParams.set("path", key);
      const forgeResp = await fetch(forgeUrl, {
        headers: { Authorization: `Bearer ${ENV.forgeApiKey}` }
      });
      if (!forgeResp.ok) {
        const body = await forgeResp.text().catch(() => "");
        console.error(`[StorageProxy] forge error: ${forgeResp.status} ${body}`);
        res.status(502).send("Storage backend error");
        return;
      }
      const { url } = await forgeResp.json();
      if (!url) {
        res.status(502).send("Empty signed URL from backend");
        return;
      }
      res.set("Cache-Control", "no-store");
      res.redirect(307, url);
    } catch (err) {
      console.error("[StorageProxy] failed:", err);
      res.status(502).send("Storage proxy error");
    }
  });
}

// server/uploadRoute.ts
import { createWriteStream } from "fs";
import { access as access2, mkdir as mkdir3, rename as rename2, unlink } from "fs/promises";
import * as path6 from "path";
import { pipeline } from "stream/promises";
import { desc, eq as eq5 } from "drizzle-orm";

// server/mediaTypes.ts
import { extname } from "path";
var VIDEO_EXTENSIONS = [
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
  ".m2v"
];
function isVideoFile(filename) {
  return VIDEO_EXTENSIONS.includes(extname(filename).toLowerCase());
}
var VIDEO_ACCEPT = ["video/*", ...VIDEO_EXTENSIONS].join(",");

// server/mediaIngest.ts
import { spawn } from "child_process";
import * as fs from "fs";
import { mkdir, rename, rm } from "fs/promises";
import * as path3 from "path";
import { asc, eq as eq2 } from "drizzle-orm";

// server/ffmpeg.ts
import { existsSync } from "fs";
import { createRequire } from "module";
import * as path2 from "path";
var requireModule = createRequire(import.meta.url);
function isFile(candidate) {
  if (!candidate) return false;
  try {
    return existsSync(candidate);
  } catch {
    return false;
  }
}
function bundledBinary(name) {
  try {
    const mod = requireModule(`${name}-static`);
    const candidate = typeof mod === "string" ? mod : mod?.path;
    return isFile(candidate) ? candidate : null;
  } catch {
    return null;
  }
}
function wellKnownLocations(name) {
  const exe = process.platform === "win32" ? `${name}.exe` : name;
  const locations = [];
  if (process.platform === "win32") {
    for (const root of [
      process.env.ProgramFiles,
      process.env["ProgramFiles(x86)"],
      process.env.LOCALAPPDATA
    ]) {
      if (root) locations.push(path2.join(root, "ffmpeg", "bin", exe));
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
  locations.push(path2.join(process.cwd(), "ffmpeg", exe));
  return locations;
}
function searchPath(name) {
  const dirs = (process.env.PATH ?? "").split(path2.delimiter).filter(Boolean);
  const extensions = process.platform === "win32" ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").filter(Boolean) : [""];
  for (const dir of dirs) {
    const cleanDir = dir.replace(/^"(.*)"$/, "$1");
    for (const ext of extensions) {
      const candidate = path2.join(cleanDir, `${name}${ext}`);
      if (isFile(candidate)) return candidate;
    }
  }
  return null;
}
var cache = /* @__PURE__ */ new Map();
function resolveFfmpegBinary(name = "ffmpeg") {
  if (cache.has(name)) return cache.get(name) ?? null;
  const envOverride = process.env[`${name.toUpperCase()}_PATH`]?.trim();
  const resolved = (isFile(envOverride) ? envOverride : null) ?? bundledBinary(name) ?? wellKnownLocations(name).find(isFile) ?? searchPath(name);
  cache.set(name, resolved ?? null);
  return resolved ?? null;
}
function ffmpegMissingMessage(name = "ffmpeg") {
  return `${name} binary not found. Install FFmpeg (Ubuntu: sudo apt install -y ffmpeg, Windows: winget install Gyan.FFmpeg) or set the ${name.toUpperCase()}_PATH environment variable to the full path of ${name}. See UBUNTU_SETUP.md / WINDOWS_SETUP.md.`;
}

// server/mediaProbe.ts
import { execFile } from "child_process";
import { promisify } from "util";
var execFileAsync = promisify(execFile);
var EMPTY_MEDIA_INFO = {
  hasVideo: false,
  videoCodec: null,
  audioCodec: null,
  videoTimeBase: null,
  audioTimeBase: null,
  width: 0,
  height: 0,
  durationSeconds: 0
};
async function probeMedia(filePath) {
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
        filePath
      ],
      { maxBuffer: 16 * 1024 * 1024 }
    );
    const data = JSON.parse(stdout);
    const streams = data.streams ?? [];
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
      durationSeconds: Number.isFinite(duration) ? duration : 0
    };
  } catch {
    return EMPTY_MEDIA_INFO;
  }
}
async function probeDurationSeconds(filePath) {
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
        filePath
      ],
      { timeout: 15e3, windowsHide: true }
    );
    const seconds = Number.parseFloat(String(stdout).trim());
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0;
  } catch {
    return 0;
  }
}

// server/mediaIngest.ts
var CONCAT_SAFE_VIDEO = /* @__PURE__ */ new Set(["h264"]);
var CONCAT_SAFE_AUDIO = /* @__PURE__ */ new Set(["aac", "mp3"]);
var DEFAULT_VIDEO_TIME_BASE = "1/90000";
var DEFAULT_AUDIO_TIME_BASE = "1/48000";
function timeBaseDenominator(timeBase, fallback) {
  if (!timeBase) return fallback;
  const match = /^(\d+)\/(\d+)$/.exec(timeBase);
  if (!match) return fallback;
  const numerator = Number(match[1]);
  const denominator = Number(match[2]);
  return numerator === 1 && denominator > 0 ? denominator : fallback;
}
function isConcatSafe(info, reference) {
  if (!info.hasVideo || !info.videoCodec) return false;
  if (!CONCAT_SAFE_VIDEO.has(info.videoCodec)) return false;
  if (info.audioCodec && !CONCAT_SAFE_AUDIO.has(info.audioCodec)) return false;
  if (!reference) return true;
  if (info.width !== reference.width || info.height !== reference.height) return false;
  if (reference.videoTimeBase && info.videoTimeBase !== reference.videoTimeBase) return false;
  if (reference.audioTimeBase && info.audioCodec && info.audioTimeBase !== reference.audioTimeBase) {
    return false;
  }
  return true;
}
function sanitizeFilename(name) {
  const base = path3.basename(name).replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "_").trim().replace(/^\.+/, "");
  return base || `video-${Date.now()}.mp4`;
}
function uniqueFilePath(dir, filename) {
  const ext = path3.extname(filename);
  const stem = path3.basename(filename, ext);
  let candidate = path3.join(dir, filename);
  for (let i = 1; fs.existsSync(candidate); i++) {
    candidate = path3.join(dir, `${stem}-${i}${ext}`);
  }
  return candidate;
}
function runFfmpeg(args, onProgress) {
  const ffmpegPath = resolveFfmpegBinary("ffmpeg");
  if (!ffmpegPath) return Promise.reject(new Error(ffmpegMissingMessage("ffmpeg")));
  return new Promise((resolve4, reject) => {
    const trackProgress = Boolean(onProgress);
    const proc = spawn(
      ffmpegPath,
      // -progress must come before the input/output pair to be parsed as a global option
      trackProgress ? ["-progress", "pipe:1", "-nostats", ...args] : args,
      { stdio: ["ignore", trackProgress ? "pipe" : "ignore", "pipe"] }
    );
    let stderr = "";
    proc.stderr?.on("data", (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-4e3);
    });
    let progressBuffer = "";
    proc.stdout?.on("data", (chunk) => {
      progressBuffer += chunk.toString();
      const lines = progressBuffer.split("\n");
      progressBuffer = lines.pop() ?? "";
      for (const line of lines) {
        const [key, value] = line.split("=");
        if (key !== "out_time_us" && key !== "out_time_ms") continue;
        const seconds = Number(value) / 1e6;
        if (Number.isFinite(seconds) && seconds >= 0) onProgress?.(seconds);
      }
    });
    proc.on("error", (error) => reject(new Error(`FFmpeg failed to start: ${error.message}`)));
    proc.on("close", (code) => {
      if (code === 0) {
        resolve4();
        return;
      }
      const detail = stderr.trim().split("\n").filter(Boolean).slice(-2).join(" | ");
      reject(new Error(`FFmpeg conversion failed (exit ${code})${detail ? `: ${detail}` : ""}`));
    });
  });
}
async function transcodeForPlayout(sourcePath, outputPath, info, reference, onProgress) {
  await mkdir(path3.dirname(outputPath), { recursive: true });
  const raster = reference ?? (info.width && info.height ? { width: info.width, height: info.height } : null);
  const copyVideo = info.videoCodec === "h264" && (!reference || info.width === reference.width && info.height === reference.height);
  const targetVideoTimescale = timeBaseDenominator(
    reference?.videoTimeBase,
    timeBaseDenominator(DEFAULT_VIDEO_TIME_BASE, 9e4)
  );
  const targetAudioRate = timeBaseDenominator(
    reference?.audioTimeBase,
    timeBaseDenominator(DEFAULT_AUDIO_TIME_BASE, 48e3)
  );
  const args = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    sourcePath,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    "-sn",
    "-dn"
  ];
  if (copyVideo) {
    args.push("-c:v", "copy");
  } else {
    args.push(
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "21",
      "-pix_fmt",
      "yuv420p",
      "-profile:v",
      "baseline",
      "-level:v",
      "4.0",
      "-r",
      "25",
      "-g",
      "50"
    );
    if (raster) args.push("-s", `${raster.width}x${raster.height}`);
  }
  if (info.audioCodec) {
    args.push("-c:a", "aac", "-b:a", "192k", "-ar", String(targetAudioRate), "-ac", "2");
  } else {
    args.push("-an");
  }
  const tempPath = `${outputPath}.part.mp4`;
  args.push(
    "-video_track_timescale",
    String(targetVideoTimescale),
    "-movflags",
    "+faststart",
    tempPath
  );
  const durationSeconds = info.durationSeconds;
  const reportProgress = onProgress && durationSeconds > 0 ? (seconds) => onProgress(Math.min(99, Math.round(seconds / durationSeconds * 100))) : void 0;
  try {
    await runFfmpeg(args, reportProgress);
    await rename(tempPath, outputPath);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
}
async function preparePlayableFile(filePath, reference, onProgress) {
  const info = await probeMedia(filePath);
  if (!info.hasVideo) {
    throw new Error(`no video stream found \u2014 ${path3.basename(filePath)} is not a playable video`);
  }
  const raster = info.width && info.height ? {
    width: info.width,
    height: info.height,
    videoTimeBase: info.videoTimeBase,
    audioTimeBase: info.audioTimeBase
  } : null;
  if (isConcatSafe(info, reference)) {
    return { path: filePath, durationSeconds: info.durationSeconds, transcoded: false, raster };
  }
  const outputPath = path3.join(
    path3.dirname(filePath),
    ".playout",
    `${path3.basename(filePath, path3.extname(filePath))}.playout.mp4`
  );
  if (!fs.existsSync(outputPath)) {
    await transcodeForPlayout(filePath, outputPath, info, reference, onProgress);
  } else {
    onProgress?.(100);
  }
  const converted = await probeMedia(outputPath);
  return {
    path: outputPath,
    durationSeconds: converted.durationSeconds || info.durationSeconds,
    transcoded: true,
    raster: converted.width && converted.height ? {
      width: converted.width,
      height: converted.height,
      videoTimeBase: converted.videoTimeBase,
      audioTimeBase: converted.audioTimeBase
    } : raster
  };
}
async function referenceRasterForChannel(channelId) {
  const db = getDb();
  if (!db) return void 0;
  const [first] = await db.select({ filePath: episodes.filePath }).from(episodes).where(eq2(episodes.channelId, channelId)).orderBy(asc(episodes.sortOrder)).limit(1);
  if (!first?.filePath) return void 0;
  const info = await probeMedia(first.filePath);
  return info.width && info.height ? {
    width: info.width,
    height: info.height,
    videoTimeBase: info.videoTimeBase,
    audioTimeBase: info.audioTimeBase
  } : void 0;
}

// server/streamEngine.ts
import { EventEmitter } from "events";
import { spawn as spawn2 } from "child_process";
import * as fs3 from "fs";
import * as os from "os";
import * as path4 from "path";
import { fileURLToPath } from "url";

// server/streamHealth.ts
import * as fs2 from "fs";
var SPEED_MIN = 0.85;
var SPEED_MAX = 1.15;
var BACKLOG_LIMIT_BYTES = 64 * 1024;
function evaluateStreamHealth(input) {
  const warnings = [];
  const { speed, udpBacklogBytes } = input;
  if (speed !== null && Number.isFinite(speed) && speed > SPEED_MAX) {
    warnings.push(
      `FFmpeg is encoding at ${speed.toFixed(1)}\xD7 realtime \u2014 the modulator receives roughly ${speed.toFixed(1)}\xD7 the configured bitrate, well above its muxrate.`
    );
  } else if (speed !== null && Number.isFinite(speed) && speed > 0 && speed < SPEED_MIN) {
    warnings.push(
      `FFmpeg is running below realtime (${speed.toFixed(2)}\xD7) \u2014 the stream is falling behind and viewers will see stutter.`
    );
  }
  if (udpBacklogBytes !== null && udpBacklogBytes > BACKLOG_LIMIT_BYTES) {
    warnings.push(
      `UDP socket has ${Math.round(udpBacklogBytes / 1024)} KB queued \u2014 the network or the modulator cannot absorb the stream, packets are being dropped.`
    );
  }
  return warnings;
}
function readUdpBacklogBytes(pid) {
  try {
    const fdDir = `/proc/${pid}/fd`;
    const inodes = /* @__PURE__ */ new Set();
    for (const fd of fs2.readdirSync(fdDir)) {
      try {
        const match = fs2.readlinkSync(`${fdDir}/${fd}`).match(/^socket:\[(\d+)\]$/);
        if (match) inodes.add(match[1]);
      } catch {
      }
    }
    if (inodes.size === 0) return null;
    let total = 0;
    let found = false;
    for (const table of ["/proc/net/udp", "/proc/net/udp6"]) {
      let raw;
      try {
        raw = fs2.readFileSync(table, "utf8");
      } catch {
        continue;
      }
      for (const line of raw.split("\n").slice(1)) {
        const cols = line.trim().split(/\s+/);
        if (cols.length < 10) continue;
        if (!inodes.has(cols[9])) continue;
        const queued = parseInt(cols[4].split(":")[0] ?? "", 16);
        if (!Number.isNaN(queued)) {
          total += queued;
          found = true;
        }
      }
    }
    return found ? total : null;
  } catch {
    return null;
  }
}

// server/netTargets.ts
import { networkInterfaces } from "os";
import { execFileSync } from "child_process";
import { realpathSync } from "fs";
function ipv4ToInt(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = (value << 8) + octet;
  }
  return value >>> 0;
}
function isMulticastIpv4(ip) {
  const value = ipv4ToInt(ip.trim());
  if (value === null) return false;
  return value >= 3758096384 && value <= 4026531839;
}
function inSameSubnet(ip, address, netmask) {
  const destination = ipv4ToInt(ip);
  const local = ipv4ToInt(address);
  const mask = ipv4ToInt(netmask);
  if (destination === null || local === null || mask === null) return false;
  return (destination & mask) === (local & mask);
}
function subnetLabel(address, netmask) {
  const local = ipv4ToInt(address);
  const mask = ipv4ToInt(netmask);
  if (local === null || mask === null) return `${address}/${netmask}`;
  const network = (local & mask) >>> 0;
  const bits = mask.toString(2).replace(/0+$/, "").length;
  const dotted = [24, 16, 8, 0].map((shift) => network >>> shift & 255).join(".");
  return `${dotted}/${bits}`;
}
var usbCache = /* @__PURE__ */ new Map();
function isUsbInterface(name) {
  const cached = usbCache.get(name);
  if (cached !== void 0) return cached;
  let usb = name.startsWith("enx");
  try {
    if (process.platform === "linux") {
      usb = /\/usb\d/.test(realpathSync(`/sys/class/net/${name}/device`));
    }
  } catch {
  }
  usbCache.set(name, usb);
  return usb;
}
function localTargets() {
  const targets = [];
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    if (!addresses) continue;
    if (isUsbInterface(name)) continue;
    for (const address of addresses) {
      if (address.family !== "IPv4" || address.internal) continue;
      targets.push({
        name,
        address: address.address,
        netmask: address.netmask,
        subnet: subnetLabel(address.address, address.netmask)
      });
    }
  }
  return targets;
}
function findLocalTarget(ip) {
  return targetForOutputs([ip]);
}
function targetForOutputs(outputIps, targets = localTargets()) {
  for (const ip of outputIps) {
    if (!ip?.trim()) continue;
    const match = targets.find((target) => inSameSubnet(ip.trim(), target.address, target.netmask));
    if (match) return match;
  }
  return void 0;
}
function resolveOutputTarget(outputIp, savedIp, targets = localTargets()) {
  const saved = savedIp ? targets.find((entry) => entry.address === savedIp) : void 0;
  if (saved && inSameSubnet(outputIp, saved.address, saved.netmask)) {
    return { target: saved, pinned: true };
  }
  return { target: targetForOutputs([outputIp], targets), pinned: false };
}
function routeDeviceFor(destination, source) {
  try {
    const output = execFileSync("ip", ["route", "get", destination, "from", source], {
      encoding: "utf8",
      timeout: 1500
    });
    return /\bdev\s+(\S+)/.exec(output)?.[1];
  } catch {
    return void 0;
  }
}
function unreachableMessage(ip) {
  const targets = localTargets();
  const available = targets.length ? targets.map((target) => `${target.name} ${target.address} (${target.subnet})`).join(", ") : "none";
  return `Output IP ${ip} is not reachable from this server: no network interface is on that subnet, so packets would leave through the wrong interface. Interfaces on this server: ${available}`;
}

// server/usage.ts
import { and, eq as eq3 } from "drizzle-orm";
var pending = /* @__PURE__ */ new Map();
function hourBucket(at = /* @__PURE__ */ new Date()) {
  const bucket = new Date(at);
  bucket.setUTCMinutes(0, 0, 0);
  return bucket.toISOString();
}
function queueUsageBytes(channelId, bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return;
  pending.set(channelId, (pending.get(channelId) ?? 0) + Math.round(bytes));
}
async function flushUsage() {
  const db = getDb();
  if (!db || pending.size === 0) return 0;
  const batch = new Map(pending);
  pending.clear();
  const hour = hourBucket();
  let written = 0;
  for (const channelId of Array.from(batch.keys())) {
    const bytes = batch.get(channelId) ?? 0;
    if (bytes <= 0) continue;
    try {
      const [existing] = await db.select({ id: usageHourly.id, bytes: usageHourly.bytes }).from(usageHourly).where(and(eq3(usageHourly.channelId, channelId), eq3(usageHourly.hour, hour))).limit(1);
      if (existing) {
        await db.update(usageHourly).set({ bytes: existing.bytes + bytes }).where(eq3(usageHourly.id, existing.id));
      } else {
        await db.insert(usageHourly).values({ channelId, hour, bytes });
      }
      written += bytes;
    } catch (error) {
      pending.set(channelId, (pending.get(channelId) ?? 0) + bytes);
      console.error("[Usage] Could not persist usage bytes:", error.message);
    }
  }
  return written;
}
var pad = (value) => String(value).padStart(2, "0");
function localDayKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function localMonthKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}
function startOfWeek(date) {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const mondayOffset = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - mondayOffset);
  return start;
}
var shortDate = (date) => date.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
var monthLabel = (date) => date.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
function emptyPoint(key, label) {
  return { key, label, bytes: 0, perChannel: [] };
}
function summarizeUsage(rows, channels2, now = /* @__PURE__ */ new Date()) {
  const hourPoints = [];
  const hourIndex = /* @__PURE__ */ new Map();
  const hourBase = new Date(now);
  hourBase.setMinutes(0, 0, 0);
  for (let i = 23; i >= 0; i--) {
    const slot = new Date(hourBase);
    slot.setHours(hourBase.getHours() - i);
    const key = `${localDayKey(slot)}T${pad(slot.getHours())}`;
    const point = emptyPoint(key, `${pad(slot.getHours())}:00`);
    hourPoints.push(point);
    hourIndex.set(key, point);
  }
  const dayPoints = [];
  const dayIndex = /* @__PURE__ */ new Map();
  for (let i = 13; i >= 0; i--) {
    const slot = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = localDayKey(slot);
    const point = emptyPoint(key, shortDate(slot));
    dayPoints.push(point);
    dayIndex.set(key, point);
  }
  const weekPoints = [];
  const weekIndex = /* @__PURE__ */ new Map();
  const thisWeek = startOfWeek(now);
  for (let i = 7; i >= 0; i--) {
    const slot = new Date(thisWeek.getFullYear(), thisWeek.getMonth(), thisWeek.getDate() - i * 7);
    const key = localDayKey(slot);
    const point = emptyPoint(key, shortDate(slot));
    weekPoints.push(point);
    weekIndex.set(key, point);
  }
  const monthPoints = [];
  const monthIndex = /* @__PURE__ */ new Map();
  for (let i = 11; i >= 0; i--) {
    const slot = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = localMonthKey(slot);
    const point = emptyPoint(key, monthLabel(slot));
    monthPoints.push(point);
    monthIndex.set(key, point);
  }
  const addTo = (point, channelId, bytes) => {
    if (!point || bytes <= 0) return;
    point.bytes += bytes;
    const entry = point.perChannel.find((item) => item.channelId === channelId);
    if (entry) entry.bytes += bytes;
    else point.perChannel.push({ channelId, bytes });
  };
  const todayKey = localDayKey(now);
  const weekKey = localDayKey(thisWeek);
  const monthKey = localMonthKey(now);
  let today = 0;
  let week = 0;
  let month = 0;
  let allTime = 0;
  for (const row of rows) {
    if (!row || !Number.isFinite(row.bytes) || row.bytes <= 0) continue;
    const at = new Date(row.hour);
    if (Number.isNaN(at.getTime())) continue;
    allTime += row.bytes;
    if (localDayKey(at) === todayKey) today += row.bytes;
    if (localDayKey(startOfWeek(at)) === weekKey) week += row.bytes;
    if (localMonthKey(at) === monthKey) month += row.bytes;
    addTo(hourIndex.get(`${localDayKey(at)}T${pad(at.getHours())}`), row.channelId, row.bytes);
    addTo(dayIndex.get(localDayKey(at)), row.channelId, row.bytes);
    addTo(weekIndex.get(localDayKey(startOfWeek(at))), row.channelId, row.bytes);
    addTo(monthIndex.get(localMonthKey(at)), row.channelId, row.bytes);
  }
  for (const point of [...hourPoints, ...dayPoints, ...weekPoints, ...monthPoints]) {
    point.perChannel.sort((a, b) => a.channelId - b.channelId);
  }
  return {
    generatedAt: now.getTime(),
    channels: channels2,
    totals: { today, week, month, allTime },
    hourly: hourPoints,
    daily: dayPoints,
    weekly: weekPoints,
    monthly: monthPoints
  };
}
async function usageSummary(now = /* @__PURE__ */ new Date()) {
  await flushUsage();
  const db = getDb();
  if (!db) return summarizeUsage([], [], now);
  const [rows, channelRows] = await Promise.all([
    db.select({
      channelId: usageHourly.channelId,
      hour: usageHourly.hour,
      bytes: usageHourly.bytes
    }).from(usageHourly),
    db.select().from(channels)
  ]);
  const channels2 = channelRows.map((row) => ({ id: row.id, name: row.name, channelNumber: row.channelNumber })).sort((a, b) => a.channelNumber - b.channelNumber);
  return summarizeUsage(rows, channels2, now);
}

// server/liveHttpProxy.ts
import http from "http";
import net from "net";
var proxyUrlPromise = null;
function ensureLiveHttpProxy() {
  if (!proxyUrlPromise) {
    proxyUrlPromise = startProxy().catch((error) => {
      proxyUrlPromise = null;
      throw error;
    });
  }
  return proxyUrlPromise;
}
function startProxy() {
  return new Promise((resolve4, reject) => {
    const server = http.createServer((req, res) => {
      let target;
      try {
        target = new URL(req.url ?? "");
      } catch {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end("Bad proxy request");
        return;
      }
      if (target.protocol !== "http:") {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end("Only HTTP is supported by the plain proxy path");
        return;
      }
      const upstream = http.request(
        {
          hostname: target.hostname,
          port: target.port || 80,
          path: `${target.pathname}${target.search}`,
          method: req.method,
          headers: { ...req.headers, host: target.host }
        },
        (up) => {
          res.writeHead(up.statusCode ?? 502, up.headers);
          up.pipe(res);
        }
      );
      upstream.on("error", (error) => {
        if (!res.headersSent) {
          res.writeHead(502, { "Content-Type": "text/plain" });
        }
        res.end(`Proxy upstream error: ${error.message}`);
      });
      req.on("aborted", () => upstream.destroy());
      req.pipe(upstream);
    });
    server.on("connect", (req, clientSocket, head) => {
      const [host, portText] = (req.url ?? "").split(":");
      const port = Number(portText || 443);
      if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
        clientSocket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
        return;
      }
      const upstream = net.connect(port, host, () => {
        clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length > 0) upstream.write(head);
        upstream.pipe(clientSocket);
        clientSocket.pipe(upstream);
      });
      upstream.on("error", () => {
        clientSocket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
      });
      clientSocket.on("error", () => upstream.destroy());
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (typeof address === "object" && address) {
        resolve4(`http://127.0.0.1:${address.port}`);
      } else {
        reject(new Error("Could not determine live proxy port"));
      }
    });
  });
}

// server/streamEngine.ts
import { eq as eq4, asc as asc2 } from "drizzle-orm";
function needsLiveProxy(url) {
  try {
    const hostname2 = new URL(url).hostname;
    return !/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname2) && !hostname2.includes(":");
  } catch {
    return false;
  }
}
function isLocalIpv4(address) {
  for (const addrs of Object.values(os.networkInterfaces())) {
    if (addrs?.some((addr) => addr.family === "IPv4" && addr.address === address)) return true;
  }
  return false;
}
function formatClock(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor(total % 3600 / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}` : `${m}:${s.toString().padStart(2, "0")}`;
}
function resolveEpisodeIndex(eps, elapsedSeconds) {
  let accumulated = 0;
  let lastKnown = -1;
  for (let i = 0; i < eps.length; i++) {
    const duration = eps[i]?.durationSeconds ?? 0;
    if (duration <= 0) continue;
    lastKnown = i;
    if (elapsedSeconds < accumulated + duration) return i;
    accumulated += duration;
  }
  return lastKnown === -1 ? 0 : lastKnown;
}
var MAX_RESTART_ATTEMPTS = 3;
var CHANNEL_LOGO_FILE = "edenlink-logo.png";
function resolveChannelLogoPath() {
  const candidates = [
    process.env.PLAYOUT_LOGO_PATH?.trim(),
    path4.resolve(process.cwd(), "server", "assets", CHANNEL_LOGO_FILE)
  ];
  try {
    const here = path4.dirname(fileURLToPath(import.meta.url));
    candidates.push(
      path4.resolve(here, "assets", CHANNEL_LOGO_FILE),
      path4.resolve(here, "..", "server", "assets", CHANNEL_LOGO_FILE)
    );
  } catch {
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (fs3.existsSync(candidate)) return candidate;
    } catch {
    }
  }
  return null;
}
function movieDisplayName(filename) {
  const withoutExt = filename.replace(/\.[^.]+$/, "");
  return withoutExt.replace(/^\d+\s*-\s*/, "").trim() || withoutExt;
}
function escapeAssText(text2) {
  return text2.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/[\r\n]+/g, " ");
}
function isMovieChannelEpisodeList(eps) {
  return eps.some((ep) => {
    const folder = path4.basename(path4.dirname(ep.filePath));
    return folder === "channel-4" || folder === "channel-5";
  });
}
function writeMovieTitleAss(channelId, filename) {
  try {
    const assPath = path4.join(os.tmpdir(), `playout_title_ch${channelId}.ass`);
    const text2 = escapeAssText(movieDisplayName(filename));
    const ass = [
      "[Script Info]",
      "ScriptType: v4.00+",
      "PlayResX: 1920",
      "PlayResY: 1080",
      "WrapStyle: 2",
      "ScaledBorderAndShadow: yes",
      "",
      "[V4+ Styles]",
      "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
      "Style: Movie,DejaVu Sans,52,&H00FFFFFF,&H000000FF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,2,1,1,67,60,56,1",
      "",
      "[Events]",
      "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
      `Dialogue: 0,0:00:00.00,9:59:59.00,Movie,,0,0,0,,${text2}`,
      ""
    ].join("\n");
    fs3.writeFileSync(assPath, ass, "utf8");
    return assPath;
  } catch {
    return null;
  }
}
var StreamEngine = class extends EventEmitter {
  states = /* @__PURE__ */ new Map();
  processes = /* @__PURE__ */ new Map();
  timers = /* @__PURE__ */ new Map();
  episodeLists = /* @__PURE__ */ new Map();
  restartAttempts = /* @__PURE__ */ new Map();
  playlistPaths = /* @__PURE__ */ new Map();
  /** Channels currently playing a one-off "resume" run that ends at the list end. */
  resumeRuns = /* @__PURE__ */ new Set();
  /** Debounced playlist reloads for active channels whose episodes changed. */
  refreshTimers = /* @__PURE__ */ new Map();
  refreshing = /* @__PURE__ */ new Set();
  /** Last cumulative FFmpeg size= per channel, for usage deltas. */
  lastSizes = /* @__PURE__ */ new Map();
  /** Channels playing movie episodes with per-episode poster overlays. */
  movieLogoRuns = /* @__PURE__ */ new Set();
  /** Episode index currently spawned for a movie poster channel. */
  movieLogoIndex = /* @__PURE__ */ new Map();
  usageTimer = null;
  initialized = false;
  async init() {
    if (this.initialized) return;
    this.initialized = true;
    if (!this.usageTimer) {
      this.usageTimer = setInterval(() => {
        void flushUsage();
      }, 15e3);
      this.usageTimer.unref?.();
    }
    this.killOrphanedProcesses();
    const db = getDb();
    if (!db) return;
    let resumeIds = [];
    try {
      const allChannels = await db.select().from(channels);
      for (const ch of allChannels) {
        if (ch.status === "active" || ch.status === "starting") resumeIds.push(ch.id);
        this.states.set(ch.id, {
          channelId: ch.id,
          status: "idle",
          currentEpisodeIndex: ch.currentEpisodeIndex,
          currentEpisodeName: ch.currentEpisodeName ?? "",
          elapsedSeconds: 0,
          totalSeconds: ch.totalSeconds
        });
      }
    } catch (e) {
      console.warn("[StreamEngine] Could not load channel states:", e);
    }
    if (resumeIds.length > 0) {
      void this.resumeChannels(resumeIds);
    }
  }
  /** Restart channels that were still streaming when the server went down. */
  async resumeChannels(channelIds) {
    for (const channelId of channelIds) {
      try {
        const result = await this.startChannel(channelId, { resume: true });
        if (result.success) {
          await this.addLog(channelId, "info", "Auto-resumed after server restart");
        } else {
          await this.addLog(channelId, "info", `Auto-resume skipped: ${result.message}`);
        }
      } catch (error) {
        console.warn(`[StreamEngine] Auto-resume failed for channel ${channelId}:`, error);
        await this.addLog(
          channelId,
          "error",
          `Auto-resume failed: ${error.message}`
        ).catch(() => {
        });
      }
      await new Promise((resolve4) => setTimeout(resolve4, 400));
    }
  }
  /** Kill FFmpeg children left behind by a previous server process. */
  killOrphanedProcesses() {
    if (process.platform !== "linux") return;
    try {
      for (const entry of fs3.readdirSync("/proc", { withFileTypes: true })) {
        if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue;
        const pid = Number(entry.name);
        if (pid === process.pid) continue;
        try {
          const cmdline = fs3.readFileSync(`/proc/${pid}/cmdline`, "utf8");
          if (!cmdline.includes("ffmpeg") || !cmdline.includes("playout_ch")) continue;
          process.kill(pid, "SIGKILL");
          console.log(`[StreamEngine] Killed orphaned FFmpeg process ${pid}`);
        } catch {
        }
      }
    } catch {
    }
    try {
      for (const file of fs3.readdirSync(os.tmpdir())) {
        if (/^playout_ch\d+\.txt$/.test(file)) {
          fs3.unlinkSync(path4.join(os.tmpdir(), file));
        }
      }
    } catch {
    }
  }
  /** True when the global stream filter will burn the EdenLink logo into episodes. */
  isLogoOverlayEnabled() {
    return resolveChannelLogoPath() !== null;
  }
  getState(channelId) {
    return this.states.get(channelId);
  }
  getAllStates() {
    return Array.from(this.states.values()).map((state) => this.withHealth(state));
  }
  /** Attach live telemetry — FFmpeg speed, UDP backlog and derived warnings. */
  withHealth(state) {
    if (state.status !== "active" || !state.pid) {
      return { ...state, speed: void 0, udpBacklogBytes: void 0, warnings: void 0 };
    }
    const udpBacklogBytes = readUdpBacklogBytes(state.pid);
    const warnings = evaluateStreamHealth({ speed: state.speed ?? null, udpBacklogBytes });
    return { ...state, udpBacklogBytes: udpBacklogBytes ?? void 0, warnings };
  }
  // ─── Start Channel ────────────────────────────────────────────────────────
  async startChannel(channelId, options = {}) {
    const db = getDb();
    if (!db) return { success: false, message: "Database not available" };
    const [ch] = await db.select().from(channels).where(eq4(channels.id, channelId)).limit(1);
    if (!ch) return { success: false, message: "Channel not found" };
    const liveUrl = ch.streamUrl?.trim() || "";
    let validEps = [];
    if (liveUrl) {
      if (!/^https?:\/\//i.test(liveUrl)) {
        return { success: false, message: "Live stream URL must start with http:// or https://" };
      }
    } else {
      const eps = await db.select().from(episodes).where(eq4(episodes.channelId, channelId)).orderBy(asc2(episodes.sortOrder));
      if (eps.length === 0) {
        return { success: false, message: "No episodes configured for this channel" };
      }
      validEps = eps.filter((ep) => {
        try {
          return fs3.existsSync(ep.filePath);
        } catch {
          return false;
        }
      });
      if (validEps.length === 0) {
        return {
          success: false,
          message: "No valid episode files found. Check that file paths exist on this server."
        };
      }
    }
    const [config] = await db.select().from(streamConfigs).where(eq4(streamConfigs.channelId, channelId)).limit(1);
    if (!config) return { success: false, message: "Stream config not found" };
    if (!config.outputIp?.trim() || !config.outputPort) {
      const message = "No output destination set. Plug in the modulator, then pick its IP and port under Configuration \u2192 Output Destination.";
      await this.addLog(channelId, "warn", message);
      return { success: false, message };
    }
    if (!resolveFfmpegBinary("ffmpeg")) {
      const message = ffmpegMissingMessage("ffmpeg");
      await this.addLog(channelId, "error", message);
      await this.setChannelError(channelId, message);
      return { success: false, message };
    }
    const loop = ch.loopEnabled !== false;
    const playlistSeconds = liveUrl ? 0 : validEps.reduce((sum, ep) => sum + ep.durationSeconds, 0);
    let startOffset = 0;
    let startIndex = 0;
    const customStart = !liveUrl && options.startIndex !== void 0;
    if (!liveUrl && customStart) {
      startIndex = Math.min(
        Math.max(0, Math.floor(options.startIndex)),
        validEps.length - 1
      );
      startOffset = validEps.slice(0, startIndex).reduce((sum, ep) => sum + ep.durationSeconds, 0);
    } else if (!liveUrl && options.resume && ch.elapsedSeconds > 0) {
      startOffset = playlistSeconds > 0 ? ch.elapsedSeconds % playlistSeconds : ch.elapsedSeconds;
      startIndex = startOffset > 0 ? resolveEpisodeIndex(validEps, startOffset) : 0;
    }
    let sourceIp;
    let nicName;
    try {
      const nicRows = await db.select().from(qamConfig).limit(1);
      const savedIp = nicRows[0]?.sourceIp?.trim();
      const multicast = isMulticastIpv4(config.outputIp);
      let { target: local, pinned } = multicast ? {
        target: (savedIp ? localTargets().find((entry) => entry.address === savedIp) : void 0) ?? localTargets()[0],
        pinned: false
      } : resolveOutputTarget(config.outputIp, savedIp ?? "");
      if (local) {
        const device = routeDeviceFor(config.outputIp, local.address);
        if (device && device !== local.name) {
          const actual = localTargets().find(
            (entry) => entry.name === device && inSameSubnet(config.outputIp, entry.address, entry.netmask)
          );
          if (actual) {
            await this.addLog(
              channelId,
              "warn",
              `Kernel sends ${config.outputIp} via ${actual.name} (${actual.address}), not ${local.name} \u2014 using ${actual.name}`
            );
            local = actual;
            pinned = false;
          }
        }
      }
      if (local) {
        sourceIp = local.address;
        nicName = local.name;
        if (!pinned && (savedIp !== local.address || nicRows[0]?.selectedNicName !== local.name)) {
          if (nicRows[0]) {
            await db.update(qamConfig).set({ sourceIp: local.address, selectedNicName: local.name }).where(eq4(qamConfig.id, nicRows[0].id));
          }
          await this.addLog(
            channelId,
            "info",
            `Auto-selected network interface ${local.name} (${local.address}) \u2014 only it is on the ${local.subnet} network of output ${config.outputIp}`
          );
        }
      } else if (savedIp && isLocalIpv4(savedIp)) {
        sourceIp = savedIp;
        nicName = nicRows[0]?.selectedNicName?.trim() || void 0;
        await this.addLog(
          channelId,
          "warn",
          `No local interface is on the ${config.outputIp} network \u2014 falling back to saved ${savedIp} (${nicName ?? "unknown NIC"})`
        );
      } else if (savedIp) {
        await this.addLog(
          channelId,
          "warn",
          `Configured source IP ${savedIp} is not assigned to this server \u2014 streaming without -localaddr`
        );
      }
    } catch {
    }
    if (sourceIp && !isMulticastIpv4(config.outputIp)) {
      const sourceSubnet = sourceIp.split(".").slice(0, 3).join(".");
      const destinationSubnet = config.outputIp.split(".").slice(0, 3).join(".");
      if (sourceSubnet !== destinationSubnet) {
        await this.addLog(
          channelId,
          "warn",
          `Output ${config.outputIp} is not on the ${sourceSubnet}.x network of the selected NIC (${sourceIp}) \u2014 packets will leave through another interface and never reach the modulator`
        );
      }
    }
    await this.stopChannel(channelId, false);
    this.restartAttempts.set(channelId, 0);
    const nowPlaying = liveUrl ? "Live stream" : validEps[startIndex]?.filename ?? "";
    const state = {
      channelId,
      status: "starting",
      currentEpisodeIndex: startIndex,
      currentEpisodeName: nowPlaying,
      elapsedSeconds: startOffset,
      totalSeconds: playlistSeconds,
      startedAt: /* @__PURE__ */ new Date(),
      sourceIp,
      nicName
    };
    this.states.set(channelId, { ...state });
    this.episodeLists.set(channelId, validEps);
    await db.update(channels).set({
      status: "starting",
      currentEpisodeIndex: startIndex,
      currentEpisodeName: nowPlaying,
      elapsedSeconds: startOffset
    }).where(eq4(channels.id, channelId));
    await this.addLog(
      channelId,
      "info",
      liveUrl ? `Starting live channel "${ch.name}" from ${liveUrl} \u2192 udp://${config.outputIp}:${config.outputPort}` : customStart ? `Starting channel "${ch.name}" at episode ${startIndex + 1}/${validEps.length}: "${validEps[startIndex]?.filename ?? ""}" \u2192 udp://${config.outputIp}:${config.outputPort}` : startOffset > 0 ? `Resuming channel "${ch.name}" at ${formatClock(startOffset)} \u2014 episode ${startIndex + 1}/${validEps.length} \u2192 udp://${config.outputIp}:${config.outputPort}` : `Starting channel "${ch.name}" with ${validEps.length} episodes \u2192 udp://${config.outputIp}:${config.outputPort}`
    );
    if (liveUrl) {
      await this.spawnLiveProcess(channelId, config, liveUrl, sourceIp);
    } else {
      this.spawnConcatProcess(
        channelId,
        config,
        validEps,
        sourceIp,
        loop,
        startOffset,
        customStart ? startIndex : void 0
      );
    }
    this.emit("stateChange", channelId, state);
    return { success: true, message: "Channel starting..." };
  }
  // ─── Spawn live stream input (HLS / HTTP) ────────────────────────────────
  async spawnLiveProcess(channelId, config, liveUrl, sourceIp) {
    const ffmpegPath = resolveFfmpegBinary("ffmpeg");
    if (!ffmpegPath) {
      const message = ffmpegMissingMessage("ffmpeg");
      this.addLog(channelId, "error", message);
      await this.setChannelError(channelId, message);
      return;
    }
    let httpProxy;
    if (needsLiveProxy(liveUrl)) {
      try {
        httpProxy = await ensureLiveHttpProxy();
      } catch (error) {
        this.addLog(
          channelId,
          "warn",
          `Live proxy unavailable (${error.message}) \u2014 trying direct connection`
        );
      }
    }
    const preState = this.states.get(channelId);
    if (!preState || preState.status === "idle" || preState.status === "stopping") return;
    const cmd = this.buildFfmpegArgs(
      liveUrl,
      config.outputIp,
      config.outputPort,
      config.bitrateMbps,
      config.resolution,
      config.protocol,
      sourceIp,
      false,
      true,
      config.secondaryIp && config.secondaryPort ? { ip: config.secondaryIp, port: config.secondaryPort } : null,
      true,
      httpProxy
    );
    this.addLog(channelId, "debug", `FFmpeg: ${ffmpegPath} ${cmd.join(" ")}`);
    let proc;
    try {
      proc = spawn2(ffmpegPath, cmd, {
        stdio: ["ignore", "pipe", "pipe"],
        detached: false
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.addLog(
        channelId,
        "error",
        `Failed to spawn FFmpeg (${ffmpegPath}): ${msg}. ${ffmpegMissingMessage("ffmpeg")}`
      );
      await this.setChannelError(channelId, `FFmpeg not found: ${msg}`);
      return;
    }
    this.processes.set(channelId, proc);
    const state = this.states.get(channelId);
    if (state) {
      state.status = "active";
      state.currentEpisodeIndex = 0;
      state.currentEpisodeName = "Live stream";
      state.elapsedSeconds = 0;
      state.totalSeconds = 0;
      state.pid = proc.pid;
      state.startedAt = /* @__PURE__ */ new Date();
      this.states.set(channelId, { ...state });
    }
    const db = getDb();
    if (db) {
      db.update(channels).set({
        status: "active",
        currentEpisodeIndex: 0,
        currentEpisodeName: "Live stream",
        elapsedSeconds: 0,
        totalSeconds: 0
      }).where(eq4(channels.id, channelId)).catch(() => {
      });
    }
    const resetTimer = setTimeout(() => {
      if (this.processes.get(channelId) === proc) this.restartAttempts.set(channelId, 0);
    }, 3e4);
    resetTimer.unref?.();
    this.addLog(
      channelId,
      "info",
      `Streaming live source ${liveUrl} \u2192 udp://${config.outputIp}:${config.outputPort}`
    );
    proc.stderr?.on("data", (data) => {
      const line = data.toString().trim();
      const speedMatch = line.match(/speed=\s*([\d.]+)x/);
      if (speedMatch) {
        const parsed = Number(speedMatch[1]);
        const current = this.states.get(channelId);
        if (current && Number.isFinite(parsed) && parsed > 0) {
          current.speed = parsed;
          this.states.set(channelId, current);
        }
      }
      const sizeMatch = line.match(/size=\s*(\d+)\s*(?:KiB|kB)/i);
      if (sizeMatch) {
        const total = Number(sizeMatch[1]) * 1024;
        const previous = this.lastSizes.get(channelId);
        this.lastSizes.set(channelId, total);
        const current = this.states.get(channelId);
        if (current) {
          current.outputBytes = total;
          this.states.set(channelId, current);
        }
        if (previous !== void 0 && total > previous) {
          queueUsageBytes(channelId, total - previous);
        }
      }
      if (line.includes("Error") || line.includes("error") || line.includes("frame=") || line.includes("fps=") || line.includes("bitrate=")) {
        this.addLog(channelId, line.toLowerCase().includes("error") ? "error" : "debug", line);
      }
    });
    proc.stdout?.on("data", (data) => {
      this.addLog(channelId, "debug", data.toString().trim());
    });
    this.startProgressTimer(channelId, []);
    proc.on("exit", (code, signal) => {
      const currentState = this.states.get(channelId);
      if (!currentState || currentState.status === "idle" || currentState.status === "stopping") {
        return;
      }
      const timer = this.timers.get(channelId);
      if (timer) {
        clearInterval(timer);
        this.timers.delete(channelId);
      }
      if (signal === "SIGKILL" || signal === "SIGTERM") {
        return;
      }
      if (this.isFatalExit(code, signal)) {
        const errMsg = `Live FFmpeg exited fatally (code=${code}, signal=${signal}). Check the live URL and FFmpeg installation.`;
        this.addLog(channelId, "error", errMsg);
        void this.setChannelError(channelId, errMsg);
        return;
      }
      const attempts = (this.restartAttempts.get(channelId) ?? 0) + 1;
      this.restartAttempts.set(channelId, attempts);
      if (attempts > MAX_RESTART_ATTEMPTS) {
        const errMsg = `Live FFmpeg exited ${attempts} times (code=${code}). Giving up \u2014 check the live source URL.`;
        this.addLog(channelId, "error", errMsg);
        void this.setChannelError(channelId, errMsg);
        return;
      }
      this.addLog(
        channelId,
        "warn",
        `Live source ended (code=${code}) \u2014 reconnecting (attempt ${attempts}/${MAX_RESTART_ATTEMPTS})`
      );
      setTimeout(() => {
        const latestState = this.states.get(channelId);
        if (latestState && (latestState.status === "active" || latestState.status === "starting")) {
          void this.spawnLiveProcess(channelId, config, liveUrl, sourceIp);
        }
      }, 3e3);
    });
    proc.on("error", (err) => {
      this.addLog(channelId, "error", `FFmpeg process error: ${err.message}`);
      void this.setChannelError(channelId, err.message);
    });
  }
  // ─── Write concat playlist and spawn FFmpeg ───────────────────────────────
  spawnConcatProcess(channelId, config, eps, sourceIp, loop, seekSeconds = 0, forcedStartIndex) {
    const ffmpegPath = resolveFfmpegBinary("ffmpeg");
    if (!ffmpegPath) {
      const message = ffmpegMissingMessage("ffmpeg");
      this.addLog(channelId, "error", message);
      this.setChannelError(channelId, message);
      return;
    }
    const startIndex = forcedStartIndex !== void 0 ? Math.min(Math.max(0, Math.floor(forcedStartIndex)), eps.length - 1) : seekSeconds > 0 ? resolveEpisodeIndex(eps, seekSeconds) : 0;
    const offsetBeforeStart = eps.slice(0, startIndex).reduce((sum, ep) => sum + ep.durationSeconds, 0);
    const inpoint = seekSeconds > 0 ? Math.max(0, seekSeconds - offsetBeforeStart) : 0;
    const moviePosterMode = isMovieChannelEpisodeList(eps);
    if (moviePosterMode) {
      this.movieLogoRuns.add(channelId);
      this.movieLogoIndex.set(channelId, startIndex);
      this.resumeRuns.delete(channelId);
    } else {
      this.movieLogoRuns.delete(channelId);
      this.movieLogoIndex.delete(channelId);
    }
    const runEps = moviePosterMode ? [eps[startIndex]] : startIndex > 0 ? eps.slice(startIndex) : eps;
    const partialRun = !moviePosterMode && (seekSeconds > 0 || startIndex > 0) && loop;
    if (partialRun) this.resumeRuns.add(channelId);
    else if (!moviePosterMode) this.resumeRuns.delete(channelId);
    const playlistPath = path4.join(os.tmpdir(), `playout_ch${channelId}.txt`);
    try {
      const lines = runEps.map((ep, i) => {
        const file = `file '${ep.filePath.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`;
        return i === 0 && inpoint > 0.5 ? `${file}
inpoint ${inpoint.toFixed(3)}` : file;
      }).join("\n");
      fs3.writeFileSync(playlistPath, lines + "\n", "utf8");
      this.playlistPaths.set(channelId, playlistPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.addLog(channelId, "error", `Failed to write concat playlist: ${msg}`);
      this.setChannelError(channelId, `Playlist write failed: ${msg}`);
      return;
    }
    const episodeTitlePath = moviePosterMode ? writeMovieTitleAss(channelId, eps[startIndex]?.filename ?? "") : null;
    const cmd = this.buildFfmpegArgs(
      playlistPath,
      config.outputIp,
      config.outputPort,
      config.bitrateMbps,
      config.resolution,
      config.protocol,
      sourceIp,
      true,
      // useConcat
      moviePosterMode ? false : partialRun ? false : loop,
      config.secondaryIp && config.secondaryPort ? { ip: config.secondaryIp, port: config.secondaryPort } : null,
      false,
      void 0,
      episodeTitlePath
    );
    this.addLog(channelId, "debug", `FFmpeg: ${ffmpegPath} ${cmd.join(" ")}`);
    let proc;
    try {
      proc = spawn2(ffmpegPath, cmd, {
        stdio: ["ignore", "pipe", "pipe"],
        detached: false
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.addLog(
        channelId,
        "error",
        `Failed to spawn FFmpeg (${ffmpegPath}): ${msg}. ${ffmpegMissingMessage("ffmpeg")}`
      );
      this.setChannelError(channelId, `FFmpeg not found: ${msg}`);
      return;
    }
    this.processes.set(channelId, proc);
    const state = this.states.get(channelId);
    if (state) {
      state.status = "active";
      const index = startIndex;
      state.currentEpisodeIndex = index;
      state.currentEpisodeName = eps[index]?.filename ?? "";
      state.elapsedSeconds = seekSeconds;
      state.totalSeconds = eps.reduce((sum, ep) => sum + ep.durationSeconds, 0);
      state.pid = proc.pid;
      state.startedAt = /* @__PURE__ */ new Date();
      this.states.set(channelId, { ...state });
    }
    const db = getDb();
    if (db) {
      db.update(channels).set({
        status: "active",
        currentEpisodeIndex: state?.currentEpisodeIndex ?? 0,
        currentEpisodeName: state?.currentEpisodeName ?? "",
        elapsedSeconds: seekSeconds
      }).where(eq4(channels.id, channelId)).catch(() => {
      });
    }
    this.addLog(
      channelId,
      "info",
      partialRun ? `Started at ${formatClock(seekSeconds)} \u2014 episode ${startIndex + 1}/${eps.length}, playing to the end of the playlist, then looping from episode 1` : loop ? `Streaming ${eps.length} episode(s) in seamless loop via concat playlist` : `Streaming ${eps.length} episode(s) once (loop disabled)`
    );
    proc.stderr?.on("data", (data) => {
      const line = data.toString().trim();
      const speedMatch = line.match(/speed=\s*([\d.]+)x/);
      if (speedMatch) {
        const parsed = Number(speedMatch[1]);
        const current = this.states.get(channelId);
        if (current && Number.isFinite(parsed) && parsed > 0) {
          current.speed = parsed;
          this.states.set(channelId, current);
        }
      }
      const sizeMatch = line.match(/size=\s*(\d+)\s*(?:KiB|kB)/i);
      if (sizeMatch) {
        const total = Number(sizeMatch[1]) * 1024;
        const previous = this.lastSizes.get(channelId);
        this.lastSizes.set(channelId, total);
        const current = this.states.get(channelId);
        if (current) {
          current.outputBytes = total;
          this.states.set(channelId, current);
        }
        if (previous !== void 0 && total > previous) {
          queueUsageBytes(channelId, total - previous);
        }
      }
      if (line.includes("Error") || line.includes("error") || line.includes("frame=") || line.includes("fps=") || line.includes("bitrate=")) {
        this.addLog(channelId, line.toLowerCase().includes("error") ? "error" : "debug", line);
      }
    });
    proc.stdout?.on("data", (data) => {
      this.addLog(channelId, "debug", data.toString().trim());
    });
    this.startProgressTimer(channelId, eps);
    proc.on("exit", (code, signal) => {
      const currentState = this.states.get(channelId);
      if (!currentState || currentState.status === "idle" || currentState.status === "stopping") {
        return;
      }
      const timer = this.timers.get(channelId);
      if (timer) {
        clearInterval(timer);
        this.timers.delete(channelId);
      }
      if (signal === "SIGKILL" || signal === "SIGTERM") {
        return;
      }
      if (code === 0 && this.movieLogoRuns.has(channelId)) {
        if (!loop) {
          this.movieLogoRuns.delete(channelId);
          this.movieLogoIndex.delete(channelId);
          this.addLog(channelId, "info", "Movie finished \u2014 looping disabled, channel stopped");
          void this.stopChannel(channelId);
          return;
        }
        const currentEps = this.episodeLists.get(channelId) ?? eps;
        if (currentEps.length === 0) return;
        const lastIndex = Math.min(
          Math.max(0, this.movieLogoIndex.get(channelId) ?? currentState.currentEpisodeIndex),
          currentEps.length - 1
        );
        const nextIndex = (lastIndex + 1) % currentEps.length;
        const nextOffset = currentEps.slice(0, nextIndex).reduce((sum, ep) => sum + ep.durationSeconds, 0);
        this.restartAttempts.set(channelId, 0);
        this.spawnConcatProcess(
          channelId,
          config,
          currentEps,
          sourceIp,
          loop,
          nextOffset,
          nextIndex
        );
        return;
      }
      if (code === 0 && this.resumeRuns.has(channelId)) {
        this.resumeRuns.delete(channelId);
        this.addLog(
          channelId,
          "info",
          "Reached the last episode in this run \u2014 continuing playlist loop from episode 1"
        );
        const resumeEps = this.episodeLists.get(channelId) ?? eps;
        this.spawnConcatProcess(channelId, config, resumeEps, sourceIp, loop, 0);
        return;
      }
      if (code === 0 && !loop) {
        this.addLog(channelId, "info", "Playlist finished \u2014 looping disabled, channel stopped");
        void this.stopChannel(channelId);
        return;
      }
      const isFatal = this.isFatalExit(code, signal);
      if (isFatal) {
        const errMsg = `FFmpeg exited fatally (code=${code}, signal=${signal}). Check FFmpeg installation and network connectivity.`;
        this.addLog(channelId, "error", errMsg);
        this.setChannelError(channelId, errMsg);
        return;
      }
      const attempts = (this.restartAttempts.get(channelId) ?? 0) + 1;
      this.restartAttempts.set(channelId, attempts);
      if (attempts > MAX_RESTART_ATTEMPTS) {
        const errMsg = `FFmpeg exited ${attempts} times (code=${code}). Giving up \u2014 check episode files and stream config.`;
        this.addLog(channelId, "error", errMsg);
        this.setChannelError(channelId, errMsg);
        return;
      }
      this.addLog(
        channelId,
        "warn",
        `FFmpeg exited with code ${code} \u2014 restarting (attempt ${attempts}/${MAX_RESTART_ATTEMPTS})`
      );
      setTimeout(() => {
        const latestState = this.states.get(channelId);
        if (latestState && latestState.status === "active") {
          const currentEps = this.episodeLists.get(channelId) ?? eps;
          this.spawnConcatProcess(
            channelId,
            config,
            currentEps,
            sourceIp,
            loop,
            Math.max(0, latestState.elapsedSeconds)
          );
        }
      }, 3e3);
    });
    proc.on("error", (err) => {
      this.addLog(channelId, "error", `FFmpeg process error: ${err.message}`);
      this.setChannelError(channelId, err.message);
    });
  }
  /**
   * Classify whether an FFmpeg exit is fatal (no retry) or recoverable (retry).
   *
   * Fatal cases:
   *   - code 127: shell "command not found" (FFmpeg not in PATH)
   *   - code 126: permission denied
   *   - signal SIGSEGV / SIGBUS: FFmpeg crash (likely binary issue)
   *
   * Recoverable cases:
   *   - code 1: generic error (bad file, decode error, temporary network issue)
   *   - code null with no signal: process was killed externally
   */
  isFatalExit(code, signal) {
    if (signal === "SIGSEGV" || signal === "SIGBUS" || signal === "SIGABRT") return true;
    if (code === 127 || code === 126) return true;
    return false;
  }
  // ─── Stop Channel ─────────────────────────────────────────────────────────
  /** `persistIdle=false` is used by startChannel, whose internal stop must not
   *  write "idle" over the row it is about to mark "starting" — a restart in
   *  between those two writes otherwise left the channel idle. */
  async stopChannel(channelId, persistIdle = true) {
    const db = getDb();
    const timer = this.timers.get(channelId);
    if (timer) {
      clearInterval(timer);
      this.timers.delete(channelId);
    }
    const proc = this.processes.get(channelId);
    if (proc && !proc.killed) {
      try {
        proc.kill("SIGKILL");
      } catch {
      }
      this.processes.delete(channelId);
    }
    const playlistPath = this.playlistPaths.get(channelId);
    if (playlistPath) {
      try {
        fs3.unlinkSync(playlistPath);
      } catch {
      }
      this.playlistPaths.delete(channelId);
    }
    this.restartAttempts.delete(channelId);
    this.lastSizes.delete(channelId);
    this.movieLogoRuns.delete(channelId);
    this.movieLogoIndex.delete(channelId);
    await flushUsage();
    const previous = this.states.get(channelId);
    const savedElapsed = previous?.elapsedSeconds ?? 0;
    const savedIndex = previous?.currentEpisodeIndex ?? 0;
    const savedName = previous?.currentEpisodeName ?? "";
    const savedTotal = previous?.totalSeconds ?? 0;
    const newState = {
      channelId,
      status: "idle",
      currentEpisodeIndex: savedIndex,
      currentEpisodeName: savedName,
      elapsedSeconds: savedElapsed,
      totalSeconds: savedTotal,
      pid: void 0
    };
    this.states.set(channelId, newState);
    if (db && persistIdle) {
      await db.update(channels).set({
        status: "idle",
        currentEpisodeIndex: savedIndex,
        currentEpisodeName: savedName,
        elapsedSeconds: savedElapsed,
        totalSeconds: savedTotal
      }).where(eq4(channels.id, channelId));
    }
    await this.addLog(
      channelId,
      "info",
      savedElapsed > 0 ? `Channel stopped at ${formatClock(savedElapsed)} \u2014 press Resume to continue from here` : "Channel stopped"
    );
    this.emit("stateChange", channelId, newState);
    return { success: true, message: "Channel stopped" };
  }
  async restartChannel(channelId) {
    await this.stopChannel(channelId);
    await new Promise((r) => setTimeout(r, 800));
    return this.startChannel(channelId);
  }
  /** Advance an active channel to the next valid episode in its playlist. */
  async skipEpisode(channelId) {
    const db = getDb();
    if (!db) return { success: false, message: "Database not available" };
    const state = this.states.get(channelId);
    if (!state || state.status !== "active") {
      return { success: false, message: "Channel is not running" };
    }
    const eps = await db.select().from(episodes).where(eq4(episodes.channelId, channelId)).orderBy(asc2(episodes.sortOrder));
    const validEps = eps.filter((ep) => {
      try {
        return fs3.existsSync(ep.filePath);
      } catch {
        return false;
      }
    });
    if (validEps.length === 0) {
      return { success: false, message: "No valid episode files found" };
    }
    const currentIndex = Math.min(
      Math.max(0, state.currentEpisodeIndex),
      validEps.length - 1
    );
    const nextIndex = (currentIndex + 1) % validEps.length;
    const result = await this.startChannel(channelId, { startIndex: nextIndex });
    return result.success ? { success: true, message: `Skipping to next episode: ${validEps[nextIndex]?.filename ?? ""}` } : result;
  }
  /** Start a channel at a specific episode from the beginning. */
  async playEpisode(channelId, episodeId) {
    const db = getDb();
    if (!db) return { success: false, message: "Database not available" };
    const eps = await db.select().from(episodes).where(eq4(episodes.channelId, channelId)).orderBy(asc2(episodes.sortOrder));
    const validEps = eps.filter((ep) => {
      try {
        return fs3.existsSync(ep.filePath);
      } catch {
        return false;
      }
    });
    const targetIndex = validEps.findIndex((ep) => ep.id === episodeId);
    if (targetIndex < 0) {
      return { success: false, message: "Episode not found for this channel" };
    }
    const result = await this.startChannel(channelId, { startIndex: targetIndex });
    return result.success ? { success: true, message: `Playing episode: ${validEps[targetIndex]?.filename ?? ""}` } : result;
  }
  /** Continue a stopped channel from the position saved when it was stopped. */
  async resumeChannel(channelId) {
    const result = await this.startChannel(channelId, { resume: true });
    return result.success ? { success: true, message: "Resuming from the last position..." } : result;
  }
  /** Debounced reload for an active channel after its episode list changes. */
  schedulePlaylistRefresh(channelId, delayMs = 2e3) {
    const existing = this.refreshTimers.get(channelId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.refreshTimers.delete(channelId);
      void this.refreshChannelPlaylist(channelId);
    }, delayMs);
    timer.unref?.();
    this.refreshTimers.set(channelId, timer);
  }
  /** Reload episodes and restart an active channel at its current position. */
  async refreshChannelPlaylist(channelId) {
    const state = this.states.get(channelId);
    if (!state || state.status !== "active") {
      return { success: true, message: "Channel not active" };
    }
    if (this.refreshing.has(channelId)) {
      this.schedulePlaylistRefresh(channelId, 1e3);
      return { success: false, message: "Playlist refresh already in progress" };
    }
    this.refreshing.add(channelId);
    try {
      await this.stopChannel(channelId);
      await new Promise((resolve4) => setTimeout(resolve4, 300));
      const result = await this.startChannel(channelId, { resume: true });
      if (result.success) {
        await this.addLog(channelId, "info", "Playlist refreshed with latest episodes");
      }
      return result;
    } finally {
      this.refreshing.delete(channelId);
    }
  }
  /** Resume every channel that has a saved position and is not on air. */
  async resumeAll() {
    const db = getDb();
    if (!db) return { resumed: 0, skipped: 0 };
    const allChannels = await db.select().from(channels);
    let resumed = 0;
    let skipped = 0;
    for (const ch of allChannels) {
      if (ch.status === "active" || ch.elapsedSeconds <= 0) {
        skipped += 1;
        continue;
      }
      const result = await this.startChannel(ch.id, { resume: true });
      if (result.success) {
        resumed += 1;
        await new Promise((r) => setTimeout(r, 300));
      } else {
        skipped += 1;
      }
    }
    return { resumed, skipped };
  }
  async startAll() {
    const db = getDb();
    if (!db) return;
    const allChannels = await db.select().from(channels);
    for (const ch of allChannels) {
      if (ch.status !== "active") {
        await this.startChannel(ch.id);
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  }
  async stopAll() {
    const db = getDb();
    if (!db) return;
    const allChannels = await db.select().from(channels);
    for (const ch of allChannels) {
      await this.stopChannel(ch.id);
    }
  }
  // ─── Progress Timer ───────────────────────────────────────────────────────
  startProgressTimer(channelId, eps) {
    const existing = this.timers.get(channelId);
    if (existing) {
      clearInterval(existing);
      this.timers.delete(channelId);
    }
    const totalDuration = eps.reduce((sum, ep) => sum + ep.durationSeconds, 0);
    const timer = setInterval(async () => {
      const state = this.states.get(channelId);
      if (!state || state.status !== "active") {
        clearInterval(timer);
        this.timers.delete(channelId);
        return;
      }
      const previousIndex = state.currentEpisodeIndex;
      state.elapsedSeconds += 1;
      if (totalDuration > 0 && state.elapsedSeconds >= totalDuration) {
        state.elapsedSeconds = state.elapsedSeconds % totalDuration;
      }
      if (totalDuration > 0) {
        const index = resolveEpisodeIndex(eps, state.elapsedSeconds);
        state.currentEpisodeIndex = index;
        state.currentEpisodeName = eps[index]?.filename ?? state.currentEpisodeName;
      }
      this.states.set(channelId, { ...state });
      const episodeChanged = state.currentEpisodeIndex !== previousIndex;
      if (episodeChanged || state.elapsedSeconds % 5 === 0) {
        const db = getDb();
        if (db) {
          await db.update(channels).set({
            elapsedSeconds: state.elapsedSeconds,
            currentEpisodeIndex: state.currentEpisodeIndex,
            currentEpisodeName: state.currentEpisodeName
          }).where(eq4(channels.id, channelId)).catch(() => {
          });
        }
      }
      this.emit("progress", channelId, state);
    }, 1e3);
    this.timers.set(channelId, timer);
  }
  // ─── Error State ──────────────────────────────────────────────────────────
  async setChannelError(channelId, message) {
    const timer = this.timers.get(channelId);
    if (timer) {
      clearInterval(timer);
      this.timers.delete(channelId);
    }
    const proc = this.processes.get(channelId);
    if (proc && !proc.killed) {
      try {
        proc.kill("SIGKILL");
      } catch {
      }
      this.processes.delete(channelId);
    }
    const state = this.states.get(channelId);
    const errorState = {
      channelId,
      status: "error",
      currentEpisodeIndex: state?.currentEpisodeIndex ?? 0,
      currentEpisodeName: state?.currentEpisodeName ?? "",
      elapsedSeconds: 0,
      totalSeconds: state?.totalSeconds ?? 0,
      lastError: message
    };
    this.states.set(channelId, errorState);
    const db = getDb();
    if (db) {
      await db.update(channels).set({ status: "error" }).where(eq4(channels.id, channelId)).catch(() => {
      });
    }
    this.emit("stateChange", channelId, errorState);
  }
  // ─── FFmpeg Command Builder ───────────────────────────────────────────────
  /**
   * Build FFmpeg arguments array for streaming to UDP/RTP.
   *
   * When useConcat=true (default for production):
   *   Uses -f concat -safe 0 -stream_loop -1 -i <playlistPath>
   *   for seamless infinite looping of all episodes.
   *
   * When useConcat=false (for single-file preview/testing):
   *   Uses -re -i <filePath> for a single file.
   */
  buildFfmpegArgs(filePath, outputIp, outputPort, bitrateMbps, resolution, protocol, sourceIp, useConcat = false, loop = true, secondary, live = false, httpProxy, titleAssPath) {
    const resMap = {
      "1080p": "1920x1080",
      "720p": "1280x720",
      SD: "720x576"
    };
    const size = resMap[resolution] ?? "1920x1080";
    const bitrateK = Math.round(bitrateMbps * 1e3);
    const h264Level = resolution === "1080p" ? "4.0" : resolution === "720p" ? "3.1" : "3.0";
    const url = `udp://${outputIp}:${outputPort}`;
    const args = [];
    if (live) {
      args.push("-rw_timeout", "15000000");
      if (httpProxy) args.push("-http_proxy", httpProxy);
      args.push("-i", filePath);
    } else if (useConcat) {
      args.push("-re");
      args.push("-f", "concat", "-safe", "0");
      if (loop) {
        args.push("-stream_loop", "-1");
      }
      args.push("-i", filePath);
    } else {
      args.push("-re", "-i", filePath);
    }
    const logoPath = resolveChannelLogoPath();
    let titleOverlayPath = null;
    if (titleAssPath) {
      try {
        if (fs3.existsSync(titleAssPath)) titleOverlayPath = titleAssPath;
      } catch {
      }
    }
    if (logoPath || titleOverlayPath) {
      const [outWidth, outHeight] = size.split("x").map(Number);
      const margin = Math.max(8, Math.round(outWidth * 0.015));
      const logoX = margin + Math.round(outWidth * 0.02);
      const filters = [`[0:v]scale=${outWidth}:${outHeight}[vbase]`];
      let current = "vbase";
      if (logoPath) {
        args.push("-i", logoPath);
        const logoWidth = Math.max(48, Math.round(outWidth * 0.11));
        filters.push(`[1:v]scale=${logoWidth}:-1,format=rgba[logo]`);
        filters.push(
          `[${current}][logo]overlay=${logoX}:${margin}:eof_action=repeat:repeatlast=1[vlogo]`
        );
        current = "vlogo";
      }
      if (titleOverlayPath) {
        const escaped = titleOverlayPath.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'");
        filters.push(`[${current}]subtitles='${escaped}'[vout]`);
        current = "vout";
      }
      if (current !== "vout") {
        filters[filters.length - 1] = filters[filters.length - 1].replace("[vlogo]", "[vout]");
      }
      args.push("-filter_complex", filters.join(";"), "-map", "[vout]", "-map", "0:a:0?");
    }
    args.push(
      "-c:v",
      "libx264",
      // H.264 video codec
      "-pix_fmt",
      "yuv420p",
      // Pixel format for compatibility
      "-profile:v",
      "baseline",
      // H.264 baseline profile
      "-level:v",
      h264Level,
      // H.264 level matched to output resolution
      "-b:v",
      `${bitrateK}k`,
      // Video bitrate
      "-maxrate",
      `${Math.round(bitrateK * 1.2)}k`,
      // Max bitrate
      "-bufsize",
      `${bitrateK * 2}k`,
      // Buffer size
      "-s",
      size,
      // Resolution
      "-preset",
      "ultrafast",
      // Fastest encoding (sacrifice quality for speed)
      // Bound the encoder's thread pool. x264 otherwise sizes it for the whole
      // host (~1.5 cores × 32 here) per stream; measured on this box, 8 threads
      // keeps 5.45× realtime per stream versus 5.58× unbounded, so the cap costs
      // nothing and stops concurrent channels from oversubscribing the CPU.
      "-threads",
      "8",
      "-r",
      "25",
      // Output framerate (25 fps)
      "-g",
      "50",
      // GOP size (2 seconds at 25fps)
      "-c:a",
      "libmp3lame",
      // MP3 audio codec (better VLC compatibility)
      "-b:a",
      "128k",
      // Audio bitrate
      "-ar",
      "48000",
      // Audio sample rate
      "-f",
      "mpegts",
      // MPEG-TS container (SPTS)
      "-muxrate",
      `${bitrateK + 128}k`,
      // Mux rate for MPEG-TS
      "-fflags",
      "nobuffer"
      // Minimize buffering
    );
    if (sourceIp && sourceIp.trim() !== "") {
      args.push("-localaddr", sourceIp);
    }
    if (secondary && secondary.ip.trim() !== "") {
      const primaryUrl = `udp://${outputIp}:${outputPort}?pkt_size=1316`;
      const secondaryUrl = `udp://${secondary.ip}:${secondary.port}?pkt_size=1316`;
      if (!logoPath && !titleOverlayPath) args.push("-map", "0");
      args.push("-f", "tee", `[f=mpegts]${primaryUrl}|[f=mpegts]${secondaryUrl}`);
    } else {
      args.push("-pkt_size", "1316", url);
    }
    return args;
  }
  /**
   * Build human-readable FFmpeg command string (for display in UI).
   * Shows the single-file command for a given episode file path.
   */
  buildFfmpegCommand(filePath, outputIp, outputPort, bitrateMbps, resolution, protocol, sourceIp, live = false) {
    const args = this.buildFfmpegArgs(
      filePath,
      outputIp,
      outputPort,
      bitrateMbps,
      resolution,
      protocol,
      sourceIp,
      false,
      // single-file preview
      true,
      null,
      live
    );
    return "ffmpeg " + args.map((a) => a.includes(" ") ? `"${a}"` : a).join(" ");
  }
  // ─── Logging ──────────────────────────────────────────────────────────────
  async addLog(channelId, level, message) {
    const db = getDb();
    if (!db) return;
    try {
      await db.insert(streamLogs).values({ channelId, level, message });
    } catch {
    }
  }
};
var streamEngine = new StreamEngine();

// server/uploadPaths.ts
import { access, mkdir as mkdir2, readFile } from "fs/promises";
import { homedir } from "os";
import * as path5 from "path";
var UPLOAD_DIR_CONFIG = path5.join(homedir(), ".playout-upload-dir");
var UPLOAD_READY_MARKER = ".playout-upload-ready";
async function configuredUploadDir() {
  const envDir = process.env.PLAYOUT_UPLOAD_DIR?.trim();
  if (envDir) return envDir;
  try {
    const dir = (await readFile(UPLOAD_DIR_CONFIG, "utf8")).trim();
    return dir || null;
  } catch {
    return null;
  }
}
function channelFolderName(channelNumber) {
  return `channel-${channelNumber}`;
}
function channelUploadFolder(root, channelNumber) {
  return path5.join(root, channelFolderName(channelNumber));
}
async function ensureChannelUploadFolder(channelNumber) {
  const root = await configuredUploadDir();
  if (!root) return null;
  try {
    await access(path5.join(root, UPLOAD_READY_MARKER));
    const folder = channelUploadFolder(root, channelNumber);
    await mkdir2(folder, { recursive: true });
    return folder;
  } catch {
    return null;
  }
}

// server/uploadRoute.ts
function registerUploadRoute(app) {
  app.post("/api/upload", (req, res) => {
    handleUpload(req, res).catch((error) => {
      console.error("[Upload] Upload handler failed:", error);
      if (!res.headersSent) {
        res.status(500).json({ error: `Upload failed: ${error.message}` });
      }
    });
  });
}
async function handleUpload(req, res) {
  const channelId = Number(req.query.channelId);
  const filename = sanitizeFilename(String(req.query.filename ?? ""));
  if (!Number.isInteger(channelId) || channelId <= 0) {
    res.status(400).json({ error: "A valid channelId is required" });
    return;
  }
  if (!isVideoFile(filename)) {
    res.status(400).json({
      error: `Unsupported file type: ${path6.extname(filename) || "(no extension)"}`
    });
    return;
  }
  const db = getDb();
  if (!db) {
    res.status(500).json({ error: "Database not available" });
    return;
  }
  const [channel] = await db.select().from(channels).where(eq5(channels.id, channelId)).limit(1);
  if (!channel) {
    res.status(404).json({ error: "Channel not found" });
    return;
  }
  const configuredFolder = await configuredUploadDir();
  let folderPath;
  if (configuredFolder) {
    folderPath = channelUploadFolder(configuredFolder, channel.channelNumber);
    try {
      await access2(path6.join(configuredFolder, UPLOAD_READY_MARKER));
    } catch {
      res.status(503).json({
        error: `The NAS upload folder (${configuredFolder}) is not mounted or ready. Check the QNAP mount and upload again.`
      });
      return;
    }
  } else {
    folderPath = channel.folderPath?.trim() ?? "";
    if (!folderPath) {
      folderPath = path6.join(process.cwd(), "media", `channel-${channelId}`);
      await db.update(channels).set({ folderPath }).where(eq5(channels.id, channelId));
    }
  }
  try {
    await mkdir3(folderPath, { recursive: true });
  } catch (error) {
    const fallback = path6.join(process.cwd(), "media", `channel-${channelId}`);
    res.status(400).json({
      error: configuredFolder ? `Cannot write to the NAS folder for channel ${channel.channelNumber} (${folderPath}): ${error.message}` : `Cannot write to the folder of channel ${channel.channelNumber} (${folderPath}): ${error.message}. Set a writable folder path on the channel page (for example ${fallback}) and upload again.`
    });
    return;
  }
  const tempPath = path6.join(
    folderPath,
    `.upload-${Date.now()}-${Math.random().toString(36).slice(2)}${path6.extname(filename)}`
  );
  const destination = uniqueFilePath(folderPath, filename);
  try {
    await pipeline(req, createWriteStream(tempPath));
    await rename2(tempPath, destination);
  } catch (error) {
    await unlink(tempPath).catch(() => {
    });
    res.status(500).json({ error: `Upload failed: ${error.message}` });
    return;
  }
  try {
    const reference = await referenceRasterForChannel(channelId);
    const playable = await preparePlayableFile(destination, reference);
    if (playable.path !== destination) {
      await unlink(destination).catch(() => {
      });
    }
    const [last] = await db.select({ sortOrder: episodes.sortOrder }).from(episodes).where(eq5(episodes.channelId, channelId)).orderBy(desc(episodes.sortOrder)).limit(1);
    await db.insert(episodes).values({
      channelId,
      filename,
      filePath: playable.path,
      sortOrder: (last?.sortOrder ?? -1) + 1,
      durationSeconds: playable.durationSeconds
    });
    await streamEngine.addLog(
      channelId,
      "info",
      `Uploaded ${filename}${playable.transcoded ? " (converted for playout)" : ""}`
    );
    streamEngine.schedulePlaylistRefresh(channelId);
    res.json({
      success: true,
      filename,
      filePath: playable.path,
      durationSeconds: playable.durationSeconds,
      transcoded: playable.transcoded
    });
  } catch (error) {
    await unlink(destination).catch(() => {
    });
    res.status(400).json({ error: `Could not add ${filename}: ${error.message}` });
  }
}

// server/publicFolderRoute.ts
import { createWriteStream as createWriteStream3 } from "fs";
import { mkdir as mkdir5, rename as rename4, rm as rm3, stat as stat2, unlink as unlink2 } from "fs/promises";
import * as path8 from "path";
import { pipeline as pipeline3 } from "stream/promises";

// server/publicFolderStore.ts
import { createWriteStream as createWriteStream2 } from "fs";
import { access as access3, cp, mkdir as mkdir4, readdir, readFile as readFile2, rename as rename3, rm as rm2, stat, writeFile } from "fs/promises";
import * as path7 from "path";
import { pipeline as pipeline2 } from "stream/promises";
import { timingSafeEqual } from "crypto";
var PUBLIC_FOLDER_NAME = "Public";
var PublicFolderError = class extends Error {
  statusCode;
  constructor(message, statusCode = 503) {
    super(message);
    this.statusCode = statusCode;
  }
};
function safeEqual(a, b) {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
function publicCredentials() {
  return {
    user: process.env.PLAYOUT_PUBLIC_USER?.trim() || "admin",
    password: process.env.PLAYOUT_PUBLIC_PASSWORD || "admin@123"
  };
}
function isPublicAuthAuthorized(req) {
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
function requirePublicAuth(req, res, next) {
  if (isPublicAuthAuthorized(req)) {
    next();
    return;
  }
  res.setHeader("WWW-Authenticate", 'Basic realm="Playout Public NAS", charset="UTF-8"');
  res.status(401).type("text/plain").send("Authentication required");
}
async function resolvePublicRoot() {
  const override = process.env.PLAYOUT_PUBLIC_DIR?.trim();
  if (override) {
    await mkdir4(override, { recursive: true });
    return override;
  }
  const configuredRoot = await configuredUploadDir();
  if (configuredRoot) {
    try {
      await access3(path7.join(configuredRoot, UPLOAD_READY_MARKER));
    } catch {
      throw new PublicFolderError(
        `Public folder is unavailable: the NAS upload folder (${configuredRoot}) is not mounted or ready`
      );
    }
    const publicRoot = path7.join(configuredRoot, PUBLIC_FOLDER_NAME);
    await mkdir4(publicRoot, { recursive: true });
    return publicRoot;
  }
  const localRoot = path7.join(process.cwd(), "media", PUBLIC_FOLDER_NAME);
  await mkdir4(localRoot, { recursive: true });
  return localRoot;
}
function normalizeRelative(input) {
  if (typeof input !== "string") return "";
  const raw = input.replace(/\\/g, "/").trim();
  if (!raw || raw === "/" || raw === ".") return "";
  const segments = raw.split("/").filter((segment) => segment.length > 0);
  if (segments.some((segment) => segment === "." || segment === ".." || segment.startsWith("."))) {
    return null;
  }
  return segments.join("/");
}
function resolveWithin(root, relative) {
  const absoluteRoot = path7.resolve(root);
  const target = path7.resolve(absoluteRoot, relative);
  if (target === absoluteRoot) return target;
  return target.startsWith(absoluteRoot + path7.sep) ? target : null;
}
function sanitizeEntryName(input) {
  const base = path7.basename(input).replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "_").trim().replace(/^\.+/, "");
  if (!base || base === "." || base === "..") return null;
  return base.slice(0, 240);
}
async function uniqueDestination(dir, filename) {
  const ext = path7.extname(filename);
  const stem = path7.basename(filename, ext);
  let candidate = path7.join(dir, filename);
  for (let i = 1; ; i++) {
    try {
      await access3(candidate);
      candidate = path7.join(dir, `${stem}-${i}${ext}`);
    } catch {
      return candidate;
    }
  }
}
async function listPublicItems(root, relative) {
  const directory = resolveWithin(root, relative);
  if (!directory) throw new PublicFolderError("Invalid path", 400);
  const dirents = await readdir(directory, { withFileTypes: true });
  const items = [];
  for (const dirent of dirents) {
    if (dirent.name.startsWith(".")) continue;
    if (!dirent.isDirectory() && !dirent.isFile()) continue;
    const fullPath = path7.join(directory, dirent.name);
    try {
      const info = await stat(fullPath);
      items.push({
        name: dirent.name,
        relative: relative ? `${relative}/${dirent.name}` : dirent.name,
        isDir: info.isDirectory(),
        size: Number(info.size),
        mtimeMs: Number(info.mtimeMs)
      });
    } catch {
    }
  }
  items.sort(
    (a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name, void 0, { numeric: true, sensitivity: "base" })
  );
  return items;
}
function requiredRelative(input, message = "Invalid path") {
  const relative = normalizeRelative(input);
  if (relative === null) throw new PublicFolderError(message, 400);
  return relative;
}
function errorCode(error) {
  return error?.code;
}
async function statOrNull(target) {
  try {
    return await stat(target);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
}
async function getPublicItem(relativeInput) {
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
async function listPublicDirectory(relativeInput) {
  const item = await getPublicItem(relativeInput);
  if (!item.info.isDirectory()) throw new PublicFolderError("Folder not found", 404);
  const items = await listPublicItems(item.root, item.relative);
  return { root: item.root, relative: item.relative, items, mtimeMs: Number(item.info.mtimeMs) };
}
async function createPublicFolder(parentInput, rawName) {
  const root = await resolvePublicRoot();
  const parentRelative = requiredRelative(parentInput, "Invalid folder path");
  const name = sanitizeEntryName(typeof rawName === "string" ? rawName : "");
  if (!name) throw new PublicFolderError("A valid folder name is required", 400);
  const parent = resolveWithin(root, parentRelative);
  if (!parent) throw new PublicFolderError("Invalid folder path", 400);
  const parentInfo = await statOrNull(parent);
  if (!parentInfo?.isDirectory()) throw new PublicFolderError("Parent folder not found", 404);
  const target = path7.join(parent, name);
  try {
    await mkdir4(target);
  } catch (error) {
    if (errorCode(error) === "EEXIST") throw new PublicFolderError(`"${name}" already exists`, 409);
    throw error;
  }
  return { success: true, name, path: parentRelative ? `${parentRelative}/${name}` : name };
}
async function deletePublicItem(relativeInput) {
  const root = await resolvePublicRoot();
  const relative = requiredRelative(relativeInput, "Invalid item path");
  if (!relative) throw new PublicFolderError("An item path is required", 400);
  const target = resolveWithin(root, relative);
  if (!target || target === path7.resolve(root)) throw new PublicFolderError("Invalid item path", 400);
  const info = await statOrNull(target);
  if (!info) throw new PublicFolderError("Item not found", 404);
  if (!info.isFile() && !info.isDirectory()) {
    throw new PublicFolderError("Only files and folders can be deleted", 400);
  }
  await rm2(target, { recursive: info.isDirectory(), force: false });
  return { success: true, path: relative };
}
async function uploadPublicFile(parentInput, rawFilename, input) {
  const root = await resolvePublicRoot();
  const relative = requiredRelative(parentInput, "Invalid folder path");
  const filename = sanitizeEntryName(typeof rawFilename === "string" ? rawFilename : "");
  if (!filename) throw new PublicFolderError("A valid filename is required", 400);
  const directory = resolveWithin(root, relative);
  if (!directory) throw new PublicFolderError("Invalid folder path", 400);
  const info = await statOrNull(directory);
  if (!info?.isDirectory()) throw new PublicFolderError("Target folder not found", 404);
  const destination = await uniqueDestination(directory, filename);
  const tempPath = path7.join(directory, `.upload-${Date.now()}-${Math.random().toString(36).slice(2)}.part`);
  try {
    await pipeline2(input, createWriteStream2(tempPath));
    await rename3(tempPath, destination);
  } catch (error) {
    await rm2(tempPath, { force: true }).catch(() => {
    });
    throw new PublicFolderError(`Upload failed: ${error.message}`, 500);
  }
  const saved = await stat(destination);
  const savedName = path7.basename(destination);
  return {
    success: true,
    filename: savedName,
    path: relative ? `${relative}/${savedName}` : savedName,
    size: saved.size
  };
}
async function prepareExactFileTarget(relativeInput, overwrite) {
  const root = await resolvePublicRoot();
  const relative = requiredRelative(relativeInput, "Invalid file path");
  if (!relative) throw new PublicFolderError("A file path is required", 400);
  const target = resolveWithin(root, relative);
  if (!target) throw new PublicFolderError("Invalid file path", 400);
  const parent = path7.dirname(target);
  const parentInfo = await statOrNull(parent);
  if (!parentInfo?.isDirectory()) throw new PublicFolderError("Destination folder not found", 409);
  const existing = await statOrNull(target);
  if (existing && !existing.isFile()) throw new PublicFolderError("Destination is a folder", 409);
  if (existing && !overwrite) throw new PublicFolderError("File already exists", 409);
  return { root, relative, target, parent, existed: Boolean(existing) };
}
async function writePublicFile(relativeInput, input, overwrite = true) {
  const { relative, target, parent, existed } = await prepareExactFileTarget(relativeInput, overwrite);
  const tempPath = path7.join(parent, `.upload-${Date.now()}-${Math.random().toString(36).slice(2)}.part`);
  try {
    await pipeline2(input, createWriteStream2(tempPath));
    await rename3(tempPath, target);
  } catch (error) {
    await rm2(tempPath, { force: true }).catch(() => {
    });
    throw new PublicFolderError(`Upload failed: ${error.message}`, 500);
  }
  const saved = await stat(target);
  return {
    success: true,
    filename: path7.basename(target),
    path: relative,
    size: saved.size,
    overwritten: existed
  };
}
async function writePublicBuffer(relativeInput, buffer, overwrite = true) {
  const { relative, target, parent, existed } = await prepareExactFileTarget(relativeInput, overwrite);
  const tempPath = path7.join(parent, `.upload-${Date.now()}-${Math.random().toString(36).slice(2)}.part`);
  try {
    await writeFile(tempPath, buffer);
    await rename3(tempPath, target);
  } catch (error) {
    await rm2(tempPath, { force: true }).catch(() => {
    });
    throw error;
  }
  return {
    success: true,
    filename: path7.basename(target),
    path: relative,
    size: buffer.length,
    overwritten: existed
  };
}
async function readPublicFileBuffer(relativeInput, maxBytes) {
  const item = await getPublicItem(relativeInput);
  if (!item.relative) throw new PublicFolderError("A file path is required", 400);
  if (!item.info.isFile()) throw new PublicFolderError("Not a file", 400);
  if (item.info.size > maxBytes) {
    throw new PublicFolderError(
      `File is too large to read through this tool (${item.info.size} bytes; limit ${maxBytes} bytes). Use the API or WebDAV to download it.`,
      413
    );
  }
  const buffer = await readFile2(item.absolute);
  return { ...item, buffer };
}
async function prepareDestination(source, destinationInput, overwrite) {
  const destinationRelative2 = requiredRelative(destinationInput, "Invalid destination path");
  if (!destinationRelative2) throw new PublicFolderError("A destination path is required", 400);
  const destination = resolveWithin(source.root, destinationRelative2);
  if (!destination) throw new PublicFolderError("Invalid destination path", 400);
  if (destination === path7.resolve(source.root)) {
    throw new PublicFolderError("Invalid destination path", 400);
  }
  if (destination === source.absolute) {
    return { destinationRelative: destinationRelative2, destination, samePath: true, existed: true };
  }
  if (source.info.isDirectory() && destination.startsWith(source.absolute + path7.sep)) {
    throw new PublicFolderError("Cannot move or copy a folder into itself", 400);
  }
  const destinationParent = path7.dirname(destination);
  const parentInfo = await statOrNull(destinationParent);
  if (!parentInfo?.isDirectory()) throw new PublicFolderError("Destination folder not found", 409);
  const existing = await statOrNull(destination);
  if (existing && !overwrite) throw new PublicFolderError("Destination already exists", 409);
  if (existing) await rm2(destination, { recursive: existing.isDirectory(), force: false });
  return { destinationRelative: destinationRelative2, destination, samePath: false, existed: Boolean(existing) };
}
async function movePublicItem(fromInput, toInput, overwrite = true) {
  const source = await getPublicItem(fromInput);
  if (!source.relative) throw new PublicFolderError("A source path is required", 400);
  const dest = await prepareDestination(source, toInput, overwrite);
  if (!dest.samePath) await rename3(source.absolute, dest.destination);
  return {
    success: true,
    from: source.relative,
    to: dest.destinationRelative,
    overwritten: dest.existed && !dest.samePath
  };
}
async function copyPublicItem(fromInput, toInput, overwrite = true) {
  const source = await getPublicItem(fromInput);
  if (!source.relative) throw new PublicFolderError("A source path is required", 400);
  const dest = await prepareDestination(source, toInput, overwrite);
  if (!dest.samePath) {
    await cp(source.absolute, dest.destination, {
      recursive: source.info.isDirectory(),
      force: false,
      errorOnExist: true,
      preserveTimestamps: true
    });
  }
  return {
    success: true,
    from: source.relative,
    to: dest.destinationRelative,
    overwritten: dest.existed && !dest.samePath
  };
}

// server/publicFolderRoute.ts
function escapeHtml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function formatSize(bytes) {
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
function formatDate(time) {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    }).format(new Date(time));
  } catch {
    return "";
  }
}
function folderHref(relative) {
  return relative ? `/public/?path=${encodeURIComponent(relative)}` : "/public/";
}
function fileHref(relative, download = false) {
  const query = new URLSearchParams({ path: relative });
  if (download) query.set("download", "1");
  return `/public/file?${query.toString()}`;
}
function shapeIcon(isDir) {
  return isDir ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2h8l4 4v16H6z"/><path d="M14 2v4h4"/></svg>';
}
function renderDirectoryPage(root, relative, items) {
  const segments = relative ? relative.split("/") : [];
  const breadcrumbs = [`<a href="/public/">Public</a>`];
  let accumulated = "";
  for (const segment of segments) {
    accumulated = accumulated ? `${accumulated}/${segment}` : segment;
    breadcrumbs.push(`<span class="sep">/</span><a href="${folderHref(accumulated)}">${escapeHtml(segment)}</a>`);
  }
  const rows = items.map((item) => {
    const href = item.isDir ? folderHref(item.relative) : fileHref(item.relative);
    const deleteButton = `<button type="button" class="button danger delete-button" data-path="${escapeHtml(item.relative)}" data-name="${escapeHtml(item.name)}" data-dir="${item.isDir ? "1" : "0"}">Delete</button>`;
    const action = item.isDir ? `<a class="button" href="${href}">Open</a>${deleteButton}` : `<a class="button" href="${href}">Open</a><a class="button secondary" href="${fileHref(item.relative, true)}">Download</a>${deleteButton}`;
    const meta = item.isDir ? "Folder" : `${formatSize(item.size)} \xB7 ${formatDate(item.mtimeMs)}`;
    return `<div class="row">
        <div class="file-icon ${item.isDir ? "folder" : "file"}">${shapeIcon(item.isDir)}</div>
        <div class="file-main">
          <a class="name" href="${href}" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</a>
          <div class="meta">${escapeHtml(meta)}</div>
        </div>
        <div class="actions">${action}</div>
      </div>`;
  }).join("\n");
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
          <p>Password-protected share \xB7 ${escapeHtml(root)}</p>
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
    <div class="foot">Playout Public Share \xB7 only the Public folder is exposed here<br>WebDAV folder: <code>/public/dav/</code> \xB7 REST API: <code>/public/api/files</code> \xB7 MCP: <code>/public/mcp</code></div>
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
              setStatus("Uploading " + file.name + " \u2014 " + percent + "%");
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
            setStatus("Uploading " + file.name + " (" + (completed + 1) + "/" + files.length + ")\u2026");
            await uploadOne(file);
            completed++;
          }
          progressBar.style.width = "100%";
          setStatus("Upload complete. Refreshing\u2026");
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
          setStatus("Folder created. Refreshing\u2026");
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
          setStatus("Deleting " + name + "\u2026");
          try {
            await requestJson("/public/item?path=" + encodeURIComponent(targetPath), "DELETE");
            setStatus("Deleted. Refreshing\u2026");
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
            setStatus("Uploading " + files[i].name + " (" + (i + 1) + "/" + files.length + ")\u2026");
            await uploadOne(files[i]);
          }
          progressBar.style.width = "100%";
          setStatus("Upload complete. Refreshing\u2026");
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
function wrapAsync(handler) {
  return (req, res, next) => {
    handler(req, res).catch((error) => {
      if (res.headersSent) {
        next(error);
        return;
      }
      console.error("[PublicFolder] Request failed:", error);
      const code = error?.code;
      const status = error instanceof PublicFolderError ? error.statusCode : code === "ENOENT" ? 404 : code === "EACCES" || code === "EROFS" ? 503 : 500;
      const message = error instanceof PublicFolderError ? error.message : error.message || "Public folder is unavailable";
      res.status(status).type("text/plain").send(message);
    });
  };
}
function registerPublicFolderRoute(app) {
  app.use("/public", requirePublicAuth);
  app.use("/public", (req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (!req.originalUrl.split("?")[0].startsWith("/public/buffy-terminal")) {
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; media-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
      );
    }
    next();
  });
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
      info = await stat2(directory);
    } catch (error) {
      if (error.code === "ENOENT") info = null;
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
        info = await stat2(target);
      } catch (error) {
        if (error.code === "ENOENT") info = null;
        else throw error;
      }
      if (!info?.isFile()) {
        res.status(404).type("text/plain").send("File not found");
        return;
      }
      res.setHeader("Cache-Control", "private, max-age=0, must-revalidate");
      if (req.query.download === "1") {
        res.download(target, path8.basename(target), (error) => {
          if (error && !res.headersSent) res.status(404).type("text/plain").send("File not found");
        });
      } else {
        res.sendFile(target, { dotfiles: "deny" }, (error) => {
          if (error && !res.headersSent) res.status(404).type("text/plain").send("File not found");
        });
      }
    })
  );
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
        info = await stat2(directory);
      } catch (error) {
        if (error.code === "ENOENT") info = null;
        else throw error;
      }
      if (!info?.isDirectory()) {
        res.status(404).json({ error: "Target folder not found" });
        return;
      }
      const destination = await uniqueDestination(directory, filename);
      const tempPath = path8.join(
        directory,
        `.upload-${Date.now()}-${Math.random().toString(36).slice(2)}.part`
      );
      try {
        await pipeline3(req, createWriteStream3(tempPath));
        await rename4(tempPath, destination);
      } catch (error) {
        await unlink2(tempPath).catch(() => {
        });
        res.status(500).json({ error: `Upload failed: ${error.message}` });
        return;
      }
      const saved = await stat2(destination);
      const savedName = path8.basename(destination);
      res.json({
        success: true,
        filename: savedName,
        path: relative ? `${relative}/${savedName}` : savedName,
        size: saved.size
      });
    })
  );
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
        parentInfo = await stat2(parent);
      } catch (error) {
        if (error.code === "ENOENT") parentInfo = null;
        else throw error;
      }
      if (!parentInfo?.isDirectory()) {
        res.status(404).json({ error: "Parent folder not found" });
        return;
      }
      const target = path8.join(parent, name);
      try {
        await mkdir5(target);
      } catch (error) {
        if (error.code === "EEXIST") {
          res.status(409).json({ error: `"${name}" already exists` });
          return;
        }
        throw error;
      }
      res.json({ success: true, name, path: relative ? `${relative}/${name}` : name });
    })
  );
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
      if (!target || target === path8.resolve(root)) {
        res.status(400).json({ error: "Invalid item path" });
        return;
      }
      let info;
      try {
        info = await stat2(target);
      } catch (error) {
        if (error.code === "ENOENT") {
          res.status(404).json({ error: "Item not found" });
          return;
        }
        throw error;
      }
      if (!info.isFile() && !info.isDirectory()) {
        res.status(400).json({ error: "Only files and folders can be deleted" });
        return;
      }
      await rm3(target, { recursive: info.isDirectory(), force: false });
      res.json({ success: true, path: relative });
    })
  );
}

// server/publicApiRoute.ts
function jsonError(res, error) {
  const code = error?.code;
  const status = error instanceof PublicFolderError ? error.statusCode : code === "ENOENT" ? 404 : code === "EACCES" || code === "EROFS" ? 503 : 500;
  const message = error instanceof PublicFolderError ? error.message : error?.message || "Public folder request failed";
  res.status(status).json({ success: false, error: message });
}
function wrapJson(handler) {
  return (req, res, _next) => {
    handler(req, res).catch((error) => {
      console.error("[PublicAPI] Request failed:", error);
      if (res.headersSent) return;
      jsonError(res, error);
    });
  };
}
function publicUrlFor(item) {
  if (item.isDir) {
    return `/public/?${new URLSearchParams({ path: item.relative }).toString()}`;
  }
  return `/public/file?${new URLSearchParams({ path: item.relative }).toString()}`;
}
function apiUrlFor(item) {
  if (item.isDir) {
    return `/public/api/files?${new URLSearchParams({ path: item.relative }).toString()}`;
  }
  return `/public/api/file?${new URLSearchParams({ path: item.relative }).toString()}`;
}
function serializeItem(item) {
  return {
    name: item.name,
    path: item.relative,
    type: item.isDir ? "folder" : "file",
    isDirectory: item.isDir,
    size: item.size,
    modifiedAt: new Date(item.mtimeMs).toISOString(),
    publicUrl: publicUrlFor(item),
    apiUrl: apiUrlFor(item)
  };
}
function registerPublicApiRoute(app) {
  app.get(
    "/public/api/files",
    wrapJson(async (req, res) => {
      const listing = await listPublicDirectory(req.query.path);
      res.json({
        success: true,
        path: listing.relative,
        count: listing.items.length,
        items: listing.items.map(serializeItem)
      });
    })
  );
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
          apiUrl: apiUrlFor({ isDir, relative: item.relative })
        }
      });
    })
  );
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
  app.post(
    "/public/api/upload",
    wrapJson(async (req, res) => {
      const result = await uploadPublicFile(req.query.path, req.query.filename, req);
      res.json(result);
    })
  );
  app.put(
    "/public/api/file",
    wrapJson(async (req, res) => {
      const overwrite = req.query.overwrite !== "0" && req.query.overwrite !== "false";
      const result = await writePublicFile(req.query.path, req, overwrite);
      res.status(result.overwritten ? 200 : 201).json(result);
    })
  );
  app.delete(
    "/public/api/item",
    wrapJson(async (req, res) => {
      const result = await deletePublicItem(req.query.path);
      res.json(result);
    })
  );
  app.post(
    "/public/api/folder",
    wrapJson(async (req, res) => {
      const result = await createPublicFolder(req.query.path, req.query.name);
      res.json(result);
    })
  );
  app.post(
    "/public/api/move",
    wrapJson(async (req, res) => {
      const overwrite = req.query.overwrite !== "0" && req.query.overwrite !== "false";
      const result = await movePublicItem(req.query.from, req.query.to, overwrite);
      res.json(result);
    })
  );
  app.post(
    "/public/api/copy",
    wrapJson(async (req, res) => {
      const overwrite = req.query.overwrite !== "0" && req.query.overwrite !== "false";
      const result = await copyPublicItem(req.query.from, req.query.to, overwrite);
      res.json(result);
    })
  );
}

// server/publicMcpRoute.ts
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
function jsonText(data) {
  return {
    content: [
      {
        type: "text",
        text: typeof data === "string" ? data : JSON.stringify(data, null, 2)
      }
    ]
  };
}
function toolError(error) {
  const message = error instanceof PublicFolderError ? error.message : error?.message || "Public folder request failed";
  return {
    isError: true,
    content: [{ type: "text", text: message }]
  };
}
function publicFileUrl(relative) {
  return `/public/file?${new URLSearchParams({ path: relative }).toString()}`;
}
function publicFolderUrl(relative) {
  return `/public/?${new URLSearchParams({ path: relative }).toString()}`;
}
function apiFileUrl(relative) {
  return `/public/api/file?${new URLSearchParams({ path: relative }).toString()}`;
}
function createPublicMcpServer() {
  const server = new McpServer({ name: "playout-public-nas", version: "1.0.0" });
  server.registerTool(
    "list_directory",
    {
      title: "List Public NAS folder",
      description: "List files and folders inside the Public NAS folder. Path is relative to Public; leave empty for the root.",
      inputSchema: {
        path: z.string().optional().describe("Relative folder path, e.g. 'clips' or '' for root")
      },
      annotations: { readOnlyHint: true }
    },
    async ({ path: relativePath }) => {
      try {
        const listing = await listPublicDirectory(relativePath ?? "");
        return jsonText({
          path: listing.relative,
          count: listing.items.length,
          items: listing.items.map((item) => ({
            name: item.name,
            path: item.relative,
            type: item.isDir ? "folder" : "file",
            size: item.size,
            modifiedAt: new Date(item.mtimeMs).toISOString(),
            publicUrl: item.isDir ? publicFolderUrl(item.relative) : publicFileUrl(item.relative),
            apiUrl: item.isDir ? `/public/api/files?path=${encodeURIComponent(item.relative)}` : apiFileUrl(item.relative)
          }))
        });
      } catch (error) {
        return toolError(error);
      }
    }
  );
  server.registerTool(
    "get_item_info",
    {
      title: "Get Public NAS item info",
      description: "Get metadata for one file or folder inside the Public NAS folder.",
      inputSchema: {
        path: z.string().describe("Relative path inside Public, e.g. 'clips/video.mp4'")
      },
      annotations: { readOnlyHint: true }
    },
    async ({ path: relativePath }) => {
      try {
        const item = await getPublicItem(relativePath);
        const isDir = item.info.isDirectory();
        return jsonText({
          name: item.relative ? item.relative.split("/").pop() : "Public",
          path: item.relative,
          type: isDir ? "folder" : "file",
          size: Number(item.info.size),
          modifiedAt: new Date(Number(item.info.mtimeMs)).toISOString(),
          publicUrl: isDir ? publicFolderUrl(item.relative) : publicFileUrl(item.relative),
          apiUrl: isDir ? `/public/api/files?path=${encodeURIComponent(item.relative)}` : apiFileUrl(item.relative)
        });
      } catch (error) {
        return toolError(error);
      }
    }
  );
  server.registerTool(
    "read_file",
    {
      title: "Read Public NAS file",
      description: "Read a file from the Public NAS folder as UTF-8 text or base64. Intended for small files; use the REST API or WebDAV for large media.",
      inputSchema: {
        path: z.string().describe("Relative file path inside Public"),
        encoding: z.enum(["text", "base64"]).optional().describe("How to return the bytes (default text)"),
        max_bytes: z.number().int().min(1).max(2e7).optional().describe("Safety limit in bytes (default 1000000, max 20000000)")
      },
      annotations: { readOnlyHint: true }
    },
    async ({ path: relativePath, encoding, max_bytes }) => {
      try {
        const chosenEncoding = encoding ?? "text";
        const limit = max_bytes ?? 1e6;
        const file = await readPublicFileBuffer(relativePath, limit);
        return jsonText({
          path: file.relative,
          size: file.buffer.length,
          encoding: chosenEncoding,
          content: chosenEncoding === "base64" ? file.buffer.toString("base64") : file.buffer.toString("utf8"),
          publicUrl: publicFileUrl(file.relative)
        });
      } catch (error) {
        return toolError(error);
      }
    }
  );
  server.registerTool(
    "write_file",
    {
      title: "Write Public NAS file",
      description: "Create or overwrite a file inside the Public NAS folder using text or base64 content. The parent folder must already exist.",
      inputSchema: {
        path: z.string().describe("Relative file path inside Public, e.g. 'notes/info.txt'"),
        content: z.string().describe("File content"),
        encoding: z.enum(["text", "base64"]).optional().describe("How content is encoded (default text)"),
        overwrite: z.boolean().optional().describe("Overwrite an existing file (default true)")
      },
      annotations: { destructiveHint: true }
    },
    async ({ path: relativePath, content, encoding, overwrite }) => {
      try {
        const buffer = Buffer.from(content, encoding === "base64" ? "base64" : "utf8");
        const result = await writePublicBuffer(relativePath, buffer, overwrite ?? true);
        return jsonText({
          ...result,
          publicUrl: publicFileUrl(result.path),
          apiUrl: apiFileUrl(result.path)
        });
      } catch (error) {
        return toolError(error);
      }
    }
  );
  server.registerTool(
    "create_folder",
    {
      title: "Create Public NAS folder",
      description: "Create a folder inside the Public NAS folder. The parent folder must already exist; use 'clips/2026' style relative paths.",
      inputSchema: {
        path: z.string().describe("Relative new folder path inside Public, e.g. 'clips' or 'clips/2026'")
      },
      annotations: { destructiveHint: false }
    },
    async ({ path: relativePath }) => {
      try {
        const normalized = normalizeRelative(relativePath);
        if (normalized === null) throw new PublicFolderError("Invalid folder path", 400);
        if (!normalized) throw new PublicFolderError("A folder path is required", 400);
        const segments = normalized.split("/");
        const name = segments.pop();
        const parent = segments.join("/");
        const result = await createPublicFolder(parent, name);
        return jsonText({ ...result, publicUrl: publicFolderUrl(result.path) });
      } catch (error) {
        return toolError(error);
      }
    }
  );
  server.registerTool(
    "delete_item",
    {
      title: "Delete Public NAS file or folder",
      description: "Delete a file or folder inside the Public NAS folder. Deleting a folder removes everything inside it recursively.",
      inputSchema: {
        path: z.string().describe("Relative path inside Public to delete")
      },
      annotations: { destructiveHint: true }
    },
    async ({ path: relativePath }) => {
      try {
        return jsonText(await deletePublicItem(relativePath));
      } catch (error) {
        return toolError(error);
      }
    }
  );
  server.registerTool(
    "move_item",
    {
      title: "Move or rename Public NAS item",
      description: "Move or rename a file or folder inside the Public NAS folder.",
      inputSchema: {
        from: z.string().describe("Current relative path inside Public"),
        to: z.string().describe("New relative path inside Public"),
        overwrite: z.boolean().optional().describe("Overwrite an existing destination (default true)")
      },
      annotations: { destructiveHint: true }
    },
    async ({ from, to, overwrite }) => {
      try {
        return jsonText(await movePublicItem(from, to, overwrite ?? true));
      } catch (error) {
        return toolError(error);
      }
    }
  );
  server.registerTool(
    "copy_item",
    {
      title: "Copy Public NAS item",
      description: "Copy a file or folder inside the Public NAS folder.",
      inputSchema: {
        from: z.string().describe("Source relative path inside Public"),
        to: z.string().describe("Destination relative path inside Public"),
        overwrite: z.boolean().optional().describe("Overwrite an existing destination (default true)")
      },
      annotations: { destructiveHint: true }
    },
    async ({ from, to, overwrite }) => {
      try {
        return jsonText(await copyPublicItem(from, to, overwrite ?? true));
      } catch (error) {
        return toolError(error);
      }
    }
  );
  return server;
}
function sendMethodNotAllowed(_req, res) {
  res.setHeader("Allow", "POST");
  res.status(405).json({
    jsonrpc: "2.0",
    error: { code: -32e3, message: "Method not allowed. Use POST with Streamable HTTP MCP." },
    id: null
  });
}
function registerPublicMcpRoute(app) {
  app.post("/public/mcp", async (req, res) => {
    const server = createPublicMcpServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: void 0,
      enableJsonResponse: true
    });
    const cleanup = () => {
      void transport.close().catch(() => {
      });
      void server.close().catch(() => {
      });
    };
    res.on("close", cleanup);
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error("[PublicMCP] Request failed:", error);
      cleanup();
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: error?.message || "Internal MCP error" },
          id: null
        });
      }
    }
  });
  app.get("/public/mcp", sendMethodNotAllowed);
  app.delete("/public/mcp", sendMethodNotAllowed);
}

// server/publicWebDavRoute.ts
import { randomUUID } from "crypto";
import * as path9 from "path";
var DAV_PREFIX = "/public/dav";
var ALLOWED_METHODS = "OPTIONS, GET, HEAD, PUT, DELETE, MKCOL, PROPFIND, PROPPATCH, MOVE, COPY, LOCK, UNLOCK";
function escapeXml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function hrefFor(relative, isDir) {
  const encoded = relative ? relative.split("/").map((segment) => encodeURIComponent(segment)).join("/") : "";
  if (!encoded) return `${DAV_PREFIX}/`;
  return `${DAV_PREFIX}/${encoded}${isDir ? "/" : ""}`;
}
function mimeTypeFor(filename) {
  const ext = path9.extname(filename).toLowerCase();
  const types = {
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
    ".zip": "application/zip"
  };
  return types[ext] || "application/octet-stream";
}
function requestRelative(req) {
  const rawPath = req.path || "/";
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  return normalizeRelative(decoded);
}
function destinationRelative(req) {
  const header = req.headers.destination;
  if (typeof header !== "string" || !header.trim()) return null;
  let pathname;
  try {
    pathname = new URL(header, "http://localhost").pathname;
  } catch {
    return null;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  if (decoded !== DAV_PREFIX && !decoded.startsWith(`${DAV_PREFIX}/`)) return null;
  return normalizeRelative(decoded.slice(DAV_PREFIX.length));
}
function entryXml(entry, index) {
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
function multiStatusXml(entries) {
  return `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
${entries.map((entry, index) => entryXml(entry, index)).join("\n")}
</D:multistatus>
`;
}
function lockXml(token, relative, isDir) {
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
function sendDavError(res, error) {
  if (res.headersSent) return;
  const code = error?.code;
  const status = error instanceof PublicFolderError ? error.statusCode : code === "ENOENT" ? 404 : code === "EACCES" || code === "EROFS" ? 503 : 500;
  const message = error instanceof PublicFolderError ? error.message : error?.message || "Public folder request failed";
  res.status(status).type("text/plain").send(message);
}
function wrapDav(handler) {
  return (req, res, _next) => {
    handler(req, res).catch((error) => {
      console.error(`[PublicWebDAV] ${req.method} failed:`, error);
      sendDavError(res, error);
    });
  };
}
function registerPublicWebDavRoute(app) {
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
        const entries = [
          {
            relative: target.relative,
            name: target.relative ? path9.posix.basename(target.relative) : "Public",
            isDir,
            size: Number(target.info.size),
            mtimeMs: Number(target.info.mtimeMs)
          }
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
              mtimeMs: item.mtimeMs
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
        const parent = path9.posix.dirname(relative);
        const name = path9.posix.basename(relative);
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
        const result = method === "MOVE" ? await movePublicItem(sourceRelative, destRelative, overwrite) : await copyPublicItem(sourceRelative, destRelative, overwrite);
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

// server/publicTerminalProxy.ts
import crypto from "crypto";
import { mkdir as mkdir6, writeFile as writeFile2 } from "fs/promises";
import http2 from "http";
import net2 from "net";
import * as path10 from "path";

// server/buffyTerminalAttachScript.ts
var BUFFY_TERMINAL_ATTACH_SCRIPT = `(function () {
  "use strict";
  var BASE_PATH = "/public/buffy-terminal";
  var BASE_URL = window.location.protocol + "//" + window.location.host + BASE_PATH;
  var NativeWebSocket = window.WebSocket;
  var terminalSocket = null;

  // Capture ttyd's WebSocket before the bundled app opens it, so we can send
  // ttyd INPUT frames (type byte 0x30 + UTF-8 bytes) for uploaded file paths.
  function WrappedWebSocket(url, protocols, options) {
    var socket;
    if (arguments.length > 2) socket = new NativeWebSocket(url, protocols, options);
    else if (arguments.length === 2) socket = new NativeWebSocket(url, protocols);
    else socket = new NativeWebSocket(url);
    try {
      if (String(url).indexOf(BASE_PATH + "/ws") !== -1) {
        terminalSocket = socket;
        socket.addEventListener("close", function () {
          if (terminalSocket === socket) terminalSocket = null;
        });
      }
    } catch (error) {}
    return socket;
  }
  WrappedWebSocket.prototype = NativeWebSocket.prototype;
  ["CONNECTING", "OPEN", "CLOSING", "CLOSED"].forEach(function (name) {
    try {
      Object.defineProperty(WrappedWebSocket, name, { value: NativeWebSocket[name], enumerable: true });
    } catch (error) {}
  });
  try {
    Object.defineProperty(WrappedWebSocket, "name", { value: "WebSocket" });
  } catch (error) {}
  window.WebSocket = WrappedWebSocket;

  function focusTerminal() {
    var textarea = document.querySelector(".xterm-helper-textarea");
    if (textarea) {
      try { textarea.focus(); } catch (error) {}
    }
  }

  function sendToTerminal(text) {
    if (!text) return false;
    var bytes = new TextEncoder().encode(text);
    var frame = new Uint8Array(bytes.length + 1);
    frame[0] = 0x30; // ttyd message type "0" (INPUT)
    frame.set(bytes, 1);
    var attempts = 0;
    function trySend() {
      if (!terminalSocket || terminalSocket.readyState === 1) {
        if (terminalSocket) {
          terminalSocket.send(frame);
          focusTerminal();
          return;
        }
      }
      attempts += 1;
      if (attempts < 200) window.setTimeout(trySend, 50);
    }
    trySend();
    return true;
  }

  function setStatus(message, isError) {
    var node = document.getElementById("buffy-attach-status");
    if (!node) return;
    node.textContent = message;
    node.style.color = isError ? "#ff9c9c" : "#dbe6ff";
  }

  function bootUi() {
    if (document.getElementById("buffy-attach-bar")) return;
    var style = document.createElement("style");
    style.textContent =
      "#buffy-attach-bar{position:fixed;top:10px;right:12px;z-index:9999;display:flex;align-items:center;gap:8px;font-family:Inter,ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;font-size:12px;pointer-events:none}" +
      "#buffy-attach-button{pointer-events:auto;appearance:none;border:1px solid rgba(255,255,255,.25);background:rgba(24,28,38,.92);color:#e8eefc;border-radius:8px;padding:7px 10px;font-size:12px;font-weight:600;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.35)}" +
      "#buffy-attach-button:hover{background:rgba(79,140,255,.9);border-color:transparent}" +
      "#buffy-attach-status{pointer-events:none;color:#dbe6ff;background:rgba(12,16,24,.82);padding:6px 9px;border-radius:8px;max-width:320px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      "@media (max-width:700px){#buffy-attach-status{display:none}}";
    document.head.appendChild(style);

    var bar = document.createElement("div");
    bar.id = "buffy-attach-bar";
    bar.innerHTML =
      '<button type="button" id="buffy-attach-button">Attach image / file</button>' +
      '<span id="buffy-attach-status">Paste, drop, or attach an image/file</span>' +
      '<input type="file" id="buffy-attach-input" multiple hidden>';
    document.body.appendChild(bar);

    var button = document.getElementById("buffy-attach-button");
    var input = document.getElementById("buffy-attach-input");
    var uploadInFlight = false;

    async function handleFiles(files, trailingText) {
      if (!files || !files.length) return;
      if (uploadInFlight) {
        setStatus("Please wait for the current upload\u2026");
        return;
      }
      uploadInFlight = true;
      var paths = [];
      try {
        for (var i = 0; i < files.length; i++) {
          var file = files[i];
          setStatus("Uploading " + (file.name || "file") + " (" + (i + 1) + "/" + files.length + ")\u2026");
          var url = BASE_URL + "/upload?filename=" + encodeURIComponent(file.name || "pasted-file");
          var response = await fetch(url, {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": file.type || "application/octet-stream" },
            body: file
          });
          var text = await response.text();
          var data = null;
          try { data = JSON.parse(text); } catch (error) {}
          if (!response.ok) {
            throw new Error((data && data.error) || text || ("Upload failed (" + response.status + ")"));
          }
          if (!data || !data.path) throw new Error("Upload response did not include a file path");
          paths.push(data.path);
        }
        var insertion = paths.join(" ");
        if (trailingText && trailingText.trim()) insertion += " " + trailingText.trim();
        insertion += " ";
        sendToTerminal(insertion);
        setStatus("Added " + paths.length + " file" + (paths.length === 1 ? "" : "s") + " to the prompt \u2014 type your message and press Enter.");
        window.setTimeout(function () { setStatus("Paste, drop, or attach an image/file"); }, 7000);
      } catch (error) {
        setStatus("Attach failed: " + (error && error.message ? error.message : String(error)), true);
        window.setTimeout(function () { setStatus("Paste, drop, or attach an image/file"); }, 9000);
      } finally {
        uploadInFlight = false;
      }
    }

    button.addEventListener("click", function () { input.click(); });
    input.addEventListener("change", function () {
      var files = Array.prototype.slice.call(input.files || []);
      input.value = "";
      handleFiles(files, "");
    });

    window.addEventListener("paste", function (event) {
      var clipboard = event.clipboardData;
      if (!clipboard) return;
      var files = [];
      if (clipboard.items) {
        for (var i = 0; i < clipboard.items.length; i++) {
          var item = clipboard.items[i];
          if (item.kind === "file") {
            var file = item.getAsFile();
            if (file) files.push(file);
          }
        }
      } else if (clipboard.files) {
        files = Array.prototype.slice.call(clipboard.files);
      }
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.stopImmediatePropagation) event.stopImmediatePropagation();
      var text = "";
      try { text = clipboard.getData("text/plain") || ""; } catch (error) {}
      handleFiles(files, text);
    }, true);

    window.addEventListener("dragover", function (event) {
      var types = event.dataTransfer && event.dataTransfer.types;
      if (types && Array.prototype.indexOf.call(types, "Files") !== -1) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);
    window.addEventListener("drop", function (event) {
      var files = event.dataTransfer ? Array.prototype.slice.call(event.dataTransfer.files || []) : [];
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.stopImmediatePropagation) event.stopImmediatePropagation();
      handleFiles(files, "");
    }, true);
  }

  window.__buffyAttach = { sendToTerminal: sendToTerminal };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootUi);
  else bootUi();
})();`;

// server/publicTerminalProxy.ts
var TTYD_HOST = "127.0.0.1";
var TTYD_PORT = Number(process.env.PLAYOUT_BUFFY_TTYD_PORT || 7681);
var BASE_PATH = "/public/buffy-terminal";
var ATTACHMENTS_RELATIVE_DIR = "references/chat-uploads";
var ATTACHMENTS_DIR = path10.join(process.cwd(), "references", "chat-uploads");
var MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
var HOP_BY_HOP_HEADERS = /* @__PURE__ */ new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade"
]);
function requestPathname(rawUrl) {
  try {
    return new URL(rawUrl || "/", "http://localhost").pathname;
  } catch {
    return "";
  }
}
function rejectSocket(socket, statusLine, headers = "") {
  if (socket.writable) socket.write(`HTTP/1.1 ${statusLine}\r
${headers}Connection: close\r
\r
`);
  socket.destroy();
}
function unauthorized(res) {
  res.setHeader("WWW-Authenticate", 'Basic realm="Playout Public NAS", charset="UTF-8"');
  res.status(401).type("text/plain").send("Authentication required");
}
function extensionForMime(rawMime) {
  const mime = (rawMime || "").toLowerCase().split(";")[0].trim();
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
function sanitizeAttachmentName(rawName, mime) {
  let name = rawName || "";
  try {
    name = decodeURIComponent(name);
  } catch {
  }
  name = path10.basename(name.replace(/\\/g, "/"));
  name = name.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!name) name = "pasted-file" + extensionForMime(mime);
  if (!path10.extname(name)) name += extensionForMime(mime);
  name = name.replace(/[^A-Za-z0-9._()\- ]+/g, "_").replace(/^\.+/, "").slice(0, 100);
  if (!name) name = "pasted-file" + extensionForMime(mime);
  return name;
}
function injectAttachScript(html) {
  const tag = `<script src="${BASE_PATH}/attach.js"></script>`;
  if (html.includes(tag)) return html;
  const marker = '<script type="text/javascript">';
  if (html.includes(marker)) return html.replace(marker, tag + marker);
  if (html.includes("</head>")) return html.replace("</head>", tag + "</head>");
  return tag + html;
}
function proxyHttpRequest(req, res) {
  const pathname = requestPathname(req.originalUrl);
  const injectAttach = req.method === "GET" && (pathname === BASE_PATH + "/" || pathname === BASE_PATH + "/index.html");
  const upstream = http2.request(
    {
      host: TTYD_HOST,
      port: TTYD_PORT,
      method: req.method,
      path: req.originalUrl || BASE_PATH + "/",
      headers: {
        ...req.headers,
        host: `${TTYD_HOST}:${TTYD_PORT}`,
        // Keep upstream HTML uncompressed so the attach helper can be injected.
        "accept-encoding": "identity"
      }
    },
    (upstreamRes) => {
      const headers = {};
      for (const [name, value] of Object.entries(upstreamRes.headers)) {
        if (value === void 0 || HOP_BY_HOP_HEADERS.has(name.toLowerCase())) continue;
        headers[name] = Array.isArray(value) ? value.join(", ") : value;
      }
      const contentType = String(upstreamRes.headers["content-type"] || "");
      if (injectAttach && upstreamRes.statusCode === 200 && contentType.includes("text/html")) {
        const chunks = [];
        upstreamRes.on("data", (chunk) => chunks.push(chunk));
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
    const code = error.code;
    const message = code === "ECONNREFUSED" ? "Buffy terminal service is not running (ttyd-buffy). Start it with: systemctl --user start ttyd-buffy" : `Buffy terminal proxy error: ${error.message}`;
    res.status(code === "ECONNREFUSED" ? 503 : 502).type("text/plain").send(message);
  });
  req.on("aborted", () => upstream.destroy());
  req.pipe(upstream);
}
function proxyUpgrade(req, socket, head) {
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
  const upstream = net2.connect(TTYD_PORT, TTYD_HOST, () => {
    const headerLines = [];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i] ?? "";
      const value = req.rawHeaders[i + 1] ?? "";
      if (name.toLowerCase() === "host") {
        headerLines.push(`Host: ${TTYD_HOST}:${TTYD_PORT}`);
      } else {
        headerLines.push(`${name}: ${value}`);
      }
    }
    upstream.write(`${req.method || "GET"} ${req.url || "/"} HTTP/1.1\r
${headerLines.join("\r\n")}\r
\r
`);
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
function registerPublicTerminalProxy(app, server) {
  app.get(`${BASE_PATH}/attach.js`, (req, res) => {
    if (!isPublicAuthAuthorized(req)) {
      unauthorized(res);
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.type("application/javascript").send(BUFFY_TERMINAL_ATTACH_SCRIPT);
  });
  app.post(`${BASE_PATH}/upload`, (req, res) => {
    if (!isPublicAuthAuthorized(req)) {
      unauthorized(res);
      return;
    }
    const rawFilename = typeof req.query.filename === "string" ? req.query.filename : void 0;
    const headerFilename = typeof req.headers["x-filename"] === "string" ? req.headers["x-filename"] : void 0;
    const mime = typeof req.headers["content-type"] === "string" ? req.headers["content-type"] : "application/octet-stream";
    const safeName2 = sanitizeAttachmentName(rawFilename || headerFilename, mime);
    const chunks = [];
    let total = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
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
          await mkdir6(ATTACHMENTS_DIR, { recursive: true });
          const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[-:T]/g, "").slice(0, 14);
          const suffix = crypto.randomBytes(4).toString("hex");
          const filename = `attach-${stamp}-${suffix}-${safeName2}`;
          const destination = path10.join(ATTACHMENTS_DIR, filename);
          await writeFile2(destination, Buffer.concat(chunks), { flag: "wx" });
          res.json({
            success: true,
            path: `${ATTACHMENTS_RELATIVE_DIR}/${filename}`,
            name: safeName2,
            size: total,
            mime
          });
        } catch (error) {
          if (!res.headersSent) {
            res.status(500).json({ error: `Upload failed: ${error.message}` });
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

// server/routers.ts
import { readdir as readdir2, readFile as readFile3 } from "fs/promises";
import { join as join10 } from "path";
import { networkInterfaces as networkInterfaces4 } from "os";

// server/_core/systemRouter.ts
import { z as z2 } from "zod";

// server/_core/notification.ts
import { TRPCError } from "@trpc/server";
var TITLE_MAX_LENGTH = 1200;
var CONTENT_MAX_LENGTH = 2e4;
var trimValue = (value) => value.trim();
var isNonEmptyString2 = (value) => typeof value === "string" && value.trim().length > 0;
var buildEndpointUrl = (baseUrl) => {
  const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return new URL(
    "webdevtoken.v1.WebDevService/SendNotification",
    normalizedBase
  ).toString();
};
var validatePayload = (input) => {
  if (!isNonEmptyString2(input.title)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Notification title is required."
    });
  }
  if (!isNonEmptyString2(input.content)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Notification content is required."
    });
  }
  const title = trimValue(input.title);
  const content = trimValue(input.content);
  if (title.length > TITLE_MAX_LENGTH) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Notification title must be at most ${TITLE_MAX_LENGTH} characters.`
    });
  }
  if (content.length > CONTENT_MAX_LENGTH) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Notification content must be at most ${CONTENT_MAX_LENGTH} characters.`
    });
  }
  return { title, content };
};
async function notifyOwner(payload) {
  const { title, content } = validatePayload(payload);
  if (!ENV.forgeApiUrl) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Notification service URL is not configured."
    });
  }
  if (!ENV.forgeApiKey) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Notification service API key is not configured."
    });
  }
  const endpoint = buildEndpointUrl(ENV.forgeApiUrl);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${ENV.forgeApiKey}`,
        "content-type": "application/json",
        "connect-protocol-version": "1"
      },
      body: JSON.stringify({ title, content })
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.warn(
        `[Notification] Failed to notify owner (${response.status} ${response.statusText})${detail ? `: ${detail}` : ""}`
      );
      return false;
    }
    return true;
  } catch (error) {
    console.warn("[Notification] Error calling notification service:", error);
    return false;
  }
}

// server/_core/trpc.ts
import { initTRPC, TRPCError as TRPCError2 } from "@trpc/server";
import superjson from "superjson";
var t = initTRPC.context().create({
  transformer: superjson
});
var router = t.router;
var publicProcedure = t.procedure;
var requireUser = t.middleware(async (opts) => {
  const { ctx, next } = opts;
  if (!ctx.user) {
    throw new TRPCError2({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }
  return next({
    ctx: {
      ...ctx,
      user: ctx.user
    }
  });
});
var protectedProcedure = t.procedure.use(requireUser);
var adminProcedure = t.procedure.use(
  t.middleware(async (opts) => {
    const { ctx, next } = opts;
    if (!ctx.user || ctx.user.role !== "admin") {
      throw new TRPCError2({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }
    return next({
      ctx: {
        ...ctx,
        user: ctx.user
      }
    });
  })
);

// server/_core/systemRouter.ts
var systemRouter = router({
  health: publicProcedure.input(
    z2.object({
      timestamp: z2.number().min(0, "timestamp cannot be negative")
    })
  ).query(() => ({
    ok: true
  })),
  notifyOwner: adminProcedure.input(
    z2.object({
      title: z2.string().min(1, "title is required"),
      content: z2.string().min(1, "content is required")
    })
  ).mutation(async ({ input }) => {
    const delivered = await notifyOwner(input);
    return {
      success: delivered
    };
  })
});

// server/routers.ts
import { z as z3 } from "zod";
import { eq as eq6, asc as asc3, desc as desc2 } from "drizzle-orm";
import { TRPCError as TRPCError3 } from "@trpc/server";

// server/outputTest.ts
import { spawn as spawn3 } from "child_process";
import * as fs4 from "fs";
var TEST_SECONDS = 4;
function txBytes(name) {
  try {
    return Number(fs4.readFileSync(`/sys/class/net/${name}/statistics/tx_bytes`, "utf8").trim());
  } catch {
    return null;
  }
}
function frameSize(resolution) {
  if (resolution === "720p") return { width: 1280, height: 720 };
  if (resolution === "SD") return { width: 720, height: 576 };
  return { width: 1920, height: 1080 };
}
async function runOutputTest(options) {
  const ffmpegPath = resolveFfmpegBinary("ffmpeg");
  if (!ffmpegPath) {
    return {
      ok: false,
      bytesSent: 0,
      seconds: 0,
      usedInterface: null,
      interfaceRates: [],
      message: ffmpegMissingMessage("ffmpeg")
    };
  }
  const target = findLocalTarget(options.outputIp);
  const interfaceNames = Array.from(new Set(localTargets().map((entry) => entry.name)));
  const before = new Map(interfaceNames.map((name) => [name, txBytes(name)]));
  const startedAt = Date.now();
  const { width, height } = frameSize(options.resolution);
  const bitrate = Math.max(2, options.bitrateMbps);
  const args = [
    "-progress",
    "pipe:1",
    "-nostats",
    "-hide_banner",
    "-loglevel",
    "error",
    "-re",
    "-f",
    "lavfi",
    "-i",
    `testsrc2=s=${width}x${height}:r=25:d=${TEST_SECONDS}`,
    "-f",
    "lavfi",
    "-i",
    `sine=f=1000:d=${TEST_SECONDS}`,
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-pix_fmt",
    "yuv420p",
    "-b:v",
    `${bitrate}M`,
    "-maxrate",
    `${Math.round(bitrate * 1.2)}M`,
    "-c:a",
    "libmp3lame",
    "-b:a",
    "128k",
    "-ar",
    "48000",
    "-f",
    "mpegts",
    "-muxrate",
    `${Math.round(bitrate * 1024 * 1.05)}k`
  ];
  if (options.sourceIp) args.push("-localaddr", options.sourceIp);
  args.push(`udp://${options.outputIp}:${options.outputPort}`);
  let stalled = false;
  const bytesSent = await new Promise((resolve4, reject) => {
    const proc = spawn3(ffmpegPath, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    let lastSize = 0;
    let pending2 = "";
    const watchdog = setTimeout(() => {
      stalled = true;
      proc.kill("SIGKILL");
    }, (TEST_SECONDS + 8) * 1e3);
    proc.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-2e3);
    });
    proc.stdout.on("data", (chunk) => {
      pending2 += chunk.toString();
      const lines = pending2.split("\n");
      pending2 = lines.pop() ?? "";
      for (const line of lines) {
        const [key, value] = line.split("=");
        if (key !== "total_size") continue;
        const size = Number(value);
        if (Number.isFinite(size)) lastSize = size;
      }
    });
    proc.on("error", (error) => {
      clearTimeout(watchdog);
      reject(new Error(`FFmpeg failed to start: ${error.message}`));
    });
    proc.on("close", (code) => {
      clearTimeout(watchdog);
      if (code === 0 || stalled) {
        resolve4(lastSize);
        return;
      }
      const detail = stderr.trim().split("\n").filter(Boolean).pop();
      reject(new Error(`Test stream failed (exit ${code})${detail ? `: ${detail}` : ""}`));
    });
  });
  const seconds = Math.max(1, (Date.now() - startedAt) / 1e3);
  const countersAvailable = interfaceNames.some((name) => before.get(name) !== null);
  const interfaceRates = interfaceNames.map((name) => {
    const after = txBytes(name);
    const started = before.get(name) ?? null;
    const delta = after !== null && started !== null ? Math.max(0, after - started) : 0;
    return { name, mbps: Math.round(delta * 8 / seconds / 1e6) };
  });
  const usedRate = target ? interfaceRates.find((entry) => entry.name === target.name)?.mbps ?? null : null;
  const delivered = usedRate !== null && usedRate > 0;
  const ok = !stalled && (countersAvailable ? bytesSent > 0 && delivered : bytesSent > 0);
  const traffic = interfaceRates.filter((entry) => entry.mbps > 0).map((entry) => `${entry.name} ${entry.mbps} Mbps`).join(", ");
  const message = `Sent ${Math.round(bytesSent / 1024)} KB of test MPEG-TS to udp://${options.outputIp}:${options.outputPort} in ${seconds.toFixed(1)}s` + (traffic ? `; interface traffic: ${traffic}` : countersAvailable ? "; no interface traffic detected" : "") + (target ? ` (via ${target.name} ${target.subnet})` : " (no interface on the destination subnet)") + (stalled ? "; the test stalled \u2014 no host answered for this address, so the packets could not be delivered" : "");
  return {
    ok,
    bytesSent,
    seconds: Math.round(seconds * 10) / 10,
    usedInterface: target?.name ?? null,
    interfaceRates: interfaceRates.filter((entry) => entry.mbps > 0),
    message
  };
}

// server/outputDiscovery.ts
import { execFile as execFile2 } from "child_process";
import { promisify as promisify2 } from "util";
var exec = promisify2(execFile2);
function ipv4ToInt2(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = (value << 8) + octet;
  }
  return value >>> 0;
}
function intToIpv4(value) {
  return [24, 16, 8, 0].map((shift) => value >>> shift & 255).join(".");
}
function hostsToScan(address) {
  const self = ipv4ToInt2(address);
  if (self === null) return [];
  const network = (self & 4294967040) >>> 0;
  const hosts = [];
  for (let host = 1; host <= 254; host++) {
    const ip = network + host >>> 0;
    if (ip === self) continue;
    hosts.push(intToIpv4(ip));
  }
  return hosts;
}
var ANSWERED = /* @__PURE__ */ new Set(["REACHABLE", "STALE", "DELAY", "PROBE", "PERMANENT"]);
async function readNeighbours() {
  const found = /* @__PURE__ */ new Map();
  let output = "";
  try {
    const result = await exec(process.env.IP_BINARY || "/usr/sbin/ip", ["neigh", "show"], {
      encoding: "utf8",
      timeout: 4e3
    });
    output = result.stdout;
  } catch {
    try {
      const result = await exec("ip", ["neigh", "show"], { encoding: "utf8", timeout: 4e3 });
      output = result.stdout;
    } catch {
      return found;
    }
  }
  for (const line of output.split("\n")) {
    const match = /^(\d+\.\d+\.\d+\.\d+)\s+dev\s+(\S+)(?:\s+lladdr\s+([0-9a-f:]{17}))?\s+(\w+)/i.exec(
      line.trim()
    );
    if (!match) continue;
    const [, ip, nicName, mac, state] = match;
    if (!mac) continue;
    found.set(ip, { mac: mac.toLowerCase(), nicName, state: state.toUpperCase() });
  }
  return found;
}
async function withConcurrency(items, limit, task) {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++];
      await task(current);
    }
  });
  await Promise.all(workers);
}
async function ping(ip) {
  try {
    await exec("ping", ["-n", "-q", "-c", "1", "-W", "1", ip], { timeout: 2500 });
  } catch {
  }
}
async function discoverModulators() {
  const startedAt = Date.now();
  const interfaces = localTargets();
  const neighbours = await readNeighbours();
  const scanned = [];
  const canPing = process.platform !== "win32";
  if (canPing) {
    for (const target of interfaces) {
      const hosts = hostsToScan(target.address);
      const pending2 = hosts.filter((ip) => {
        const neighbour = neighbours.get(ip);
        return !(neighbour && ANSWERED.has(neighbour.state));
      });
      await withConcurrency(pending2, 96, ping);
      scanned.push({
        nicName: target.name,
        address: target.address,
        subnet: target.subnet,
        hostsProbed: hosts.length
      });
    }
  } else {
    for (const target of interfaces) {
      scanned.push({
        nicName: target.name,
        address: target.address,
        subnet: target.subnet,
        hostsProbed: 0
      });
    }
  }
  const resolved = await readNeighbours();
  const subnetOf = (nicName) => interfaces.find((entry) => entry.name === nicName)?.subnet ?? "";
  const devices = [];
  for (const [ip, neighbour] of Array.from(resolved.entries())) {
    if (!ANSWERED.has(neighbour.state)) continue;
    if (!subnetOf(neighbour.nicName)) continue;
    devices.push({
      ip,
      mac: neighbour.mac,
      nicName: neighbour.nicName,
      subnet: subnetOf(neighbour.nicName),
      state: neighbour.state
    });
  }
  devices.sort((a, b) => {
    const left = ipv4ToInt2(a.ip) ?? 0;
    const right = ipv4ToInt2(b.ip) ?? 0;
    return left - right;
  });
  return {
    devices,
    interfaces,
    scanned,
    durationMs: Date.now() - startedAt
  };
}

// server/systemInfo.ts
import * as fs5 from "fs";
import * as os2 from "os";
import * as path11 from "path";
function readCpuTimes() {
  let idle = 0;
  let total = 0;
  for (const cpu of os2.cpus()) {
    const t2 = cpu.times;
    idle += t2.idle;
    total += t2.user + t2.nice + t2.sys + t2.irq + t2.idle;
  }
  return { idle, total };
}
var previousCpu = null;
function readCpuUsage() {
  const current = readCpuTimes();
  const previous = previousCpu;
  previousCpu = current;
  if (previous) {
    const totalDelta = current.total - previous.total;
    const idleDelta = current.idle - previous.idle;
    if (totalDelta > 0 && idleDelta >= 0) {
      return Math.round((totalDelta - idleDelta) / totalDelta * 1e3) / 10;
    }
  }
  if (current.total > 0) {
    return Math.round((current.total - current.idle) / current.total * 1e3) / 10;
  }
  return null;
}
function readMemory() {
  const totalBytes = os2.totalmem();
  const freeBytes = os2.freemem();
  const usedBytes = totalBytes - freeBytes;
  return {
    totalBytes,
    usedBytes,
    freeBytes,
    usagePercent: totalBytes > 0 ? Math.round(usedBytes / totalBytes * 1e3) / 10 : 0
  };
}
function readDisk(target = process.cwd()) {
  try {
    const stats = fs5.statfsSync(target);
    const totalBytes = stats.bsize * stats.blocks;
    const usedBytes = (stats.blocks - stats.bfree) * stats.bsize;
    const freeBytes = stats.bavail * stats.bsize;
    return {
      path: target,
      totalBytes,
      usedBytes,
      freeBytes,
      usagePercent: totalBytes > 0 ? Math.round(usedBytes / totalBytes * 1e3) / 10 : null
    };
  } catch {
    return { path: target, totalBytes: null, usedBytes: null, freeBytes: null, usagePercent: null };
  }
}
function readTemperatures() {
  const readings = [];
  const add = (source, milli) => {
    if (milli === null || milli <= 0 || milli > 15e4) return;
    if (readings.some((entry) => entry.source === source)) return;
    readings.push({ source, celsius: Math.round(milli / 100) / 10 });
  };
  try {
    for (const hw of Array.from(fs5.readdirSync("/sys/class/hwmon")).sort()) {
      const dir = `/sys/class/hwmon/${hw}`;
      const chip = readText(`${dir}/name`) ?? hw;
      for (const file of Array.from(fs5.readdirSync(dir))) {
        const match = file.match(/^temp(\d+)_input$/);
        if (!match) continue;
        const label = readText(`${dir}/temp${match[1]}_label`) ?? "";
        if (/^core\s+\d+$/i.test(label)) continue;
        add(label || chip, readCounter(`${dir}/${file}`));
      }
    }
  } catch {
  }
  if (readings.length === 0) {
    try {
      for (const zone of Array.from(fs5.readdirSync("/sys/class/thermal"))) {
        if (!zone.startsWith("thermal_zone")) continue;
        const dir = `/sys/class/thermal/${zone}`;
        add(readText(`${dir}/type`) ?? zone, readCounter(`${dir}/temp`));
      }
    } catch {
    }
  }
  return readings.sort((a, b) => b.celsius - a.celsius).slice(0, 4);
}
var NET_DIR = "/sys/class/net";
var previousNet = /* @__PURE__ */ new Map();
function readCounter(file) {
  try {
    const value = Number(fs5.readFileSync(file, "utf8").trim());
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}
function readText(file) {
  try {
    return fs5.readFileSync(file, "utf8").trim() || null;
  } catch {
    return null;
  }
}
function interfaceAddresses(name) {
  const entries = os2.networkInterfaces()[name] ?? [];
  return entries.filter((entry) => entry.address).map((entry) => `${entry.address}/${entry.netmask}`.replace(/\/undefined$/, ""));
}
function readNetwork() {
  const names = new Set(Object.keys(os2.networkInterfaces()));
  try {
    for (const name of fs5.readdirSync(NET_DIR)) names.add(name);
  } catch {
  }
  const now = Date.now();
  const result = [];
  for (const name of Array.from(names).sort()) {
    if (name === "lo") continue;
    const rxTotalBytes = readCounter(path11.join(NET_DIR, name, "statistics", "rx_bytes"));
    const txTotalBytes = readCounter(path11.join(NET_DIR, name, "statistics", "tx_bytes"));
    const previous = previousNet.get(name);
    let rxBytesPerSec = null;
    let txBytesPerSec = null;
    if (previous && rxTotalBytes !== null && txTotalBytes !== null) {
      const seconds = (now - previous.at) / 1e3;
      if (seconds > 0.2 && rxTotalBytes >= previous.rx && txTotalBytes >= previous.tx) {
        rxBytesPerSec = Math.round((rxTotalBytes - previous.rx) / seconds);
        txBytesPerSec = Math.round((txTotalBytes - previous.tx) / seconds);
      }
    }
    if (rxTotalBytes !== null && txTotalBytes !== null) {
      previousNet.set(name, { rx: rxTotalBytes, tx: txTotalBytes, at: now });
    }
    const speed = readCounter(path11.join(NET_DIR, name, "speed"));
    result.push({
      name,
      addresses: interfaceAddresses(name),
      state: readText(path11.join(NET_DIR, name, "operstate")),
      speedMbps: speed !== null && speed > 0 ? speed : null,
      rxBytesPerSec,
      txBytesPerSec,
      rxTotalBytes,
      txTotalBytes
    });
  }
  return result;
}
function databaseBytes() {
  try {
    return fs5.statSync(path11.join(process.cwd(), "playout.db")).size;
  } catch {
    return null;
  }
}
var HISTORY_LIMIT = 400;
var history = [];
var sampler = null;
function recordHistory(stats) {
  const txBytes2 = stats.network.reduce((sum, nic) => sum + (nic.txBytesPerSec ?? 0), 0);
  const rxBytes = stats.network.reduce((sum, nic) => sum + (nic.rxBytesPerSec ?? 0), 0);
  history.push({
    at: Date.now(),
    cpu: stats.cpu.usagePercent,
    txMbps: txBytes2 * 8 / 1e6,
    rxMbps: rxBytes * 8 / 1e6
  });
  if (history.length > HISTORY_LIMIT) history.splice(0, history.length - HISTORY_LIMIT);
}
function getMetricHistory(limit = 40) {
  return history.slice(-limit);
}
function startSystemSampler(intervalMs = 3e3) {
  if (sampler) return;
  sampler = setInterval(() => recordHistory(readSystemStats()), intervalMs);
  sampler.unref?.();
  recordHistory(readSystemStats());
}
function readSystemStats() {
  startSystemSampler();
  const cpus2 = os2.cpus();
  return {
    hostname: os2.hostname(),
    platform: os2.platform(),
    release: os2.release(),
    arch: os2.arch(),
    nodeVersion: process.version,
    uptimeSeconds: Math.round(os2.uptime()),
    processUptimeSeconds: Math.round(process.uptime()),
    loadAverage: os2.loadavg().map((value) => Math.round(value * 100) / 100),
    cpu: {
      model: cpus2[0]?.model?.trim() ?? "Unknown CPU",
      cores: cpus2.length,
      usagePercent: readCpuUsage()
    },
    memory: readMemory(),
    disk: readDisk(),
    databaseBytes: databaseBytes(),
    temperatures: readTemperatures(),
    network: readNetwork()
  };
}

// server/downloadQueue.ts
import fs6 from "fs";
import path12 from "path";
var QUEUE_CONFIG = {
  ar: {
    dir: process.env.DOWNLOAD_AR_QUEUE_DIR || process.env.DOWNLOAD_QUEUE_DIR || "/home/playout/Downloads/ch4-queue",
    nasDir: process.env.DOWNLOAD_AR_NAS_DIR || process.env.DOWNLOAD_NAS_DIR || "/home/playout/PlayoutUploads/channel-4"
  },
  en: {
    dir: process.env.DOWNLOAD_EN_QUEUE_DIR || "/home/playout/Downloads/ch5-queue",
    nasDir: process.env.DOWNLOAD_EN_NAS_DIR || "/home/playout/PlayoutUploads/channel-5"
  }
};
function safeName(name, index, ext) {
  let clean = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").trim().replace(/^\.+|\.+$/g, "");
  const encoder = new TextEncoder();
  while (encoder.encode(clean).length > 160 && clean.length > 1) {
    clean = clean.slice(0, -1);
  }
  return `${String(index).padStart(3, "0")} - ${clean}.${ext}`;
}
function readQueue(queueDir) {
  try {
    const parsed = JSON.parse(fs6.readFileSync(path12.join(queueDir, "movies.json"), "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function readDoneIds(queueDir) {
  try {
    const parsed = JSON.parse(fs6.readFileSync(path12.join(queueDir, "completed.json"), "utf8"));
    return new Set(Array.isArray(parsed) ? parsed.map((id) => String(id)) : []);
  } catch {
    return /* @__PURE__ */ new Set();
  }
}
function readLogTail(logFile, maxBytes = 512 * 1024) {
  try {
    const stat3 = fs6.statSync(logFile);
    const size = stat3.size;
    const start = Math.max(0, size - maxBytes);
    const length = size - start;
    const buffer = Buffer.alloc(length);
    const fd = fs6.openSync(logFile, "r");
    try {
      fs6.readSync(fd, buffer, 0, length, start);
    } finally {
      fs6.closeSync(fd);
    }
    let text2 = buffer.toString("utf8");
    if (start > 0) {
      const nl = text2.indexOf("\n");
      text2 = nl >= 0 ? text2.slice(nl + 1) : "";
    }
    return { text: text2, mtime: stat3.mtime };
  } catch {
    return { text: "", mtime: null };
  }
}
function parseLog(logFile) {
  const state = {
    activeSid: null,
    doneByFilename: /* @__PURE__ */ new Map(),
    startedSids: /* @__PURE__ */ new Set(),
    skippedFilenames: /* @__PURE__ */ new Set(),
    errorBySid: /* @__PURE__ */ new Map(),
    progressBySid: /* @__PURE__ */ new Map(),
    lastLogAt: null
  };
  const { text: text2, mtime } = readLogTail(logFile);
  if (mtime) state.lastLogAt = mtime.toISOString();
  for (const line of text2.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const stamp = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/.exec(line);
    if (stamp) state.lastLogAt = stamp[1].replace(" ", "T");
    const start = /^\S+ \S+ \[\d+\/\d+\] START (\d+) /.exec(line);
    if (start) {
      const sid = start[1];
      state.activeSid = sid;
      state.startedSids.add(sid);
      state.errorBySid.delete(sid);
      state.progressBySid.delete(sid);
      continue;
    }
    const size = /^\S+ \S+ \[\d+\/\d+\] (\d+) size=([\d.]+)GB\b/.exec(line);
    if (size) {
      const sid = size[1];
      const existing = state.progressBySid.get(sid);
      const totalBytes = Math.round(parseFloat(size[2]) * 1e9);
      if (existing) existing.sizeBytes = totalBytes;
      else state.progressBySid.set(sid, { downloadedBytes: 0, sizeBytes: totalBytes, percent: 0, speedKBps: 0 });
      continue;
    }
    const progress = /^\S+ \S+ \[\d+\/\d+\] (\d+) progress ([\d.]+)\/([\d.]+) MB \(([\d.]+)%\) (\d+) KB\/s/.exec(line);
    if (progress) {
      const sid = progress[1];
      state.activeSid = sid;
      state.progressBySid.set(sid, {
        downloadedBytes: Math.round(parseFloat(progress[2]) * 1e6),
        sizeBytes: Math.round(parseFloat(progress[3]) * 1e6),
        percent: parseFloat(progress[4]),
        speedKBps: parseInt(progress[5], 10)
      });
      continue;
    }
    const done = /^\S+ \S+ \[\d+\/\d+\] DONE (.+?) size=(\d+) duration=(\d+)s added=/.exec(line);
    if (done) {
      state.doneByFilename.set(done[1], {
        sizeBytes: parseInt(done[2], 10),
        durationSeconds: parseInt(done[3], 10)
      });
      state.activeSid = null;
      continue;
    }
    const skipped = /^\S+ \S+ \[\d+\/\d+\] SKIP already complete: (.+)$/.exec(line);
    if (skipped) {
      state.skippedFilenames.add(skipped[1]);
      state.activeSid = null;
      continue;
    }
    const error = /^\S+ \S+ \[\d+\/\d+\] ERROR (\d+): (.+)$/.exec(line);
    if (error) {
      const sid = error[1];
      state.errorBySid.set(sid, error[2]);
      if (state.activeSid === sid) state.activeSid = null;
      continue;
    }
    if (/worker started:|worker finished:/.test(line)) {
      state.activeSid = null;
    }
  }
  return state;
}
function fileSizeIfExists(nasDir, filename) {
  try {
    return fs6.statSync(path12.join(nasDir, filename)).size;
  } catch {
    return null;
  }
}
function getDownloadQueueStatus(queueKey = "ar") {
  const { dir: queueDir, nasDir } = QUEUE_CONFIG[queueKey];
  const queue = readQueue(queueDir);
  const completedIds = readDoneIds(queueDir);
  const logState = parseLog(path12.join(queueDir, "downloader.log"));
  const now = Date.now();
  const lastLogMs = logState.lastLogAt ? new Date(logState.lastLogAt).getTime() : 0;
  const workerRunning = lastLogMs > 0 && now - lastLogMs < 5 * 60 * 1e3;
  const items = queue.map((entry, i) => {
    const index = i + 1;
    const sid = String(entry.stream_id);
    const ext = entry.ext || "mp4";
    const filename = safeName(entry.name, index, ext);
    const yearMatch = /\((\d{4})\)\s*$/.exec(entry.name);
    const progress = logState.progressBySid.get(sid);
    const doneMeta = logState.doneByFilename.get(filename);
    const isDone = completedIds.has(sid) || Boolean(doneMeta) || logState.skippedFilenames.has(filename);
    const error = logState.errorBySid.get(sid) ?? null;
    const isActive = !isDone && logState.activeSid === sid && logState.startedSids.has(sid);
    let status = "remaining";
    if (isDone) status = "done";
    else if (isActive) status = "downloading";
    else if (error) status = "error";
    let sizeBytes = doneMeta?.sizeBytes ?? null;
    if (sizeBytes === null && isDone) sizeBytes = fileSizeIfExists(nasDir, filename);
    if (sizeBytes === null && progress) sizeBytes = progress.sizeBytes;
    let downloadedBytes = null;
    if (isDone && sizeBytes !== null) downloadedBytes = sizeBytes;
    else if (isActive && progress) downloadedBytes = progress.downloadedBytes;
    const percent = isDone ? 100 : isActive && progress ? Math.min(100, progress.percent) : 0;
    return {
      index,
      streamId: sid,
      name: entry.name,
      year: yearMatch ? parseInt(yearMatch[1], 10) : null,
      ext,
      rating: entry.rating ?? null,
      category: typeof entry.category === "number" ? entry.category : null,
      filename,
      status,
      sizeBytes,
      downloadedBytes,
      percent,
      speedKBps: isActive && progress ? progress.speedKBps : null,
      durationSeconds: doneMeta?.durationSeconds ?? null,
      error: status === "error" ? error : null,
      icon: entry.icon ?? null
    };
  });
  const done = items.filter((item) => item.status === "done").length;
  const downloading = items.filter((item) => item.status === "downloading").length;
  const failed = items.filter((item) => item.status === "error").length;
  const remaining = items.length - done - downloading - failed;
  const bytesDone = items.reduce(
    (sum, item) => sum + (item.status === "done" ? item.sizeBytes ?? 0 : 0),
    0
  );
  const active = items.find((item) => item.status === "downloading") ?? null;
  return {
    total: items.length,
    done,
    downloading,
    remaining,
    failed,
    bytesDone,
    workerRunning,
    lastLogAt: logState.lastLogAt,
    active,
    items,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}

// server/taskManager.ts
import fs7 from "fs";
import os3 from "os";
import { execFile as execFile3 } from "child_process";
import { promisify as promisify3 } from "util";
var execFileAsync2 = promisify3(execFile3);
var CLK_TCK = 100;
var PAGE_SIZE = 4096;
var previousProcs = /* @__PURE__ */ new Map();
var previousProcAt = 0;
var previousSockets = /* @__PURE__ */ new Map();
var previousNetAt = 0;
function isLoopback(endpoint) {
  const host = endpoint.replace(/:\d+$/, "");
  return host.startsWith("127.") || host === "::1" || host === "[::1]" || host === "localhost";
}
function readProcSample(pid, cores, now) {
  try {
    const stat3 = fs7.readFileSync(`/proc/${pid}/stat`, "utf8");
    const closeParen = stat3.lastIndexOf(")");
    const openParen = stat3.indexOf("(");
    if (closeParen < 0 || openParen < 0) return null;
    const comm = stat3.slice(openParen + 1, closeParen);
    const fields = stat3.slice(closeParen + 2).trim().split(/\s+/);
    const utime = Number(fields[11]);
    const stime = Number(fields[12]);
    const startTime = Number(fields[19]);
    if (!Number.isFinite(utime) || !Number.isFinite(stime) || !Number.isFinite(startTime)) return null;
    const cmdRaw = fs7.readFileSync(`/proc/${pid}/cmdline`, "utf8");
    const cmdParts = cmdRaw.split("\0").filter(Boolean);
    if (cmdParts.length === 0) return null;
    const statm = fs7.readFileSync(`/proc/${pid}/statm`, "utf8").split(/\s+/);
    const rssPages = Number(statm[1] ?? 0);
    const memoryBytes = Number.isFinite(rssPages) ? Math.max(0, rssPages * PAGE_SIZE) : 0;
    const ticks = utime + stime;
    const name = (comm || cmdParts[0].split("/").pop() || "unknown").replace(/-MainThread$/, "");
    let cpuPercent = 0;
    const previous = previousProcs.get(pid);
    const elapsed = (now - previousProcAt) / 1e3;
    if (previous && previous.startTime === startTime && previousProcAt > 0 && elapsed > 0.05) {
      const deltaTicks = ticks - previous.ticks;
      if (deltaTicks >= 0) {
        cpuPercent = deltaTicks / CLK_TCK / elapsed / cores * 100;
      }
    } else {
      const uptime2 = os3.uptime();
      const startedAt = startTime / CLK_TCK;
      const lifetime = uptime2 - startedAt;
      if (lifetime > 0.5) {
        cpuPercent = ticks / CLK_TCK / lifetime / cores * 100;
      }
    }
    cpuPercent = Math.max(0, Math.min(100, Math.round(cpuPercent * 100) / 100));
    return {
      sample: { pid, name, cpuPercent, memoryBytes },
      snapshot: { ticks, startTime }
    };
  } catch {
    return null;
  }
}
async function readSocketSamples(now) {
  let output = "";
  try {
    const result = await execFileAsync2("ss", ["-tinp"], { timeout: 3e3, maxBuffer: 8 * 1024 * 1024 });
    output = String(result.stdout ?? "");
  } catch (error) {
    const stdout = error?.stdout;
    output = stdout ? String(stdout) : "";
  }
  const sockets = [];
  const lines = output.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || line.startsWith(" ") || line.startsWith("	") || line.startsWith("State")) continue;
    const userMatch = /users:\(\((.*)\)\)/.exec(line);
    if (!userMatch) continue;
    const tokens = line.trim().split(/\s+/);
    const local = tokens[3] ?? "";
    const peer = tokens[4] ?? "";
    if (isLoopback(local) || isLoopback(peer)) continue;
    const nextLine = lines[i + 1] ?? "";
    const infoLine = nextLine.startsWith("	") || nextLine.startsWith(" ") ? nextLine : "";
    const sent = Number(/bytes_sent:(\d+)/.exec(infoLine)?.[1] ?? 0);
    const recv = Number(/bytes_received:(\d+)/.exec(infoLine)?.[1] ?? 0);
    if (!Number.isFinite(sent) || !Number.isFinite(recv)) continue;
    const pidMatches = Array.from(userMatch[1].matchAll(/"([^"]+)",pid=(\d+)/g));
    for (const match of pidMatches) {
      const pid = Number(match[2]);
      if (!Number.isFinite(pid)) continue;
      sockets.push({ key: `${pid}|${local}|${peer}`, pid, sent, recv });
    }
  }
  const elapsed = previousNetAt > 0 ? (now - previousNetAt) / 1e3 : 0;
  const perPid = /* @__PURE__ */ new Map();
  const nextSockets = /* @__PURE__ */ new Map();
  for (const socket of sockets) {
    const prev = previousSockets.get(socket.key);
    const current = perPid.get(socket.pid) ?? { sentPerSec: 0, recvPerSec: 0, connections: 0 };
    current.connections += 1;
    if (prev && prev.pid === socket.pid && elapsed > 0.05) {
      const deltaSent = socket.sent >= prev.sent ? socket.sent - prev.sent : 0;
      const deltaRecv = socket.recv >= prev.recv ? socket.recv - prev.recv : 0;
      current.sentPerSec += deltaSent / elapsed;
      current.recvPerSec += deltaRecv / elapsed;
    }
    perPid.set(socket.pid, current);
    nextSockets.set(socket.key, { pid: socket.pid, sent: socket.sent, recv: socket.recv });
  }
  previousSockets = nextSockets;
  previousNetAt = now;
  perPid.forEach((stats) => {
    stats.sentPerSec = Math.round(stats.sentPerSec);
    stats.recvPerSec = Math.round(stats.recvPerSec);
  });
  return perPid;
}
async function getTaskManagerStatus() {
  const now = Date.now();
  const cores = Math.max(1, os3.cpus().length);
  const memory = readMemory();
  const cpuPercent = readCpuUsage();
  const networkStats = readNetwork();
  const socketStats = await readSocketSamples(now);
  let pids = [];
  try {
    pids = fs7.readdirSync("/proc").filter((entry) => /^\d+$/.test(entry)).map(Number);
  } catch {
    pids = [];
  }
  const nextProcs = /* @__PURE__ */ new Map();
  const apps = /* @__PURE__ */ new Map();
  let totalProcesses = 0;
  for (const pid of pids) {
    const result = readProcSample(pid, cores, now);
    if (!result) continue;
    nextProcs.set(pid, result.snapshot);
    totalProcesses += 1;
    const { name, cpuPercent: procCpu, memoryBytes } = result.sample;
    const net4 = socketStats.get(pid);
    const app = apps.get(name) ?? {
      name,
      processCount: 0,
      cpuPercent: 0,
      memoryBytes: 0,
      memoryPercent: 0,
      rxBytesPerSec: 0,
      txBytesPerSec: 0,
      connections: 0
    };
    app.processCount += 1;
    app.cpuPercent += procCpu;
    app.memoryBytes += memoryBytes;
    app.rxBytesPerSec += net4?.recvPerSec ?? 0;
    app.txBytesPerSec += net4?.sentPerSec ?? 0;
    app.connections += net4?.connections ?? 0;
    apps.set(name, app);
  }
  previousProcs = nextProcs;
  previousProcAt = now;
  const appList = Array.from(apps.values()).map((app) => ({
    ...app,
    cpuPercent: Math.round(app.cpuPercent * 100) / 100,
    memoryPercent: memory.totalBytes > 0 ? Math.round(app.memoryBytes / memory.totalBytes * 1e4) / 100 : 0
  }));
  appList.sort((a, b) => b.cpuPercent - a.cpuPercent || b.memoryBytes - a.memoryBytes || a.name.localeCompare(b.name));
  const rxRates = networkStats.map((nic) => nic.rxBytesPerSec).filter((v) => v !== null);
  const txRates = networkStats.map((nic) => nic.txBytesPerSec).filter((v) => v !== null);
  const rxTotals = networkStats.map((nic) => nic.rxTotalBytes).filter((v) => v !== null);
  const txTotals = networkStats.map((nic) => nic.txTotalBytes).filter((v) => v !== null);
  return {
    cpuPercent,
    cores,
    loadAverage: os3.loadavg().map((value) => Math.round(value * 100) / 100),
    memory,
    network: {
      rxBytesPerSec: rxRates.length > 0 ? rxRates.reduce((sum, value) => sum + value, 0) : null,
      txBytesPerSec: txRates.length > 0 ? txRates.reduce((sum, value) => sum + value, 0) : null,
      rxTotalBytes: rxTotals.length > 0 ? rxTotals.reduce((sum, value) => sum + value, 0) : null,
      txTotalBytes: txTotals.length > 0 ? txTotals.reduce((sum, value) => sum + value, 0) : null
    },
    totalProcesses,
    apps: appList,
    updatedAt: new Date(now).toISOString()
  };
}

// server/routers.ts
var liveConversionJobs = /* @__PURE__ */ new Map();
function emptyConversionJob() {
  return {
    running: false,
    total: 0,
    done: 0,
    converted: 0,
    already: 0,
    failed: 0,
    currentEpisodeId: null,
    currentFilename: null,
    currentPercent: 0,
    items: [],
    interrupted: false,
    startedAt: null,
    finishedAt: null
  };
}
function conversionJobFromRow(row) {
  let items = [];
  try {
    const parsed = JSON.parse(row.items);
    if (Array.isArray(parsed)) {
      items = parsed.filter(
        (item) => typeof item === "object" && item !== null && typeof item.episodeId === "number"
      );
    }
  } catch {
    items = [];
  }
  return {
    running: row.running,
    total: row.total,
    done: row.done,
    converted: row.converted,
    already: row.already,
    failed: row.failed,
    currentEpisodeId: row.currentEpisodeId ?? null,
    currentFilename: row.currentFilename ?? null,
    currentPercent: row.currentPercent,
    items,
    interrupted: row.interrupted,
    startedAt: row.startedAt ?? null,
    finishedAt: row.finishedAt ?? null
  };
}
async function saveConversionJob(channelId, job) {
  const db = getDb();
  if (!db) return;
  const values = {
    running: job.running,
    total: job.total,
    done: job.done,
    converted: job.converted,
    already: job.already,
    failed: job.failed,
    currentEpisodeId: job.currentEpisodeId,
    currentFilename: job.currentFilename,
    currentPercent: job.currentPercent,
    items: JSON.stringify(job.items),
    interrupted: job.interrupted,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt
  };
  try {
    const existing = await db.select({ id: conversionJobs.id }).from(conversionJobs).where(eq6(conversionJobs.channelId, channelId)).limit(1);
    if (existing.length === 0) {
      await db.insert(conversionJobs).values({ channelId, ...values });
    } else {
      await db.update(conversionJobs).set(values).where(eq6(conversionJobs.channelId, channelId));
    }
  } catch (error) {
    console.warn(`[Conversion] Could not persist job for channel ${channelId}:`, error.message);
  }
}
function isValidIpv4(value) {
  const octets = value.split(".");
  return octets.length === 4 && octets.every(
    (octet) => /^\d{1,3}$/.test(octet) && (octet === "0" || !octet.startsWith("0")) && Number(octet) >= 0 && Number(octet) <= 255
  );
}
var appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query((opts) => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true };
    })
  }),
  // ─── Channels ─────────────────────────────────────────────────────────────
  channels: router({
    list: publicProcedure.query(async () => {
      const db = getDb();
      if (!db) return [];
      const rows = await db.select().from(channels).orderBy(asc3(channels.channelNumber));
      return rows.map((ch) => {
        const state = streamEngine.getState(ch.id);
        return {
          ...ch,
          status: state?.status ?? ch.status,
          currentEpisodeIndex: state?.currentEpisodeIndex ?? ch.currentEpisodeIndex,
          currentEpisodeName: state?.currentEpisodeName ?? ch.currentEpisodeName ?? "",
          elapsedSeconds: state?.elapsedSeconds ?? ch.elapsedSeconds,
          totalSeconds: state?.totalSeconds ?? ch.totalSeconds
        };
      });
    }),
    get: publicProcedure.input(z3.object({ id: z3.number() })).query(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      const [ch] = await db.select().from(channels).where(eq6(channels.id, input.id)).limit(1);
      if (!ch) throw new TRPCError3({ code: "NOT_FOUND" });
      const state = streamEngine.getState(ch.id);
      return {
        ...ch,
        status: state?.status ?? ch.status,
        currentEpisodeIndex: state?.currentEpisodeIndex ?? ch.currentEpisodeIndex,
        currentEpisodeName: state?.currentEpisodeName ?? ch.currentEpisodeName ?? "",
        elapsedSeconds: state?.elapsedSeconds ?? ch.elapsedSeconds,
        totalSeconds: state?.totalSeconds ?? ch.totalSeconds
      };
    }),
    create: publicProcedure.input(
      z3.object({
        name: z3.string().trim().min(1, "Channel name is required").max(60),
        channelNumber: z3.number().int().min(1).max(1e3).optional(),
        folderPath: z3.string().optional(),
        streamUrl: z3.string().trim().max(2048).optional()
      })
    ).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      const existing = await db.select({ channelNumber: channels.channelNumber }).from(channels);
      const used = new Set(existing.map((c) => c.channelNumber));
      let channelNumber = input.channelNumber;
      if (channelNumber === void 0) {
        channelNumber = 1;
        while (used.has(channelNumber)) channelNumber += 1;
      } else if (used.has(channelNumber)) {
        throw new TRPCError3({
          code: "CONFLICT",
          message: `Channel number ${channelNumber} is already in use`
        });
      }
      const streamUrl = input.streamUrl?.trim() || null;
      if (streamUrl && !/^https?:\/\//i.test(streamUrl)) {
        throw new TRPCError3({ code: "BAD_REQUEST", message: "Live stream URL must start with http:// or https://" });
      }
      const uploadFolder = await ensureChannelUploadFolder(channelNumber);
      await db.insert(channels).values({
        name: input.name,
        channelNumber,
        folderPath: input.folderPath?.trim() || uploadFolder || null,
        streamUrl,
        status: "idle"
      });
      const [created] = await db.select({ id: channels.id, channelNumber: channels.channelNumber }).from(channels).where(eq6(channels.channelNumber, channelNumber)).limit(1);
      if (!created) {
        throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR", message: "Could not create channel" });
      }
      await db.insert(streamConfigs).values({ channelId: created.id });
      return { success: true, id: created.id, channelNumber: created.channelNumber };
    }),
    update: publicProcedure.input(
      z3.object({
        id: z3.number(),
        name: z3.string().trim().min(1, "Channel name is required").max(60).optional(),
        folderPath: z3.string().optional(),
        streamUrl: z3.string().trim().max(2048).nullable().optional(),
        loopEnabled: z3.boolean().optional()
      })
    ).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      const { id, ...data } = input;
      if (data.streamUrl !== void 0) {
        data.streamUrl = data.streamUrl?.trim() || null;
        if (data.streamUrl && !/^https?:\/\//i.test(data.streamUrl)) {
          throw new TRPCError3({ code: "BAD_REQUEST", message: "Live stream URL must start with http:// or https://" });
        }
      }
      await db.update(channels).set(data).where(eq6(channels.id, id));
      return { success: true };
    }),
    delete: publicProcedure.input(z3.object({ id: z3.number() })).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      const [channel] = await db.select().from(channels).where(eq6(channels.id, input.id)).limit(1);
      if (!channel) throw new TRPCError3({ code: "NOT_FOUND", message: "Channel not found" });
      await streamEngine.stopChannel(input.id);
      await db.delete(episodes).where(eq6(episodes.channelId, input.id));
      await db.delete(streamConfigs).where(eq6(streamConfigs.channelId, input.id));
      await db.delete(streamLogs).where(eq6(streamLogs.channelId, input.id));
      await db.delete(conversionJobs).where(eq6(conversionJobs.channelId, input.id));
      await db.delete(channels).where(eq6(channels.id, input.id));
      liveConversionJobs.delete(input.id);
      return { success: true, name: channel.name, channelNumber: channel.channelNumber };
    }),
    start: publicProcedure.input(z3.object({ id: z3.number() })).mutation(async ({ input }) => {
      return streamEngine.startChannel(input.id);
    }),
    stop: publicProcedure.input(z3.object({ id: z3.number() })).mutation(async ({ input }) => {
      return streamEngine.stopChannel(input.id);
    }),
    restart: publicProcedure.input(z3.object({ id: z3.number() })).mutation(async ({ input }) => {
      return streamEngine.restartChannel(input.id);
    }),
    skipEpisode: publicProcedure.input(z3.object({ id: z3.number() })).mutation(async ({ input }) => {
      return streamEngine.skipEpisode(input.id);
    }),
    playEpisode: publicProcedure.input(z3.object({ id: z3.number(), episodeId: z3.number() })).mutation(async ({ input }) => {
      return streamEngine.playEpisode(input.id, input.episodeId);
    }),
    resume: publicProcedure.input(z3.object({ id: z3.number() })).mutation(async ({ input }) => {
      return streamEngine.resumeChannel(input.id);
    }),
    resumeAll: publicProcedure.mutation(async () => {
      return streamEngine.resumeAll();
    }),
    startAll: publicProcedure.mutation(async () => {
      await streamEngine.startAll();
      return { success: true };
    }),
    stopAll: publicProcedure.mutation(async () => {
      await streamEngine.stopAll();
      return { success: true };
    }),
    liveStates: publicProcedure.query(() => {
      return streamEngine.getAllStates();
    })
  }),
  // ─── Episodes ─────────────────────────────────────────────────────────────
  episodes: router({
    list: publicProcedure.input(z3.object({ channelId: z3.number() })).query(async ({ input }) => {
      const db = getDb();
      if (!db) return [];
      const logoApplied = streamEngine.isLogoOverlayEnabled();
      const rows = await db.select().from(episodes).where(eq6(episodes.channelId, input.channelId)).orderBy(asc3(episodes.sortOrder));
      return rows.map((ep) => ({ ...ep, logoApplied }));
    }),
    add: publicProcedure.input(
      z3.object({
        channelId: z3.number(),
        filename: z3.string(),
        filePath: z3.string(),
        sortOrder: z3.number().default(0),
        durationSeconds: z3.number().default(0)
      })
    ).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      await db.insert(episodes).values(input);
      streamEngine.schedulePlaylistRefresh(input.channelId);
      return { success: true };
    }),
    addBatch: publicProcedure.input(
      z3.object({
        channelId: z3.number(),
        files: z3.array(
          z3.object({
            filename: z3.string(),
            filePath: z3.string(),
            durationSeconds: z3.number().default(0)
          })
        )
      })
    ).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      const reference = await referenceRasterForChannel(input.channelId);
      await db.delete(episodes).where(eq6(episodes.channelId, input.channelId));
      const prepared = [];
      for (const file of input.files) {
        try {
          const playable = await preparePlayableFile(file.filePath, reference);
          prepared.push({
            filename: file.filename,
            filePath: playable.path,
            durationSeconds: playable.durationSeconds || file.durationSeconds
          });
        } catch (error) {
          throw new TRPCError3({
            code: "BAD_REQUEST",
            message: `${file.filename}: ${error.message}`
          });
        }
      }
      if (prepared.length > 0) {
        await db.insert(episodes).values(
          prepared.map((f, i) => ({
            channelId: input.channelId,
            filename: f.filename,
            filePath: f.filePath,
            sortOrder: i,
            durationSeconds: f.durationSeconds
          }))
        );
      }
      await streamEngine.addLog(input.channelId, "info", `Playlist updated: ${input.files.length} episodes`);
      streamEngine.schedulePlaylistRefresh(input.channelId);
      return { success: true };
    }),
    // One-time cleanup for playlists imported before conversion existed:
    // convert every episode the concat demuxer cannot play to H.264/AAC.
    // Encoding takes minutes for long files, so the job runs in the background
    // and reports per-episode progress to the channel log.
    convertAll: publicProcedure.input(z3.object({ channelId: z3.number() })).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      if (liveConversionJobs.get(input.channelId)?.running) {
        throw new TRPCError3({
          code: "BAD_REQUEST",
          message: "A playlist conversion is already running for this channel"
        });
      }
      const rows = await db.select().from(episodes).where(eq6(episodes.channelId, input.channelId)).orderBy(asc3(episodes.sortOrder));
      const job = {
        ...emptyConversionJob(),
        running: rows.length > 0,
        total: rows.length,
        items: rows.map((row) => ({ episodeId: row.id, state: "pending" })),
        startedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      liveConversionJobs.set(input.channelId, job);
      await saveConversionJob(input.channelId, job);
      if (rows.length === 0) return { started: false, total: 0 };
      void (async () => {
        const startedAt = Date.now();
        let lastSavedAt = 0;
        await streamEngine.addLog(
          input.channelId,
          "info",
          `Playlist conversion started: ${rows.length} episode(s)`
        );
        try {
          const reference = await referenceRasterForChannel(input.channelId);
          for (let index = 0; index < rows.length; index++) {
            const ep = rows[index];
            const item = job.items[index];
            if (item) item.state = "converting";
            job.currentEpisodeId = ep.id;
            job.currentFilename = ep.filename;
            job.currentPercent = 0;
            await saveConversionJob(input.channelId, job);
            await streamEngine.addLog(
              input.channelId,
              "info",
              `Converting ${index + 1}/${rows.length}: ${ep.filename}`
            );
            try {
              const playable = await preparePlayableFile(ep.filePath, reference, (percent) => {
                job.currentPercent = percent;
                if (Date.now() - lastSavedAt < 2e3) return;
                lastSavedAt = Date.now();
                void saveConversionJob(input.channelId, job);
              });
              if (!playable.transcoded) {
                if (item) item.state = "already";
                job.already += 1;
                await streamEngine.addLog(
                  input.channelId,
                  "debug",
                  `Already playable: ${ep.filename}`
                );
              } else {
                await db.update(episodes).set({
                  filePath: playable.path,
                  durationSeconds: playable.durationSeconds || ep.durationSeconds
                }).where(eq6(episodes.id, ep.id));
                if (item) item.state = "done";
                job.converted += 1;
                await streamEngine.addLog(
                  input.channelId,
                  "info",
                  `Converted ${index + 1}/${rows.length}: ${ep.filename} \u2192 ${playable.path}`
                );
              }
            } catch (error) {
              if (item) item.state = "failed";
              job.failed += 1;
              await streamEngine.addLog(
                input.channelId,
                "error",
                `Conversion failed: ${ep.filename}: ${error.message}`
              );
            }
            job.done += 1;
            job.currentEpisodeId = null;
            job.currentFilename = null;
            job.currentPercent = 0;
            await saveConversionJob(input.channelId, job);
          }
        } catch (error) {
          job.failed = job.total;
          await streamEngine.addLog(
            input.channelId,
            "error",
            `Playlist conversion aborted: ${error.message}`
          );
        } finally {
          job.running = false;
          job.finishedAt = (/* @__PURE__ */ new Date()).toISOString();
          job.currentEpisodeId = null;
          job.currentFilename = null;
          job.currentPercent = 0;
          await saveConversionJob(input.channelId, job);
          await streamEngine.addLog(
            input.channelId,
            "info",
            `Playlist conversion finished: ${job.converted} converted, ${job.already} already playable` + (job.failed > 0 ? `, ${job.failed} failed` : "") + ` (${Math.round((Date.now() - startedAt) / 1e3)}s)`
          );
        }
      })();
      return { started: true, total: rows.length };
    }),
    conversionStatus: publicProcedure.input(z3.object({ channelId: z3.number() })).query(async ({ input }) => {
      const live = liveConversionJobs.get(input.channelId);
      if (live) return live;
      const db = getDb();
      if (!db) return emptyConversionJob();
      const [row] = await db.select().from(conversionJobs).where(eq6(conversionJobs.channelId, input.channelId)).limit(1);
      if (!row) return emptyConversionJob();
      const job = conversionJobFromRow(row);
      if (!job.running) return job;
      job.running = false;
      job.interrupted = true;
      job.currentEpisodeId = null;
      job.currentFilename = null;
      job.currentPercent = 0;
      job.items = job.items.map(
        (item) => item.state === "converting" ? { ...item, state: "interrupted" } : item
      );
      await saveConversionJob(input.channelId, job);
      await streamEngine.addLog(
        input.channelId,
        "warn",
        `Playlist conversion was interrupted by a server restart: ${job.done}/${job.total} episode(s) finished. Run Make Playlist-Safe again to resume.`
      );
      return job;
    }),
    remove: publicProcedure.input(z3.object({ id: z3.number() })).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      await db.delete(episodes).where(eq6(episodes.id, input.id));
      return { success: true };
    }),
    reorder: publicProcedure.input(
      z3.object({
        channelId: z3.number(),
        orderedIds: z3.array(z3.number())
      })
    ).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      for (let i = 0; i < input.orderedIds.length; i++) {
        await db.update(episodes).set({ sortOrder: i }).where(eq6(episodes.id, input.orderedIds[i]));
      }
      return { success: true };
    }),
    // Append-mode import: scans a folder and adds only NEW files (skips duplicates by filePath)
    importFromFolder: publicProcedure.input(
      z3.object({
        channelId: z3.number(),
        folderPath: z3.string()
      })
    ).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      let scannedFiles = [];
      try {
        const files = await readdir2(input.folderPath);
        scannedFiles = files.filter((f) => isVideoFile(f)).sort().map((f) => ({
          filename: f,
          filePath: join10(input.folderPath, f)
        }));
      } catch {
        throw new TRPCError3({ code: "BAD_REQUEST", message: `Cannot read folder: ${input.folderPath}` });
      }
      if (scannedFiles.length === 0) {
        return { added: 0, skipped: 0, total: 0 };
      }
      let reference = await referenceRasterForChannel(input.channelId);
      const scannedWithDuration = [];
      for (const file of scannedFiles) {
        try {
          const playable = await preparePlayableFile(file.filePath, reference);
          reference ??= playable.raster ?? void 0;
          scannedWithDuration.push({
            filename: file.filename,
            filePath: playable.path,
            durationSeconds: playable.durationSeconds
          });
        } catch {
        }
      }
      const existing = await db.select({ filePath: episodes.filePath }).from(episodes).where(eq6(episodes.channelId, input.channelId));
      const existingPaths = new Set(existing.map((e) => e.filePath));
      const newFiles = scannedWithDuration.filter((f) => !existingPaths.has(f.filePath));
      const skipped = scannedFiles.length - newFiles.length;
      const existingEps = await db.select({ sortOrder: episodes.sortOrder }).from(episodes).where(eq6(episodes.channelId, input.channelId)).orderBy(desc2(episodes.sortOrder)).limit(1);
      const maxOrder = existingEps[0]?.sortOrder ?? -1;
      if (newFiles.length > 0) {
        await db.insert(episodes).values(
          newFiles.map((f, i) => ({
            channelId: input.channelId,
            filename: f.filename,
            filePath: f.filePath,
            sortOrder: maxOrder + 1 + i,
            durationSeconds: f.durationSeconds
          }))
        );
      }
      await streamEngine.addLog(
        input.channelId,
        "info",
        `Folder scan: ${newFiles.length} new episodes added, ${skipped} already existed (folder: ${input.folderPath})`
      );
      if (newFiles.length > 0) streamEngine.schedulePlaylistRefresh(input.channelId);
      return { added: newFiles.length, skipped, total: scannedFiles.length };
    }),
    clearAll: publicProcedure.input(z3.object({ channelId: z3.number() })).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      await db.delete(episodes).where(eq6(episodes.channelId, input.channelId));
      await streamEngine.addLog(input.channelId, "info", "All episodes cleared");
      return { success: true };
    })
  }),
  // ─── Stream Config ─────────────────────────────────────────────────────────
  streamConfig: router({
    get: publicProcedure.input(z3.object({ channelId: z3.number() })).query(async ({ input }) => {
      const db = getDb();
      if (!db) return null;
      const [cfg] = await db.select().from(streamConfigs).where(eq6(streamConfigs.channelId, input.channelId)).limit(1);
      return cfg ?? null;
    }),
    update: publicProcedure.input(
      z3.object({
        channelId: z3.number(),
        outputIp: z3.string().refine(isValidIpv4, "Output IP must be a valid IPv4 address").optional(),
        outputPort: z3.number().min(1).max(65535).optional(),
        bitrateMbps: z3.number().min(5).max(10).optional(),
        resolution: z3.enum(["1080p", "720p", "SD"]).optional(),
        protocol: z3.enum(["rtp", "udp"]).optional(),
        secondaryIp: z3.string().refine(isValidIpv4, "Secondary IP must be a valid IPv4 address").nullable().optional(),
        secondaryPort: z3.number().min(1).max(65535).nullable().optional()
      })
    ).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      const { channelId, ...data } = input;
      if (data.outputIp && !isMulticastIpv4(data.outputIp) && !findLocalTarget(data.outputIp)) {
        throw new TRPCError3({ code: "BAD_REQUEST", message: unreachableMessage(data.outputIp) });
      }
      if (data.secondaryIp && !isMulticastIpv4(data.secondaryIp) && !findLocalTarget(data.secondaryIp)) {
        throw new TRPCError3({ code: "BAD_REQUEST", message: unreachableMessage(data.secondaryIp) });
      }
      const existing = await db.select().from(streamConfigs).where(eq6(streamConfigs.channelId, channelId)).limit(1);
      if (existing.length === 0) {
        await db.insert(streamConfigs).values({ channelId, ...data });
      } else {
        await db.update(streamConfigs).set(data).where(eq6(streamConfigs.channelId, channelId));
      }
      await streamEngine.addLog(channelId, "info", `Stream config updated`);
      return { success: true };
    }),
    // Send a short test stream to the saved destination and report the traffic
    // that actually left each interface.
    testOutput: publicProcedure.input(z3.object({ channelId: z3.number() })).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      const [config] = await db.select().from(streamConfigs).where(eq6(streamConfigs.channelId, input.channelId)).limit(1);
      if (!config) {
        throw new TRPCError3({ code: "NOT_FOUND", message: "Save a stream config for this channel first" });
      }
      const target = findLocalTarget(config.outputIp);
      if (!target) {
        throw new TRPCError3({ code: "BAD_REQUEST", message: unreachableMessage(config.outputIp) });
      }
      const [nic] = await db.select().from(qamConfig).limit(1);
      const savedSourceIp = nic?.sourceIp?.trim();
      const sourceIp = savedSourceIp && localTargets().some((entry) => entry.address === savedSourceIp) && findLocalTarget(config.outputIp)?.name === localTargets().find((entry) => entry.address === savedSourceIp)?.name ? savedSourceIp : target.address;
      const result = await runOutputTest({
        outputIp: config.outputIp,
        outputPort: config.outputPort,
        bitrateMbps: config.bitrateMbps,
        resolution: config.resolution,
        sourceIp
      });
      await streamEngine.addLog(
        input.channelId,
        result.ok ? "info" : "warn",
        `Output test: ${result.message}`
      );
      return result;
    }),
    // Stop every stream and blank every destination, so no channel claims an
    // output until the modulator is plugged in and its IP is picked again.
    clearAll: publicProcedure.mutation(async () => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      const configs = await db.select().from(streamConfigs);
      for (const config of configs) {
        try {
          await streamEngine.stopChannel(config.channelId);
        } catch {
        }
      }
      await db.update(streamConfigs).set({ outputIp: "", outputPort: 0, secondaryIp: null, secondaryPort: null });
      for (const config of configs) {
        await streamEngine.addLog(
          config.channelId,
          "info",
          "Output destination cleared \u2014 pick the modulator IP and port again"
        );
      }
      return { cleared: configs.length };
    }),
    listAll: publicProcedure.query(async () => {
      const db = getDb();
      if (!db) return [];
      return db.select().from(streamConfigs);
    }),
    getFfmpegCommand: publicProcedure.input(z3.object({ channelId: z3.number() })).query(async ({ input }) => {
      const db = getDb();
      if (!db) return "";
      const [cfg] = await db.select().from(streamConfigs).where(eq6(streamConfigs.channelId, input.channelId)).limit(1);
      if (!cfg) return "";
      const [ch] = await db.select().from(channels).where(eq6(channels.id, input.channelId)).limit(1);
      let filePath = ch?.streamUrl?.trim() ?? "";
      const live = filePath.length > 0;
      if (!live) {
        const allEps = await db.select().from(episodes).where(eq6(episodes.channelId, input.channelId)).orderBy(asc3(episodes.sortOrder)).limit(1);
        const ep = allEps[0];
        if (!ep) {
          console.log(`[FFmpeg] No episodes found for channel ${input.channelId}`);
        } else {
          console.log(`[FFmpeg] Using episode: ${ep.filePath}`);
        }
        filePath = ep?.filePath ?? "D:\\channels\\channel1\\S01E001.mp4";
        if (ep?.filePath) {
          const match = ep.filePath.match(/S\d{2}E\d{3}/);
          if (match) {
            const dir = ep.filePath.substring(0, ep.filePath.lastIndexOf("\\") + 1);
            filePath = dir + match[0] + ".mp4";
          }
        }
      }
      const qamRows = await db.select().from(qamConfig).limit(1);
      const sourceIp = qamRows[0]?.sourceIp ?? "";
      const cmd = streamEngine.buildFfmpegCommand(
        filePath,
        cfg.outputIp,
        cfg.outputPort,
        cfg.bitrateMbps,
        cfg.resolution,
        cfg.protocol,
        sourceIp,
        live
      );
      return cmd.replace(/-c:a aac/g, "-c:a libmp3lame");
    })
  }),
  // ─── NIC Config (stores selected network interface for stream binding) ────────
  nicConfig: router({
    // Used to persist selected NIC (sourceIp + selectedNicName) — no QAM params needed
    getConfig: publicProcedure.query(async () => {
      const db = getDb();
      if (!db) return null;
      const rows = await db.select().from(qamConfig).limit(1);
      if (rows.length === 0) {
        await db.insert(qamConfig).values({
          frequencyMhz: 114,
          symbolRateKs: 6875,
          modulation: "QAM256"
        });
        const [row] = await db.select().from(qamConfig).limit(1);
        return row ?? null;
      }
      return rows[0];
    })
  }),
  // ─── Network Interfaces ──────────────────────────────────────────────────────
  network: router({
    listInterfaces: publicProcedure.query(async () => {
      const db = getDb();
      const outputIps = db ? (await db.select().from(streamConfigs)).map((row) => row.outputIp).filter(Boolean) : [];
      const recommended = targetForOutputs(outputIps);
      const nets = networkInterfaces4();
      const result = [];
      for (const [name, addrs] of Object.entries(nets)) {
        if (!addrs) continue;
        for (const addr of addrs) {
          if (addr.family === "IPv4") {
            result.push({
              name,
              address: addr.address,
              mac: addr.mac,
              family: addr.family,
              internal: addr.internal,
              netmask: addr.netmask,
              subnet: subnetLabel(addr.address, addr.netmask),
              recommended: recommended?.name === name && recommended?.address === addr.address,
              reachable: outputIps.some((ip) => inSameSubnet(ip, addr.address, addr.netmask)),
              usb: isUsbInterface(name)
            });
          }
        }
      }
      const named = new Set(result.map((entry) => entry.name));
      const candidates = /* @__PURE__ */ new Map();
      for (const [name, addrs] of Object.entries(nets)) {
        candidates.set(name, addrs?.[0]?.mac ?? "");
      }
      try {
        for (const name of await readdir2("/sys/class/net")) {
          if (candidates.has(name)) continue;
          let mac = "";
          try {
            mac = (await readFile3(`/sys/class/net/${name}/address`, "utf8")).trim();
          } catch {
          }
          candidates.set(name, mac);
        }
      } catch {
      }
      for (const [name, mac] of Array.from(candidates.entries())) {
        if (name === "lo" || named.has(name)) continue;
        result.push({
          name,
          address: "",
          mac,
          family: "IPv4",
          internal: false,
          netmask: "",
          subnet: "",
          recommended: false,
          reachable: false,
          usb: isUsbInterface(name)
        });
      }
      return result.sort((a, b) => {
        if (a.internal !== b.internal) return a.internal ? 1 : -1;
        if (a.usb !== b.usb) return a.usb ? 1 : -1;
        if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    }),
    // Sweep the network of every local interface and return the devices that
    // answered, so the modulator can be picked from a list after it is plugged
    // in instead of typing an address from memory.
    discover: publicProcedure.mutation(async () => discoverModulators()),
    // Pick and persist the interface that can actually reach the configured
    // stream outputs — no manual selection needed.
    autoSelect: publicProcedure.mutation(async () => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      const configs = await db.select().from(streamConfigs);
      const outputIps = configs.map((config) => config.outputIp).filter((ip) => ip && ip.trim());
      const candidates = localTargets().filter(
        (entry) => outputIps.some((ip) => inSameSubnet(ip, entry.address, entry.netmask))
      );
      const verified = candidates.find((candidate) => {
        const outputIp = outputIps.find(
          (ip) => inSameSubnet(ip, candidate.address, candidate.netmask)
        );
        if (!outputIp) return false;
        const device = routeDeviceFor(outputIp, candidate.address);
        return device === void 0 || device === candidate.name;
      });
      const target = verified ?? candidates[0];
      if (!target) {
        const available = localTargets().map((entry) => `${entry.name} ${entry.address} (${entry.subnet})`).join(", ") || "none";
        throw new TRPCError3({
          code: "PRECONDITION_FAILED",
          message: `No interface can reach the configured outputs (${outputIps.join(", ") || "none configured"}). Interfaces on this server: ${available}`
        });
      }
      const [nicRow] = await db.select().from(qamConfig).limit(1);
      if (nicRow) {
        await db.update(qamConfig).set({ sourceIp: target.address, selectedNicName: target.name }).where(eq6(qamConfig.id, nicRow.id));
      } else {
        await db.insert(qamConfig).values({
          frequencyMhz: 114,
          symbolRateKs: 6875,
          modulation: "QAM256",
          sourceIp: target.address,
          selectedNicName: target.name
        });
      }
      return {
        nicName: target.name,
        sourceIp: target.address,
        subnet: target.subnet,
        matchedOutputs: outputIps.filter((ip) => inSameSubnet(ip, target.address, target.netmask))
      };
    }),
    selectInterface: publicProcedure.input(
      z3.object({
        nicName: z3.string(),
        sourceIp: z3.string().min(1, "That interface has no IPv4 address yet")
      })
    ).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      if (isUsbInterface(input.nicName)) {
        throw new TRPCError3({
          code: "PRECONDITION_FAILED",
          message: `${input.nicName} is a USB network adapter \u2014 outputs use the built-in PCI network card. Select that card instead.`
        });
      }
      const self = localTargets().find((entry) => entry.address === input.sourceIp);
      if (self) {
        const configs = await db.select().from(streamConfigs);
        const outputsOnCard = Array.from(
          new Set(
            configs.map((config) => config.outputIp?.trim()).filter(
              (ip) => Boolean(ip) && inSameSubnet(ip, self.address, self.netmask)
            )
          )
        );
        for (const outputIp of outputsOnCard) {
          const device = routeDeviceFor(outputIp, input.sourceIp);
          if (device && device !== input.nicName) {
            throw new TRPCError3({
              code: "PRECONDITION_FAILED",
              message: `${input.nicName} (${input.sourceIp}) is not the interface that carries traffic to ${outputIp} \u2014 the kernel sends it via ${device}. Select ${device} so the modulator receives the stream.`
            });
          }
        }
      }
      const rows = await db.select().from(qamConfig).limit(1);
      if (rows.length === 0) {
        await db.insert(qamConfig).values({
          frequencyMhz: 114,
          symbolRateKs: 6875,
          modulation: "QAM256",
          sourceIp: input.sourceIp,
          selectedNicName: input.nicName
        });
      } else {
        await db.update(qamConfig).set({ sourceIp: input.sourceIp, selectedNicName: input.nicName }).where(eq6(qamConfig.id, rows[0].id));
      }
      return { success: true, nicName: input.nicName, sourceIp: input.sourceIp };
    })
  }),
  // ─── Folder Scan ────────────────────────────────────────────────────────────
  folderScan: router({
    list: publicProcedure.input(z3.object({ folderPath: z3.string() })).query(async ({ input }) => {
      try {
        const files = await readdir2(input.folderPath);
        const videoFiles = files.filter((f) => isVideoFile(f)).map((f) => ({
          filename: f,
          filePath: join10(input.folderPath, f)
        }));
        const probed = [];
        for (const file of videoFiles) {
          probed.push({
            ...file,
            durationSeconds: await probeDurationSeconds(file.filePath)
          });
        }
        return probed;
      } catch {
        return [];
      }
    })
  }),
  // ─── Data Usage ────────────────────────────────────────────────────────────
  usage: router({
    summary: publicProcedure.query(() => usageSummary())
  }),
  // ─── Download Queue ────────────────────────────────────────────────────────
  downloads: router({
    status: publicProcedure.input(z3.object({ queue: z3.enum(["ar", "en"]).default("ar") }).optional()).query(({ input }) => getDownloadQueueStatus(input?.queue ?? "ar"))
  }),
  // ─── Task Manager ──────────────────────────────────────────────────────────
  taskManager: router({
    status: publicProcedure.query(() => getTaskManagerStatus())
  }),
  // ─── Logs ────────────────────────────────────────────────────────────────────────────
  logs: router({
    list: publicProcedure.input(
      z3.object({
        channelId: z3.number().optional(),
        limit: z3.number().default(100)
      })
    ).query(async ({ input }) => {
      const db = getDb();
      if (!db) return [];
      const query = db.select().from(streamLogs).orderBy(desc2(streamLogs.createdAt)).limit(input.limit);
      if (input.channelId) {
        return db.select().from(streamLogs).where(eq6(streamLogs.channelId, input.channelId)).orderBy(desc2(streamLogs.createdAt)).limit(input.limit);
      }
      return query;
    }),
    clear: publicProcedure.input(z3.object({ channelId: z3.number().optional() })).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      if (input.channelId) {
        await db.delete(streamLogs).where(eq6(streamLogs.channelId, input.channelId));
      }
      return { success: true };
    })
  }),
  // ─── System ────────────────────────────────────────────────────────────────
  systemStatus: router({
    // Live device metrics: CPU, memory, disk and per-interface throughput
    device: publicProcedure.query(() => ({ ...readSystemStats(), history: getMetricHistory(40) })),
    summary: publicProcedure.query(async () => {
      const db = getDb();
      if (!db) return { total: 0, active: 0, idle: 0, error: 0, uptime: 0 };
      const allChannels = await db.select().from(channels);
      const states = streamEngine.getAllStates();
      const active = states.filter((s) => s.status === "active").length;
      const error = states.filter((s) => s.status === "error").length;
      const idle = states.filter((s) => s.status === "idle").length;
      return {
        total: allChannels.length,
        active,
        idle,
        error,
        uptime: process.uptime(),
        nodeVersion: process.version,
        platform: process.platform,
        memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024)
      };
    })
  })
});

// server/_core/context.ts
async function createContext(opts) {
  let user = null;
  try {
    user = await sdk.authenticateRequest(opts.req);
  } catch (error) {
    user = null;
  }
  return {
    req: opts.req,
    res: opts.res,
    user
  };
}

// server/_core/vite.ts
import express from "express";
import fs9 from "fs";
import { nanoid } from "nanoid";
import path14 from "path";
import { createServer as createViteServer } from "vite";

// vite.config.ts
import { jsxLocPlugin } from "@builder.io/vite-plugin-jsx-loc";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import fs8 from "node:fs";
import path13 from "node:path";
import { defineConfig } from "vite";
import { vitePluginManusRuntime } from "vite-plugin-manus-runtime";
var PROJECT_ROOT = import.meta.dirname;
var LOG_DIR = path13.join(PROJECT_ROOT, ".manus-logs");
var MAX_LOG_SIZE_BYTES = 1 * 1024 * 1024;
var TRIM_TARGET_BYTES = Math.floor(MAX_LOG_SIZE_BYTES * 0.6);
function ensureLogDir() {
  if (!fs8.existsSync(LOG_DIR)) {
    fs8.mkdirSync(LOG_DIR, { recursive: true });
  }
}
function trimLogFile(logPath, maxSize) {
  try {
    if (!fs8.existsSync(logPath) || fs8.statSync(logPath).size <= maxSize) {
      return;
    }
    const lines = fs8.readFileSync(logPath, "utf-8").split("\n");
    const keptLines = [];
    let keptBytes = 0;
    const targetSize = TRIM_TARGET_BYTES;
    for (let i = lines.length - 1; i >= 0; i--) {
      const lineBytes = Buffer.byteLength(`${lines[i]}
`, "utf-8");
      if (keptBytes + lineBytes > targetSize) break;
      keptLines.unshift(lines[i]);
      keptBytes += lineBytes;
    }
    fs8.writeFileSync(logPath, keptLines.join("\n"), "utf-8");
  } catch {
  }
}
function writeToLogFile(source, entries) {
  if (entries.length === 0) return;
  ensureLogDir();
  const logPath = path13.join(LOG_DIR, `${source}.log`);
  const lines = entries.map((entry) => {
    const ts = (/* @__PURE__ */ new Date()).toISOString();
    return `[${ts}] ${JSON.stringify(entry)}`;
  });
  fs8.appendFileSync(logPath, `${lines.join("\n")}
`, "utf-8");
  trimLogFile(logPath, MAX_LOG_SIZE_BYTES);
}
function vitePluginManusDebugCollector() {
  return {
    name: "manus-debug-collector",
    transformIndexHtml(html) {
      if (process.env.NODE_ENV === "production") {
        return html;
      }
      return {
        html,
        tags: [
          {
            tag: "script",
            attrs: {
              src: "/__manus__/debug-collector.js",
              defer: true
            },
            injectTo: "head"
          }
        ]
      };
    },
    configureServer(server) {
      server.middlewares.use("/__manus__/logs", (req, res, next) => {
        if (req.method !== "POST") {
          return next();
        }
        const handlePayload = (payload) => {
          if (payload.consoleLogs?.length > 0) {
            writeToLogFile("browserConsole", payload.consoleLogs);
          }
          if (payload.networkRequests?.length > 0) {
            writeToLogFile("networkRequests", payload.networkRequests);
          }
          if (payload.sessionEvents?.length > 0) {
            writeToLogFile("sessionReplay", payload.sessionEvents);
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: true }));
        };
        const reqBody = req.body;
        if (reqBody && typeof reqBody === "object") {
          try {
            handlePayload(reqBody);
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: false, error: String(e) }));
          }
          return;
        }
        let body = "";
        req.on("data", (chunk) => {
          body += chunk.toString();
        });
        req.on("end", () => {
          try {
            const payload = JSON.parse(body);
            handlePayload(payload);
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: false, error: String(e) }));
          }
        });
      });
    }
  };
}
var plugins = [react(), tailwindcss(), jsxLocPlugin(), vitePluginManusRuntime(), vitePluginManusDebugCollector()];
var vite_config_default = defineConfig({
  plugins,
  resolve: {
    alias: {
      "@": path13.resolve(import.meta.dirname, "client", "src"),
      "@shared": path13.resolve(import.meta.dirname, "shared"),
      "@assets": path13.resolve(import.meta.dirname, "attached_assets")
    }
  },
  envDir: path13.resolve(import.meta.dirname),
  root: path13.resolve(import.meta.dirname, "client"),
  publicDir: path13.resolve(import.meta.dirname, "client", "public"),
  build: {
    outDir: path13.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true
  },
  server: {
    host: true,
    allowedHosts: [
      ".manuspre.computer",
      ".manus.computer",
      ".manus-asia.computer",
      ".manuscomputer.ai",
      ".manusvm.computer",
      "localhost",
      "127.0.0.1"
    ],
    fs: {
      strict: true,
      deny: ["**/.*"]
    }
  }
});

// server/_core/vite.ts
async function setupVite(app, server) {
  const serverOptions = {
    middlewareMode: true,
    hmr: { server },
    allowedHosts: true
  };
  const vite = await createViteServer({
    ...vite_config_default,
    configFile: false,
    server: serverOptions,
    appType: "custom"
  });
  app.use(vite.middlewares);
  app.use("*", async (req, res, next) => {
    const url = req.originalUrl;
    try {
      const clientTemplate = path14.resolve(
        import.meta.dirname,
        "../..",
        "client",
        "index.html"
      );
      let template = await fs9.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`
      );
      const page = await vite.transformIndexHtml(url, template);
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e);
      next(e);
    }
  });
}
function serveStatic(app) {
  const distPath = process.env.NODE_ENV === "development" ? path14.resolve(import.meta.dirname, "../..", "dist", "public") : path14.resolve(import.meta.dirname, "public");
  if (!fs9.existsSync(distPath)) {
    console.error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }
  app.use(express.static(distPath));
  app.use("*", (_req, res) => {
    res.sendFile(path14.resolve(distPath, "index.html"));
  });
}

// server/dbInit.ts
import { eq as eq7 } from "drizzle-orm";
var SEED_CHANNELS = [
  { channelNumber: 1, name: "Channel 1", outputIp: "192.168.0.101", outputPort: 1234 }
];
var CHANNEL_SEED_MARKER = "channels_seeded";
var CREATE_SQL = `
CREATE TABLE IF NOT EXISTS \`app_meta\` (
  \`key\` text PRIMARY KEY NOT NULL,
  \`value\` text NOT NULL,
  \`updatedAt\` text DEFAULT (datetime('now')) NOT NULL
);

CREATE TABLE IF NOT EXISTS \`users\` (
  \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  \`openId\` text NOT NULL,
  \`name\` text,
  \`email\` text,
  \`loginMethod\` text,
  \`role\` text DEFAULT 'user' NOT NULL,
  \`createdAt\` text DEFAULT (datetime('now')) NOT NULL,
  \`updatedAt\` text DEFAULT (datetime('now')) NOT NULL,
  \`lastSignedIn\` text DEFAULT (datetime('now')) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS \`users_openId_unique\` ON \`users\` (\`openId\`);

CREATE TABLE IF NOT EXISTS \`channels\` (
  \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  \`channelNumber\` integer NOT NULL,
  \`name\` text NOT NULL,
  \`folderPath\` text,
  \`streamUrl\` text,
  \`loopEnabled\` integer DEFAULT 1 NOT NULL,
  \`status\` text DEFAULT 'idle' NOT NULL,
  \`currentEpisodeIndex\` integer DEFAULT 0 NOT NULL,
  \`currentEpisodeName\` text,
  \`elapsedSeconds\` integer DEFAULT 0 NOT NULL,
  \`totalSeconds\` integer DEFAULT 0 NOT NULL,
  \`createdAt\` text DEFAULT (datetime('now')) NOT NULL,
  \`updatedAt\` text DEFAULT (datetime('now')) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS \`channels_channelNumber_unique\` ON \`channels\` (\`channelNumber\`);

CREATE TABLE IF NOT EXISTS \`episodes\` (
  \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  \`channelId\` integer NOT NULL,
  \`filename\` text NOT NULL,
  \`filePath\` text NOT NULL,
  \`sortOrder\` integer DEFAULT 0 NOT NULL,
  \`durationSeconds\` integer DEFAULT 0 NOT NULL,
  \`createdAt\` text DEFAULT (datetime('now')) NOT NULL
);

CREATE TABLE IF NOT EXISTS \`stream_configs\` (
  \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  \`channelId\` integer NOT NULL,
  \`outputIp\` text DEFAULT '192.168.0.101' NOT NULL,
  \`outputPort\` integer DEFAULT 1234 NOT NULL,
  \`bitrateMbps\` real DEFAULT 5 NOT NULL,
  \`resolution\` text DEFAULT '1080p' NOT NULL,
  \`codec\` text DEFAULT 'h264' NOT NULL,
  \`protocol\` text DEFAULT 'udp' NOT NULL,
  \`createdAt\` text DEFAULT (datetime('now')) NOT NULL,
  \`updatedAt\` text DEFAULT (datetime('now')) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS \`stream_configs_channelId_unique\` ON \`stream_configs\` (\`channelId\`);

CREATE TABLE IF NOT EXISTS \`qam_config\` (
  \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  \`frequencyMhz\` real DEFAULT 114 NOT NULL,
  \`symbolRateKs\` integer DEFAULT 6875 NOT NULL,
  \`modulation\` text DEFAULT 'QAM256' NOT NULL,
  \`deviceIp\` text DEFAULT '192.168.1.1',
  \`devicePort\` integer DEFAULT 80,
  \`deviceUser\` text,
  \`devicePassword\` text,
  \`notes\` text,
  \`sourceIp\` text DEFAULT '',
  \`selectedNicName\` text DEFAULT '',
  \`inputSlots\` integer DEFAULT 32 NOT NULL,
  \`outputSlots\` integer DEFAULT 32 NOT NULL,
  \`updatedAt\` text DEFAULT (datetime('now')) NOT NULL
);

CREATE TABLE IF NOT EXISTS \`qam_channel_map\` (
  \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  \`channelId\` integer NOT NULL,
  \`qamSlot\` integer NOT NULL,
  \`frequency\` real DEFAULT 114 NOT NULL,
  \`updatedAt\` text DEFAULT (datetime('now')) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS \`qam_channel_map_channelId_unique\` ON \`qam_channel_map\` (\`channelId\`);

CREATE TABLE IF NOT EXISTS \`conversion_jobs\` (
  \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  \`channelId\` integer NOT NULL,
  \`running\` integer DEFAULT 0 NOT NULL,
  \`total\` integer DEFAULT 0 NOT NULL,
  \`done\` integer DEFAULT 0 NOT NULL,
  \`converted\` integer DEFAULT 0 NOT NULL,
  \`already\` integer DEFAULT 0 NOT NULL,
  \`failed\` integer DEFAULT 0 NOT NULL,
  \`currentEpisodeId\` integer,
  \`currentFilename\` text,
  \`currentPercent\` integer DEFAULT 0 NOT NULL,
  \`items\` text DEFAULT '[]' NOT NULL,
  \`interrupted\` integer DEFAULT 0 NOT NULL,
  \`startedAt\` text,
  \`finishedAt\` text,
  \`updatedAt\` text DEFAULT (datetime('now')) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS \`conversion_jobs_channelId_unique\` ON \`conversion_jobs\` (\`channelId\`);

CREATE TABLE IF NOT EXISTS \`usage_hourly\` (
  \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  \`channelId\` integer NOT NULL,
  \`hour\` text NOT NULL,
  \`bytes\` integer DEFAULT 0 NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS \`usage_hourly_channel_hour_unique\` ON \`usage_hourly\` (\`channelId\`, \`hour\`);

CREATE TABLE IF NOT EXISTS \`stream_logs\` (
  \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  \`channelId\` integer NOT NULL,
  \`level\` text DEFAULT 'info' NOT NULL,
  \`message\` text NOT NULL,
  \`createdAt\` text DEFAULT (datetime('now')) NOT NULL
);
`;
async function initDatabase() {
  const db = getDb();
  if (!db) {
    console.error("[DB Init] Cannot initialize database");
    return;
  }
  try {
    const statements = CREATE_SQL.split(";").map((s) => s.trim()).filter((s) => s.length > 0);
    for (const stmt of statements) {
      await db.run(stmt);
    }
    console.log("[DB Init] Tables created/verified");
    try {
      await db.run("ALTER TABLE `channels` ADD COLUMN `streamUrl` text");
    } catch {
    }
    for (const statement of [
      "ALTER TABLE `stream_configs` ADD COLUMN `secondaryIp` text",
      "ALTER TABLE `stream_configs` ADD COLUMN `secondaryPort` integer"
    ]) {
      try {
        await db.run(statement);
      } catch {
      }
    }
    for (const column of ["deviceUser", "devicePassword"]) {
      try {
        await db.run(`ALTER TABLE \`qam_config\` ADD COLUMN \`${column}\` text`);
        console.log(`[DB Init] Added qam_config.${column}`);
      } catch {
      }
    }
    for (const column of ["inputSlots", "outputSlots"]) {
      try {
        await db.run(`ALTER TABLE \`qam_config\` ADD COLUMN \`${column}\` integer DEFAULT 32`);
        console.log(`[DB Init] Added qam_config.${column}`);
      } catch {
      }
    }
    try {
      const configs = await db.select().from(streamConfigs);
      for (const cfg of configs) {
        const updates = {};
        if (cfg.outputIp.startsWith("192.168.1.")) {
          updates.outputIp = cfg.outputIp.replace("192.168.1.", "192.168.0.");
        }
        if (cfg.protocol === "rtp") {
          updates.protocol = "udp";
        }
        if (Object.keys(updates).length > 0) {
          await db.update(streamConfigs).set(updates).where(eq7(streamConfigs.id, cfg.id));
          console.log(`[DB Init] Migrated stream config ${cfg.id}: ${JSON.stringify(updates)}`);
        }
      }
    } catch (e) {
      console.warn("[DB Init] Migration step skipped:", e);
    }
    const [seedMarker] = await db.select().from(appMeta).where(eq7(appMeta.key, CHANNEL_SEED_MARKER)).limit(1);
    if (seedMarker) {
      console.log("[DB Init] Channels already seeded \u2014 keeping the current channel list");
    } else {
      const existingChannels = await db.select({ id: channels.id }).from(channels);
      if (existingChannels.length > 0) {
        await db.insert(appMeta).values({ key: CHANNEL_SEED_MARKER, value: "existing-db" });
        console.log(
          `[DB Init] Existing database: keeping ${existingChannels.length} channel(s), not seeding defaults`
        );
      } else {
        for (const seed of SEED_CHANNELS) {
          const [created] = await db.insert(channels).values({
            channelNumber: seed.channelNumber,
            name: seed.name,
            loopEnabled: true,
            status: "idle"
          }).returning();
          if (!created) continue;
          await db.insert(streamConfigs).values({
            channelId: created.id,
            outputIp: seed.outputIp,
            outputPort: seed.outputPort,
            bitrateMbps: 5,
            resolution: "1080p",
            codec: "h264",
            protocol: "udp"
          });
        }
        await db.insert(appMeta).values({ key: CHANNEL_SEED_MARKER, value: "fresh-db" });
        console.log(`[DB Init] Seeded ${SEED_CHANNELS.length} default channels`);
      }
    }
    const seeded = await db.select({ id: channels.id }).from(channels);
    console.log(`[DB Init] Channel list ready (${seeded.length} channel(s))`);
    const nicRows = await db.select().from(qamConfig).limit(1);
    if (nicRows.length === 0) {
      await db.insert(qamConfig).values({
        frequencyMhz: 114,
        symbolRateKs: 6875,
        modulation: "QAM256",
        sourceIp: "",
        selectedNicName: ""
      });
    }
  } catch (error) {
    console.error("[DB Init] Error:", error);
  }
}

// server/_core/index.ts
function isPortAvailable(port) {
  return new Promise((resolve4) => {
    const server = net3.createServer();
    server.listen(port, () => {
      server.close(() => resolve4(true));
    });
    server.on("error", () => resolve4(false));
  });
}
async function findAvailablePort(startPort = 3e3) {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}
var LOCK_FILE = path15.join(process.cwd(), ".playout.lock");
function acquireInstanceLock() {
  const lockPid = () => {
    try {
      return Number(fs10.readFileSync(LOCK_FILE, "utf8").trim());
    } catch {
      return Number.NaN;
    }
  };
  const isAlive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error.code === "EPERM";
    }
  };
  try {
    fs10.writeFileSync(LOCK_FILE, String(process.pid), { flag: "wx" });
  } catch {
    const other = lockPid();
    if (Number.isFinite(other) && other > 0 && isAlive(other)) {
      console.error(
        `[Startup] Another playout server is already running (pid ${other}). Refusing to start a second instance against playout.db.`
      );
      process.exit(1);
    }
    fs10.writeFileSync(LOCK_FILE, String(process.pid));
  }
  const release2 = () => {
    try {
      if (lockPid() === process.pid) fs10.unlinkSync(LOCK_FILE);
    } catch {
    }
  };
  process.once("exit", release2);
  process.once("SIGTERM", () => {
    release2();
    process.exit(0);
  });
  process.once("SIGINT", () => {
    release2();
    process.exit(0);
  });
}
async function startServer() {
  acquireInstanceLock();
  await initDatabase();
  await streamEngine.init();
  const app = express2();
  const server = createServer(app);
  const jsonBody = express2.json({ limit: "50mb" });
  const formBody = express2.urlencoded({ limit: "50mb", extended: true });
  app.use((req, res, next) => {
    const requestPath = req.path;
    const isRawStream = requestPath === "/public/dav" || requestPath.startsWith("/public/dav/") || requestPath === "/public/upload" || requestPath === "/public/buffy-terminal/upload" || requestPath === "/public/api/upload" || requestPath === "/public/api/file" && req.method === "PUT";
    if (isRawStream) {
      next();
      return;
    }
    jsonBody(req, res, (jsonError2) => {
      if (jsonError2) {
        next(jsonError2);
        return;
      }
      formBody(req, res, next);
    });
  });
  registerStorageProxy(app);
  registerOAuthRoutes(app);
  registerUploadRoute(app);
  registerPublicFolderRoute(app);
  registerPublicApiRoute(app);
  registerPublicMcpRoute(app);
  registerPublicWebDavRoute(app);
  registerPublicTerminalProxy(app, server);
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext
    })
  );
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
process.on("unhandledRejection", (reason) => {
  console.error("[Process] Unhandled promise rejection:", reason);
});
startServer().catch(console.error);
