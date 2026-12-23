// server/_core/index.ts
import "dotenv/config";
import express2 from "express";
import { createServer } from "http";
import fs8 from "fs";
import net from "net";
import path10 from "path";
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
  return new Promise((resolve2, reject) => {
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
        resolve2();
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

// server/streamEngine.ts
import { eq as eq4, asc as asc2 } from "drizzle-orm";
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
      await new Promise((resolve2) => setTimeout(resolve2, 400));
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
    const eps = await db.select().from(episodes).where(eq4(episodes.channelId, channelId)).orderBy(asc2(episodes.sortOrder));
    if (eps.length === 0) {
      return { success: false, message: "No episodes configured for this channel" };
    }
    const validEps = eps.filter((ep) => {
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
    const playlistSeconds = validEps.reduce((sum, ep) => sum + ep.durationSeconds, 0);
    let startOffset = 0;
    let startIndex = 0;
    const customStart = options.startIndex !== void 0;
    if (customStart) {
      startIndex = Math.min(
        Math.max(0, Math.floor(options.startIndex)),
        validEps.length - 1
      );
      startOffset = validEps.slice(0, startIndex).reduce((sum, ep) => sum + ep.durationSeconds, 0);
    } else if (options.resume && ch.elapsedSeconds > 0) {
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
    const state = {
      channelId,
      status: "starting",
      currentEpisodeIndex: startIndex,
      currentEpisodeName: validEps[startIndex]?.filename ?? "",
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
      currentEpisodeName: validEps[startIndex]?.filename ?? "",
      elapsedSeconds: startOffset
    }).where(eq4(channels.id, channelId));
    await this.addLog(
      channelId,
      "info",
      customStart ? `Starting channel "${ch.name}" at episode ${startIndex + 1}/${validEps.length}: "${validEps[startIndex]?.filename ?? ""}" \u2192 udp://${config.outputIp}:${config.outputPort}` : startOffset > 0 ? `Resuming channel "${ch.name}" at ${formatClock(startOffset)} \u2014 episode ${startIndex + 1}/${validEps.length} \u2192 udp://${config.outputIp}:${config.outputPort}` : `Starting channel "${ch.name}" with ${validEps.length} episodes \u2192 udp://${config.outputIp}:${config.outputPort}`
    );
    this.spawnConcatProcess(
      channelId,
      config,
      validEps,
      sourceIp,
      loop,
      startOffset,
      customStart ? startIndex : void 0
    );
    this.emit("stateChange", channelId, state);
    return { success: true, message: "Channel starting..." };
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
    const runEps = startIndex > 0 ? eps.slice(startIndex) : eps;
    const partialRun = (seekSeconds > 0 || startIndex > 0) && loop;
    if (partialRun) this.resumeRuns.add(channelId);
    else this.resumeRuns.delete(channelId);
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
      partialRun ? false : loop,
      config.secondaryIp && config.secondaryPort ? { ip: config.secondaryIp, port: config.secondaryPort } : null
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
      await new Promise((resolve2) => setTimeout(resolve2, 300));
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
  buildFfmpegArgs(filePath, outputIp, outputPort, bitrateMbps, resolution, protocol, sourceIp, useConcat = false, loop = true, secondary) {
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
    if (useConcat) {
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
    if (logoPath) {
      args.push("-i", logoPath);
      const [outWidth, outHeight] = size.split("x").map(Number);
      const logoWidth = Math.max(48, Math.round(outWidth * 0.11));
      const margin = Math.max(8, Math.round(outWidth * 0.015));
      const logoX = margin + Math.round(outWidth * 0.02);
      args.push(
        "-filter_complex",
        `[0:v]scale=${outWidth}:${outHeight}[vbase];[1:v]scale=${logoWidth}:-1,format=rgba[logo];[vbase][logo]overlay=${logoX}:${margin}:eof_action=repeat:repeatlast=1[vout]`,
        "-map",
        "[vout]",
        "-map",
        "0:a:0?"
      );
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
      if (!logoPath) args.push("-map", "0");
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
  buildFfmpegCommand(filePath, outputIp, outputPort, bitrateMbps, resolution, protocol, sourceIp) {
    const args = this.buildFfmpegArgs(
      filePath,
      outputIp,
      outputPort,
      bitrateMbps,
      resolution,
      protocol,
      sourceIp,
      false
      // single-file preview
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

// server/routers.ts
import { readdir, readFile as readFile2 } from "fs/promises";
import { join as join7 } from "path";
import { networkInterfaces as networkInterfaces4 } from "os";

// server/_core/systemRouter.ts
import { z } from "zod";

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
    z.object({
      timestamp: z.number().min(0, "timestamp cannot be negative")
    })
  ).query(() => ({
    ok: true
  })),
  notifyOwner: adminProcedure.input(
    z.object({
      title: z.string().min(1, "title is required"),
      content: z.string().min(1, "content is required")
    })
  ).mutation(async ({ input }) => {
    const delivered = await notifyOwner(input);
    return {
      success: delivered
    };
  })
});

// server/routers.ts
import { z as z2 } from "zod";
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
  const bytesSent = await new Promise((resolve2, reject) => {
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
        resolve2(lastSize);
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
import * as path7 from "path";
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
    const rxTotalBytes = readCounter(path7.join(NET_DIR, name, "statistics", "rx_bytes"));
    const txTotalBytes = readCounter(path7.join(NET_DIR, name, "statistics", "tx_bytes"));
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
    const speed = readCounter(path7.join(NET_DIR, name, "speed"));
    result.push({
      name,
      addresses: interfaceAddresses(name),
      state: readText(path7.join(NET_DIR, name, "operstate")),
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
    return fs5.statSync(path7.join(process.cwd(), "playout.db")).size;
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
    get: publicProcedure.input(z2.object({ id: z2.number() })).query(async ({ input }) => {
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
      z2.object({
        name: z2.string().trim().min(1, "Channel name is required").max(60),
        channelNumber: z2.number().int().min(1).max(1e3).optional(),
        folderPath: z2.string().optional()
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
      const uploadFolder = await ensureChannelUploadFolder(channelNumber);
      await db.insert(channels).values({
        name: input.name,
        channelNumber,
        folderPath: input.folderPath?.trim() || uploadFolder || null,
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
      z2.object({
        id: z2.number(),
        name: z2.string().trim().min(1, "Channel name is required").max(60).optional(),
        folderPath: z2.string().optional(),
        loopEnabled: z2.boolean().optional()
      })
    ).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      const { id, ...data } = input;
      await db.update(channels).set(data).where(eq6(channels.id, id));
      return { success: true };
    }),
    delete: publicProcedure.input(z2.object({ id: z2.number() })).mutation(async ({ input }) => {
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
    start: publicProcedure.input(z2.object({ id: z2.number() })).mutation(async ({ input }) => {
      return streamEngine.startChannel(input.id);
    }),
    stop: publicProcedure.input(z2.object({ id: z2.number() })).mutation(async ({ input }) => {
      return streamEngine.stopChannel(input.id);
    }),
    restart: publicProcedure.input(z2.object({ id: z2.number() })).mutation(async ({ input }) => {
      return streamEngine.restartChannel(input.id);
    }),
    skipEpisode: publicProcedure.input(z2.object({ id: z2.number() })).mutation(async ({ input }) => {
      return streamEngine.skipEpisode(input.id);
    }),
    playEpisode: publicProcedure.input(z2.object({ id: z2.number(), episodeId: z2.number() })).mutation(async ({ input }) => {
      return streamEngine.playEpisode(input.id, input.episodeId);
    }),
    resume: publicProcedure.input(z2.object({ id: z2.number() })).mutation(async ({ input }) => {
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
    list: publicProcedure.input(z2.object({ channelId: z2.number() })).query(async ({ input }) => {
      const db = getDb();
      if (!db) return [];
      const logoApplied = streamEngine.isLogoOverlayEnabled();
      const rows = await db.select().from(episodes).where(eq6(episodes.channelId, input.channelId)).orderBy(asc3(episodes.sortOrder));
      return rows.map((ep) => ({ ...ep, logoApplied }));
    }),
    add: publicProcedure.input(
      z2.object({
        channelId: z2.number(),
        filename: z2.string(),
        filePath: z2.string(),
        sortOrder: z2.number().default(0),
        durationSeconds: z2.number().default(0)
      })
    ).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      await db.insert(episodes).values(input);
      streamEngine.schedulePlaylistRefresh(input.channelId);
      return { success: true };
    }),
    addBatch: publicProcedure.input(
      z2.object({
        channelId: z2.number(),
        files: z2.array(
          z2.object({
            filename: z2.string(),
            filePath: z2.string(),
            durationSeconds: z2.number().default(0)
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
    convertAll: publicProcedure.input(z2.object({ channelId: z2.number() })).mutation(async ({ input }) => {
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
    conversionStatus: publicProcedure.input(z2.object({ channelId: z2.number() })).query(async ({ input }) => {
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
    remove: publicProcedure.input(z2.object({ id: z2.number() })).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      await db.delete(episodes).where(eq6(episodes.id, input.id));
      return { success: true };
    }),
    reorder: publicProcedure.input(
      z2.object({
        channelId: z2.number(),
        orderedIds: z2.array(z2.number())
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
      z2.object({
        channelId: z2.number(),
        folderPath: z2.string()
      })
    ).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      let scannedFiles = [];
      try {
        const files = await readdir(input.folderPath);
        scannedFiles = files.filter((f) => isVideoFile(f)).sort().map((f) => ({
          filename: f,
          filePath: join7(input.folderPath, f)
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
    clearAll: publicProcedure.input(z2.object({ channelId: z2.number() })).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      await db.delete(episodes).where(eq6(episodes.channelId, input.channelId));
      await streamEngine.addLog(input.channelId, "info", "All episodes cleared");
      return { success: true };
    })
  }),
  // ─── Stream Config ─────────────────────────────────────────────────────────
  streamConfig: router({
    get: publicProcedure.input(z2.object({ channelId: z2.number() })).query(async ({ input }) => {
      const db = getDb();
      if (!db) return null;
      const [cfg] = await db.select().from(streamConfigs).where(eq6(streamConfigs.channelId, input.channelId)).limit(1);
      return cfg ?? null;
    }),
    update: publicProcedure.input(
      z2.object({
        channelId: z2.number(),
        outputIp: z2.string().refine(isValidIpv4, "Output IP must be a valid IPv4 address").optional(),
        outputPort: z2.number().min(1).max(65535).optional(),
        bitrateMbps: z2.number().min(5).max(10).optional(),
        resolution: z2.enum(["1080p", "720p", "SD"]).optional(),
        protocol: z2.enum(["rtp", "udp"]).optional(),
        secondaryIp: z2.string().refine(isValidIpv4, "Secondary IP must be a valid IPv4 address").nullable().optional(),
        secondaryPort: z2.number().min(1).max(65535).nullable().optional()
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
    testOutput: publicProcedure.input(z2.object({ channelId: z2.number() })).mutation(async ({ input }) => {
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
    getFfmpegCommand: publicProcedure.input(z2.object({ channelId: z2.number() })).query(async ({ input }) => {
      const db = getDb();
      if (!db) return "";
      const [cfg] = await db.select().from(streamConfigs).where(eq6(streamConfigs.channelId, input.channelId)).limit(1);
      if (!cfg) return "";
      const allEps = await db.select().from(episodes).where(eq6(episodes.channelId, input.channelId)).orderBy(asc3(episodes.sortOrder)).limit(1);
      const ep = allEps[0];
      if (!ep) {
        console.log(`[FFmpeg] No episodes found for channel ${input.channelId}`);
      } else {
        console.log(`[FFmpeg] Using episode: ${ep.filePath}`);
      }
      let filePath = ep?.filePath ?? "D:\\channels\\channel1\\S01E001.mp4";
      if (ep?.filePath) {
        const match = ep.filePath.match(/S\d{2}E\d{3}/);
        if (match) {
          const dir = ep.filePath.substring(0, ep.filePath.lastIndexOf("\\") + 1);
          filePath = dir + match[0] + ".mp4";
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
        sourceIp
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
        for (const name of await readdir("/sys/class/net")) {
          if (candidates.has(name)) continue;
          let mac = "";
          try {
            mac = (await readFile2(`/sys/class/net/${name}/address`, "utf8")).trim();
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
      z2.object({
        nicName: z2.string(),
        sourceIp: z2.string().min(1, "That interface has no IPv4 address yet")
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
    list: publicProcedure.input(z2.object({ folderPath: z2.string() })).query(async ({ input }) => {
      try {
        const files = await readdir(input.folderPath);
        const videoFiles = files.filter((f) => isVideoFile(f)).map((f) => ({
          filename: f,
          filePath: join7(input.folderPath, f)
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
  // ─── Logs ────────────────────────────────────────────────────────────────────────────
  logs: router({
    list: publicProcedure.input(
      z2.object({
        channelId: z2.number().optional(),
        limit: z2.number().default(100)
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
    clear: publicProcedure.input(z2.object({ channelId: z2.number().optional() })).mutation(async ({ input }) => {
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
import fs7 from "fs";
import { nanoid } from "nanoid";
import path9 from "path";
import { createServer as createViteServer } from "vite";

// vite.config.ts
import { jsxLocPlugin } from "@builder.io/vite-plugin-jsx-loc";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import fs6 from "node:fs";
import path8 from "node:path";
import { defineConfig } from "vite";
import { vitePluginManusRuntime } from "vite-plugin-manus-runtime";
var PROJECT_ROOT = import.meta.dirname;
var LOG_DIR = path8.join(PROJECT_ROOT, ".manus-logs");
var MAX_LOG_SIZE_BYTES = 1 * 1024 * 1024;
var TRIM_TARGET_BYTES = Math.floor(MAX_LOG_SIZE_BYTES * 0.6);
function ensureLogDir() {
  if (!fs6.existsSync(LOG_DIR)) {
    fs6.mkdirSync(LOG_DIR, { recursive: true });
  }
}
function trimLogFile(logPath, maxSize) {
  try {
    if (!fs6.existsSync(logPath) || fs6.statSync(logPath).size <= maxSize) {
      return;
    }
    const lines = fs6.readFileSync(logPath, "utf-8").split("\n");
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
    fs6.writeFileSync(logPath, keptLines.join("\n"), "utf-8");
  } catch {
  }
}
function writeToLogFile(source, entries) {
  if (entries.length === 0) return;
  ensureLogDir();
  const logPath = path8.join(LOG_DIR, `${source}.log`);
  const lines = entries.map((entry) => {
    const ts = (/* @__PURE__ */ new Date()).toISOString();
    return `[${ts}] ${JSON.stringify(entry)}`;
  });
  fs6.appendFileSync(logPath, `${lines.join("\n")}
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
      "@": path8.resolve(import.meta.dirname, "client", "src"),
      "@shared": path8.resolve(import.meta.dirname, "shared"),
      "@assets": path8.resolve(import.meta.dirname, "attached_assets")
    }
  },
  envDir: path8.resolve(import.meta.dirname),
  root: path8.resolve(import.meta.dirname, "client"),
  publicDir: path8.resolve(import.meta.dirname, "client", "public"),
  build: {
    outDir: path8.resolve(import.meta.dirname, "dist/public"),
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
      const clientTemplate = path9.resolve(
        import.meta.dirname,
        "../..",
        "client",
        "index.html"
      );
      let template = await fs7.promises.readFile(clientTemplate, "utf-8");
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
  const distPath = process.env.NODE_ENV === "development" ? path9.resolve(import.meta.dirname, "../..", "dist", "public") : path9.resolve(import.meta.dirname, "public");
  if (!fs7.existsSync(distPath)) {
    console.error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }
  app.use(express.static(distPath));
  app.use("*", (_req, res) => {
    res.sendFile(path9.resolve(distPath, "index.html"));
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
  return new Promise((resolve2) => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve2(true));
    });
    server.on("error", () => resolve2(false));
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
var LOCK_FILE = path10.join(process.cwd(), ".playout.lock");
function acquireInstanceLock() {
  const lockPid = () => {
    try {
      return Number(fs8.readFileSync(LOCK_FILE, "utf8").trim());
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
    fs8.writeFileSync(LOCK_FILE, String(process.pid), { flag: "wx" });
  } catch {
    const other = lockPid();
    if (Number.isFinite(other) && other > 0 && isAlive(other)) {
      console.error(
        `[Startup] Another playout server is already running (pid ${other}). Refusing to start a second instance against playout.db.`
      );
      process.exit(1);
    }
    fs8.writeFileSync(LOCK_FILE, String(process.pid));
  }
  const release2 = () => {
    try {
      if (lockPid() === process.pid) fs8.unlinkSync(LOCK_FILE);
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
  app.use(express2.json({ limit: "50mb" }));
  app.use(express2.urlencoded({ limit: "50mb", extended: true }));
  registerStorageProxy(app);
  registerOAuthRoutes(app);
  registerUploadRoute(app);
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
