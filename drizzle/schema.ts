import {
  integer,
  sqliteTable,
  text,
  real,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

// ─── Users ───────────────────────────────────────────────────────────────────
export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  openId: text("openId").notNull().unique(),
  name: text("name"),
  email: text("email"),
  loginMethod: text("loginMethod"),
  role: text("role", { enum: ["user", "admin"] }).default("user").notNull(),
  createdAt: text("createdAt").default(sql`(datetime('now'))`).notNull(),
  updatedAt: text("updatedAt").default(sql`(datetime('now'))`).notNull(),
  lastSignedIn: text("lastSignedIn").default(sql`(datetime('now'))`).notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

// ─── Channels ────────────────────────────────────────────────────────────────
export const channels = sqliteTable("channels", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channelNumber: integer("channelNumber").notNull().unique(), // 1-2 (DEXIN SPTS inputs)
  name: text("name").notNull(),
  folderPath: text("folderPath"),
  /** Optional live HLS/stream URL; when set, playback ignores local episodes. */
  streamUrl: text("streamUrl"),
  loopEnabled: integer("loopEnabled", { mode: "boolean" }).default(true).notNull(),
  status: text("status", { enum: ["idle", "active", "error", "starting", "stopping"] })
    .default("idle")
    .notNull(),
  currentEpisodeIndex: integer("currentEpisodeIndex").default(0).notNull(),
  currentEpisodeName: text("currentEpisodeName"),
  elapsedSeconds: integer("elapsedSeconds").default(0).notNull(),
  totalSeconds: integer("totalSeconds").default(0).notNull(),
  createdAt: text("createdAt").default(sql`(datetime('now'))`).notNull(),
  updatedAt: text("updatedAt").default(sql`(datetime('now'))`).notNull(),
});

export type Channel = typeof channels.$inferSelect;
export type InsertChannel = typeof channels.$inferInsert;

// ─── Episodes ────────────────────────────────────────────────────────────────
export const episodes = sqliteTable("episodes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channelId: integer("channelId").notNull(),
  filename: text("filename").notNull(),
  filePath: text("filePath").notNull(),
  sortOrder: integer("sortOrder").default(0).notNull(),
  durationSeconds: integer("durationSeconds").default(0).notNull(),
  createdAt: text("createdAt").default(sql`(datetime('now'))`).notNull(),
});

export type Episode = typeof episodes.$inferSelect;
export type InsertEpisode = typeof episodes.$inferInsert;

// ─── Stream Configurations ───────────────────────────────────────────────────
export const streamConfigs = sqliteTable("stream_configs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channelId: integer("channelId").notNull().unique(),
  outputIp: text("outputIp").notNull().default("192.168.0.101"),
  outputPort: integer("outputPort").notNull().default(1234),
  bitrateMbps: real("bitrateMbps").notNull().default(5.0),
  resolution: text("resolution", { enum: ["1080p", "720p", "SD"] }).notNull().default("1080p"),
  codec: text("codec").notNull().default("h264"),
  protocol: text("protocol", { enum: ["rtp", "udp"] }).notNull().default("udp"),
  secondaryIp: text("secondaryIp"),
  secondaryPort: integer("secondaryPort"),
  createdAt: text("createdAt").default(sql`(datetime('now'))`).notNull(),
  updatedAt: text("updatedAt").default(sql`(datetime('now'))`).notNull(),
});

export type StreamConfig = typeof streamConfigs.$inferSelect;
export type InsertStreamConfig = typeof streamConfigs.$inferInsert;

// ─── NIC / Output Configuration ──────────────────────────────────────────────
export const qamConfig = sqliteTable("qam_config", {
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
  updatedAt: text("updatedAt").default(sql`(datetime('now'))`).notNull(),
});

export type QamConfig = typeof qamConfig.$inferSelect;
export type InsertQamConfig = typeof qamConfig.$inferInsert;

// ─── QAM Channel Mapping ─────────────────────────────────────────────────────
export const qamChannelMap = sqliteTable("qam_channel_map", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channelId: integer("channelId").notNull().unique(),
  qamSlot: integer("qamSlot").notNull(),
  frequency: real("frequency").notNull().default(114),
  updatedAt: text("updatedAt").default(sql`(datetime('now'))`).notNull(),
});

export type QamChannelMap = typeof qamChannelMap.$inferSelect;

// ─── Stream Logs ─────────────────────────────────────────────────────────────
export const streamLogs = sqliteTable("stream_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channelId: integer("channelId").notNull(),
  level: text("level", { enum: ["info", "warn", "error", "debug"] }).notNull().default("info"),
  message: text("message").notNull(),
  createdAt: text("createdAt").default(sql`(datetime('now'))`).notNull(),
});

export type StreamLog = typeof streamLogs.$inferSelect;
export type InsertStreamLog = typeof streamLogs.$inferInsert;

// ─── Playlist Conversion Jobs ────────────────────────────────────────────────
// One row per channel, so progress is still readable after a server restart.
export const conversionJobs = sqliteTable("conversion_jobs", {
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
  updatedAt: text("updatedAt").default(sql`(datetime('now'))`).notNull(),
});

export type ConversionJobRow = typeof conversionJobs.$inferSelect;

// ─── Data Usage ──────────────────────────────────────────────────────────────
// One row per channel per clock hour (UTC), fed by FFmpeg's cumulative size=.
export const usageHourly = sqliteTable("usage_hourly", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channelId: integer("channelId").notNull(),
  hour: text("hour").notNull(),
  bytes: integer("bytes").default(0).notNull(),
});

export type UsageHourlyRow = typeof usageHourly.$inferSelect;

// ─── App Metadata ────────────────────────────────────────────────────────────
// Small key/value store for one-time migrations and startup decisions.
export const appMeta = sqliteTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updatedAt").default(sql`(datetime('now'))`).notNull(),
});

export type AppMetaRow = typeof appMeta.$inferSelect;
