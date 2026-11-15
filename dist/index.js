// server/_core/index.ts
import "dotenv/config";
import express2 from "express";
import { createServer } from "http";
import net from "net";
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
  // 1-10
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
  notes: text("notes"),
  sourceIp: text("sourceIp").default(""),
  selectedNicName: text("selectedNicName").default(""),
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

// server/routers.ts
import { readdir } from "fs/promises";
import { join as join2, extname } from "path";
import { networkInterfaces } from "os";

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
import { eq as eq3, asc as asc2, desc } from "drizzle-orm";

// server/streamEngine.ts
import { EventEmitter } from "events";
import { spawn } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path2 from "path";
import { eq as eq2, asc } from "drizzle-orm";
var MAX_RESTART_ATTEMPTS = 3;
var StreamEngine = class extends EventEmitter {
  states = /* @__PURE__ */ new Map();
  processes = /* @__PURE__ */ new Map();
  timers = /* @__PURE__ */ new Map();
  episodeLists = /* @__PURE__ */ new Map();
  restartAttempts = /* @__PURE__ */ new Map();
  playlistPaths = /* @__PURE__ */ new Map();
  initialized = false;
  async init() {
    if (this.initialized) return;
    this.initialized = true;
    const db = getDb();
    if (!db) return;
    try {
      const allChannels = await db.select().from(channels);
      for (const ch of allChannels) {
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
  }
  getState(channelId) {
    return this.states.get(channelId);
  }
  getAllStates() {
    return Array.from(this.states.values());
  }
  // ─── Start Channel ────────────────────────────────────────────────────────
  async startChannel(channelId) {
    const db = getDb();
    if (!db) return { success: false, message: "Database not available" };
    const [ch] = await db.select().from(channels).where(eq2(channels.id, channelId)).limit(1);
    if (!ch) return { success: false, message: "Channel not found" };
    const eps = await db.select().from(episodes).where(eq2(episodes.channelId, channelId)).orderBy(asc(episodes.sortOrder));
    if (eps.length === 0) {
      return { success: false, message: "No episodes configured for this channel" };
    }
    const validEps = eps.filter((ep) => {
      try {
        return fs.existsSync(ep.filePath);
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
    const [config] = await db.select().from(streamConfigs).where(eq2(streamConfigs.channelId, channelId)).limit(1);
    if (!config) return { success: false, message: "Stream config not found" };
    let sourceIp;
    try {
      const nicRows = await db.select().from(qamConfig).limit(1);
      if (nicRows.length > 0 && nicRows[0]?.sourceIp) {
        sourceIp = nicRows[0].sourceIp;
      }
    } catch {
    }
    await this.stopChannel(channelId);
    this.restartAttempts.set(channelId, 0);
    const state = {
      channelId,
      status: "starting",
      currentEpisodeIndex: 0,
      currentEpisodeName: validEps[0]?.filename ?? "",
      elapsedSeconds: 0,
      totalSeconds: validEps[0]?.durationSeconds ?? 0,
      startedAt: /* @__PURE__ */ new Date()
    };
    this.states.set(channelId, { ...state });
    this.episodeLists.set(channelId, validEps);
    await db.update(channels).set({
      status: "starting",
      currentEpisodeIndex: 0,
      currentEpisodeName: validEps[0]?.filename ?? "",
      elapsedSeconds: 0
    }).where(eq2(channels.id, channelId));
    await this.addLog(
      channelId,
      "info",
      `Starting channel "${ch.name}" with ${validEps.length} episodes \u2192 udp://${config.outputIp}:${config.outputPort}`
    );
    this.spawnConcatProcess(channelId, config, validEps, sourceIp);
    this.emit("stateChange", channelId, state);
    return { success: true, message: "Channel starting..." };
  }
  // ─── Write concat playlist and spawn FFmpeg ───────────────────────────────
  spawnConcatProcess(channelId, config, eps, sourceIp) {
    const playlistPath = path2.join(os.tmpdir(), `playout_ch${channelId}.txt`);
    try {
      const lines = eps.map((ep) => `file '${ep.filePath.replace(/\\/g, "/").replace(/'/g, "'\\'")}'`).join("\n");
      const bom = Buffer.from([239, 187, 191]);
      const content = Buffer.concat([bom, Buffer.from(lines + "\n", "utf8")]);
      fs.writeFileSync(playlistPath, content);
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
      true
      // useConcat
    );
    this.addLog(channelId, "debug", `FFmpeg: ffmpeg ${cmd.join(" ")}`);
    let proc;
    try {
      proc = spawn("ffmpeg", cmd, {
        stdio: ["ignore", "pipe", "pipe"],
        detached: false
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.addLog(
        channelId,
        "error",
        `Failed to spawn FFmpeg: ${msg}. Is FFmpeg installed and in PATH?`
      );
      this.setChannelError(channelId, `FFmpeg not found: ${msg}`);
      return;
    }
    this.processes.set(channelId, proc);
    const state = this.states.get(channelId);
    if (state) {
      state.status = "active";
      state.currentEpisodeIndex = 0;
      state.currentEpisodeName = eps[0]?.filename ?? "";
      state.elapsedSeconds = 0;
      state.totalSeconds = eps.reduce((sum, ep) => sum + ep.durationSeconds, 0);
      state.pid = proc.pid;
      state.startedAt = /* @__PURE__ */ new Date();
      this.states.set(channelId, { ...state });
    }
    const db = getDb();
    if (db) {
      db.update(channels).set({
        status: "active",
        currentEpisodeIndex: 0,
        currentEpisodeName: eps[0]?.filename ?? "",
        elapsedSeconds: 0
      }).where(eq2(channels.id, channelId)).catch(() => {
      });
    }
    this.addLog(
      channelId,
      "info",
      `Streaming ${eps.length} episode(s) in seamless loop via concat playlist`
    );
    proc.stderr?.on("data", (data) => {
      const line = data.toString().trim();
      if (line.includes("Error") || line.includes("error") || line.includes("frame=") || line.includes("fps=") || line.includes("bitrate=")) {
        this.addLog(channelId, line.toLowerCase().includes("error") ? "error" : "debug", line);
      }
    });
    proc.stdout?.on("data", (data) => {
      this.addLog(channelId, "debug", data.toString().trim());
    });
    const totalDuration = eps.reduce((sum, ep) => sum + ep.durationSeconds, 0);
    this.startProgressTimer(channelId, totalDuration);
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
          this.spawnConcatProcess(channelId, config, currentEps, sourceIp);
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
  async stopChannel(channelId) {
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
        fs.unlinkSync(playlistPath);
      } catch {
      }
      this.playlistPaths.delete(channelId);
    }
    this.restartAttempts.delete(channelId);
    const state = this.states.get(channelId);
    const newState = {
      channelId,
      status: "idle",
      currentEpisodeIndex: state?.currentEpisodeIndex ?? 0,
      currentEpisodeName: state?.currentEpisodeName ?? "",
      elapsedSeconds: 0,
      totalSeconds: state?.totalSeconds ?? 0,
      pid: void 0
    };
    this.states.set(channelId, newState);
    if (db) {
      await db.update(channels).set({ status: "idle", elapsedSeconds: 0 }).where(eq2(channels.id, channelId));
    }
    await this.addLog(channelId, "info", "Channel stopped");
    this.emit("stateChange", channelId, newState);
    return { success: true, message: "Channel stopped" };
  }
  async restartChannel(channelId) {
    await this.stopChannel(channelId);
    await new Promise((r) => setTimeout(r, 800));
    return this.startChannel(channelId);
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
  startProgressTimer(channelId, durationSeconds) {
    const existing = this.timers.get(channelId);
    if (existing) {
      clearInterval(existing);
      this.timers.delete(channelId);
    }
    const timer = setInterval(async () => {
      const state = this.states.get(channelId);
      if (!state || state.status !== "active") {
        clearInterval(timer);
        this.timers.delete(channelId);
        return;
      }
      state.elapsedSeconds += 1;
      if (durationSeconds > 0 && state.elapsedSeconds > durationSeconds) {
        state.elapsedSeconds = state.elapsedSeconds % durationSeconds;
      }
      this.states.set(channelId, { ...state });
      if (state.elapsedSeconds % 5 === 0) {
        const db = getDb();
        if (db) {
          await db.update(channels).set({ elapsedSeconds: state.elapsedSeconds }).where(eq2(channels.id, channelId)).catch(() => {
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
      await db.update(channels).set({ status: "error" }).where(eq2(channels.id, channelId)).catch(() => {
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
  buildFfmpegArgs(filePath, outputIp, outputPort, bitrateMbps, resolution, protocol, sourceIp, useConcat = false) {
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
      args.push(
        "-f",
        "concat",
        "-safe",
        "0",
        "-stream_loop",
        "-1",
        "-i",
        filePath
      );
    } else {
      args.push("-re", "-i", filePath);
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
    args.push(url);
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

// server/routers.ts
import { TRPCError as TRPCError3 } from "@trpc/server";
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
      const rows = await db.select().from(channels).orderBy(asc2(channels.channelNumber));
      return rows.map((ch) => {
        const state = streamEngine.getState(ch.id);
        return {
          ...ch,
          status: state?.status ?? ch.status,
          currentEpisodeName: state?.currentEpisodeName ?? ch.currentEpisodeName ?? "",
          elapsedSeconds: state?.elapsedSeconds ?? ch.elapsedSeconds,
          totalSeconds: state?.totalSeconds ?? ch.totalSeconds
        };
      });
    }),
    get: publicProcedure.input(z2.object({ id: z2.number() })).query(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      const [ch] = await db.select().from(channels).where(eq3(channels.id, input.id)).limit(1);
      if (!ch) throw new TRPCError3({ code: "NOT_FOUND" });
      const state = streamEngine.getState(ch.id);
      return {
        ...ch,
        status: state?.status ?? ch.status,
        currentEpisodeName: state?.currentEpisodeName ?? ch.currentEpisodeName ?? "",
        elapsedSeconds: state?.elapsedSeconds ?? ch.elapsedSeconds,
        totalSeconds: state?.totalSeconds ?? ch.totalSeconds
      };
    }),
    update: publicProcedure.input(
      z2.object({
        id: z2.number(),
        name: z2.string().optional(),
        folderPath: z2.string().optional(),
        loopEnabled: z2.boolean().optional()
      })
    ).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      const { id, ...data } = input;
      await db.update(channels).set(data).where(eq3(channels.id, id));
      return { success: true };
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
      return db.select().from(episodes).where(eq3(episodes.channelId, input.channelId)).orderBy(asc2(episodes.sortOrder));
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
      await db.delete(episodes).where(eq3(episodes.channelId, input.channelId));
      if (input.files.length > 0) {
        await db.insert(episodes).values(
          input.files.map((f, i) => ({
            channelId: input.channelId,
            filename: f.filename,
            filePath: f.filePath,
            sortOrder: i,
            durationSeconds: f.durationSeconds
          }))
        );
      }
      await streamEngine.addLog(input.channelId, "info", `Playlist updated: ${input.files.length} episodes`);
      return { success: true };
    }),
    remove: publicProcedure.input(z2.object({ id: z2.number() })).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      await db.delete(episodes).where(eq3(episodes.id, input.id));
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
        await db.update(episodes).set({ sortOrder: i }).where(eq3(episodes.id, input.orderedIds[i]));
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
        const supported = [".mp4", ".mxf"];
        scannedFiles = files.filter((f) => supported.includes(extname(f).toLowerCase())).sort().map((f) => ({
          filename: f,
          filePath: join2(input.folderPath, f)
        }));
      } catch {
        throw new TRPCError3({ code: "BAD_REQUEST", message: `Cannot read folder: ${input.folderPath}` });
      }
      if (scannedFiles.length === 0) {
        return { added: 0, skipped: 0, total: 0 };
      }
      const existing = await db.select({ filePath: episodes.filePath }).from(episodes).where(eq3(episodes.channelId, input.channelId));
      const existingPaths = new Set(existing.map((e) => e.filePath));
      const newFiles = scannedFiles.filter((f) => !existingPaths.has(f.filePath));
      const skipped = scannedFiles.length - newFiles.length;
      const existingEps = await db.select({ sortOrder: episodes.sortOrder }).from(episodes).where(eq3(episodes.channelId, input.channelId)).orderBy(desc(episodes.sortOrder)).limit(1);
      const maxOrder = existingEps[0]?.sortOrder ?? -1;
      if (newFiles.length > 0) {
        await db.insert(episodes).values(
          newFiles.map((f, i) => ({
            channelId: input.channelId,
            filename: f.filename,
            filePath: f.filePath,
            sortOrder: maxOrder + 1 + i,
            durationSeconds: 0
          }))
        );
      }
      await streamEngine.addLog(
        input.channelId,
        "info",
        `Folder scan: ${newFiles.length} new episodes added, ${skipped} already existed (folder: ${input.folderPath})`
      );
      return { added: newFiles.length, skipped, total: scannedFiles.length };
    }),
    clearAll: publicProcedure.input(z2.object({ channelId: z2.number() })).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      await db.delete(episodes).where(eq3(episodes.channelId, input.channelId));
      await streamEngine.addLog(input.channelId, "info", "All episodes cleared");
      return { success: true };
    })
  }),
  // ─── Stream Config ─────────────────────────────────────────────────────────
  streamConfig: router({
    get: publicProcedure.input(z2.object({ channelId: z2.number() })).query(async ({ input }) => {
      const db = getDb();
      if (!db) return null;
      const [cfg] = await db.select().from(streamConfigs).where(eq3(streamConfigs.channelId, input.channelId)).limit(1);
      return cfg ?? null;
    }),
    update: publicProcedure.input(
      z2.object({
        channelId: z2.number(),
        outputIp: z2.string().refine(isValidIpv4, "Output IP must be a valid IPv4 address").optional(),
        outputPort: z2.number().min(1).max(65535).optional(),
        bitrateMbps: z2.number().min(5).max(10).optional(),
        resolution: z2.enum(["1080p", "720p", "SD"]).optional(),
        protocol: z2.enum(["rtp", "udp"]).optional()
      })
    ).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      const { channelId, ...data } = input;
      const existing = await db.select().from(streamConfigs).where(eq3(streamConfigs.channelId, channelId)).limit(1);
      if (existing.length === 0) {
        await db.insert(streamConfigs).values({ channelId, ...data });
      } else {
        await db.update(streamConfigs).set(data).where(eq3(streamConfigs.channelId, channelId));
      }
      await streamEngine.addLog(channelId, "info", `Stream config updated`);
      return { success: true };
    }),
    listAll: publicProcedure.query(async () => {
      const db = getDb();
      if (!db) return [];
      return db.select().from(streamConfigs);
    }),
    getFfmpegCommand: publicProcedure.input(z2.object({ channelId: z2.number() })).query(async ({ input }) => {
      const db = getDb();
      if (!db) return "";
      const [cfg] = await db.select().from(streamConfigs).where(eq3(streamConfigs.channelId, input.channelId)).limit(1);
      if (!cfg) return "";
      const allEps = await db.select().from(episodes).where(eq3(episodes.channelId, input.channelId)).orderBy(asc2(episodes.sortOrder)).limit(1);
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
      return rows[0] ?? null;
    })
  }),
  // ─── Network Interfaces ──────────────────────────────────────────────────────
  network: router({
    listInterfaces: publicProcedure.query(() => {
      const nets = networkInterfaces();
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
              netmask: addr.netmask
            });
          }
        }
      }
      return result.sort((a, b) => {
        if (a.internal !== b.internal) return a.internal ? 1 : -1;
        return a.name.localeCompare(b.name);
      });
    }),
    selectInterface: publicProcedure.input(
      z2.object({
        nicName: z2.string(),
        sourceIp: z2.string()
      })
    ).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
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
        await db.update(qamConfig).set({ sourceIp: input.sourceIp, selectedNicName: input.nicName }).where(eq3(qamConfig.id, rows[0].id));
      }
      return { success: true, nicName: input.nicName, sourceIp: input.sourceIp };
    })
  }),
  // ─── Folder Scan ────────────────────────────────────────────────────────────
  folderScan: router({
    list: publicProcedure.input(z2.object({ folderPath: z2.string() })).query(async ({ input }) => {
      try {
        const files = await readdir(input.folderPath);
        const supported = [".mp4", ".mxf"];
        return files.filter((f) => supported.includes(extname(f).toLowerCase())).map((f) => ({
          filename: f,
          filePath: join2(input.folderPath, f),
          durationSeconds: 0
        }));
      } catch {
        return [];
      }
    })
  }),
  // ─── Logs ──────────────────────────────────────────────────────────────────
  logs: router({
    list: publicProcedure.input(
      z2.object({
        channelId: z2.number().optional(),
        limit: z2.number().default(100)
      })
    ).query(async ({ input }) => {
      const db = getDb();
      if (!db) return [];
      const query = db.select().from(streamLogs).orderBy(desc(streamLogs.createdAt)).limit(input.limit);
      if (input.channelId) {
        return db.select().from(streamLogs).where(eq3(streamLogs.channelId, input.channelId)).orderBy(desc(streamLogs.createdAt)).limit(input.limit);
      }
      return query;
    }),
    clear: publicProcedure.input(z2.object({ channelId: z2.number().optional() })).mutation(async ({ input }) => {
      const db = getDb();
      if (!db) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR" });
      if (input.channelId) {
        await db.delete(streamLogs).where(eq3(streamLogs.channelId, input.channelId));
      }
      return { success: true };
    })
  }),
  // ─── System ────────────────────────────────────────────────────────────────
  systemStatus: router({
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
import fs3 from "fs";
import { nanoid } from "nanoid";
import path4 from "path";
import { createServer as createViteServer } from "vite";

// vite.config.ts
import { jsxLocPlugin } from "@builder.io/vite-plugin-jsx-loc";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import fs2 from "node:fs";
import path3 from "node:path";
import { defineConfig } from "vite";
import { vitePluginManusRuntime } from "vite-plugin-manus-runtime";
var PROJECT_ROOT = import.meta.dirname;
var LOG_DIR = path3.join(PROJECT_ROOT, ".manus-logs");
var MAX_LOG_SIZE_BYTES = 1 * 1024 * 1024;
var TRIM_TARGET_BYTES = Math.floor(MAX_LOG_SIZE_BYTES * 0.6);
function ensureLogDir() {
  if (!fs2.existsSync(LOG_DIR)) {
    fs2.mkdirSync(LOG_DIR, { recursive: true });
  }
}
function trimLogFile(logPath, maxSize) {
  try {
    if (!fs2.existsSync(logPath) || fs2.statSync(logPath).size <= maxSize) {
      return;
    }
    const lines = fs2.readFileSync(logPath, "utf-8").split("\n");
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
    fs2.writeFileSync(logPath, keptLines.join("\n"), "utf-8");
  } catch {
  }
}
function writeToLogFile(source, entries) {
  if (entries.length === 0) return;
  ensureLogDir();
  const logPath = path3.join(LOG_DIR, `${source}.log`);
  const lines = entries.map((entry) => {
    const ts = (/* @__PURE__ */ new Date()).toISOString();
    return `[${ts}] ${JSON.stringify(entry)}`;
  });
  fs2.appendFileSync(logPath, `${lines.join("\n")}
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
      "@": path3.resolve(import.meta.dirname, "client", "src"),
      "@shared": path3.resolve(import.meta.dirname, "shared"),
      "@assets": path3.resolve(import.meta.dirname, "attached_assets")
    }
  },
  envDir: path3.resolve(import.meta.dirname),
  root: path3.resolve(import.meta.dirname, "client"),
  publicDir: path3.resolve(import.meta.dirname, "client", "public"),
  build: {
    outDir: path3.resolve(import.meta.dirname, "dist/public"),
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
      const clientTemplate = path4.resolve(
        import.meta.dirname,
        "../..",
        "client",
        "index.html"
      );
      let template = await fs3.promises.readFile(clientTemplate, "utf-8");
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
  const distPath = process.env.NODE_ENV === "development" ? path4.resolve(import.meta.dirname, "../..", "dist", "public") : path4.resolve(import.meta.dirname, "public");
  if (!fs3.existsSync(distPath)) {
    console.error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }
  app.use(express.static(distPath));
  app.use("*", (_req, res) => {
    res.sendFile(path4.resolve(distPath, "index.html"));
  });
}

// server/dbInit.ts
import { eq as eq4 } from "drizzle-orm";
var CREATE_SQL = `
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
  \`notes\` text,
  \`sourceIp\` text DEFAULT '',
  \`selectedNicName\` text DEFAULT '',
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
          await db.update(streamConfigs).set(updates).where(eq4(streamConfigs.id, cfg.id));
          console.log(`[DB Init] Migrated stream config ${cfg.id}: ${JSON.stringify(updates)}`);
        }
      }
    } catch (e) {
      console.warn("[DB Init] Migration step skipped:", e);
    }
    const existing = await db.select().from(channels);
    if (existing.length === 0) {
      console.log("[DB Init] Seeding 10 channels...");
      for (let i = 1; i <= 10; i++) {
        const ip = `192.168.0.${100 + i}`;
        const [ch] = await db.insert(channels).values({
          channelNumber: i,
          name: `Channel ${i}`,
          loopEnabled: true,
          status: "idle"
        }).returning();
        if (ch) {
          await db.insert(streamConfigs).values({
            channelId: ch.id,
            outputIp: ip,
            outputPort: 1234,
            bitrateMbps: 5,
            resolution: "1080p",
            codec: "h264",
            protocol: "udp"
          });
        }
      }
      await db.insert(qamConfig).values({
        frequencyMhz: 114,
        symbolRateKs: 6875,
        modulation: "QAM256",
        sourceIp: "",
        selectedNicName: ""
      });
      console.log("[DB Init] Seeded 10 channels with stream configs");
    } else {
      console.log(`[DB Init] Found ${existing.length} existing channels`);
    }
  } catch (error) {
    console.error("[DB Init] Error:", error);
  }
}

// server/_core/index.ts
function isPortAvailable(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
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
async function startServer() {
  await initDatabase();
  await streamEngine.init();
  const app = express2();
  const server = createServer(app);
  app.use(express2.json({ limit: "50mb" }));
  app.use(express2.urlencoded({ limit: "50mb", extended: true }));
  registerStorageProxy(app);
  registerOAuthRoutes(app);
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
startServer().catch(console.error);
