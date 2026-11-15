/**
 * Database initializer for SQLite.
 * Creates all tables and seeds the two DEXIN playout channels on first run.
 */
import { getDb } from "./db";
import { channels, episodes, streamConfigs, streamLogs, qamConfig } from "../drizzle/schema";
import { eq } from "drizzle-orm";

/** Two independent SPTS channels — one destination IP:port per DEXIN input. */
const SEED_CHANNELS = [
  { channelNumber: 1, name: "Channel 1", outputIp: "192.168.0.101", outputPort: 1234 },
  { channelNumber: 2, name: "Channel 2", outputIp: "192.168.0.102", outputPort: 1234 },
];

const CREATE_SQL = `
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

export async function initDatabase() {
  const db = getDb();
  if (!db) {
    console.error("[DB Init] Cannot initialize database");
    return;
  }

  try {
    // Execute all CREATE TABLE IF NOT EXISTS statements
    const statements = CREATE_SQL.split(";").map((s) => s.trim()).filter((s) => s.length > 0);
    for (const stmt of statements) {
      await db.run(stmt as any);
    }
    console.log("[DB Init] Tables created/verified");

    // Migrate existing stream configs: update 192.168.1.x → 192.168.0.x and rtp → udp
    try {
      const configs = await db.select().from(streamConfigs);
      for (const cfg of configs) {
        const updates: Record<string, unknown> = {};
        if (cfg.outputIp.startsWith("192.168.1.")) {
          updates.outputIp = cfg.outputIp.replace("192.168.1.", "192.168.0.");
        }
        if (cfg.protocol === "rtp") {
          updates.protocol = "udp";
        }
        if (Object.keys(updates).length > 0) {
          await db.update(streamConfigs).set(updates).where(eq(streamConfigs.id, cfg.id));
          console.log(`[DB Init] Migrated stream config ${cfg.id}: ${JSON.stringify(updates)}`);
        }
      }
    } catch (e) {
      console.warn("[DB Init] Migration step skipped:", e);
    }

    // Two-channel profile: drop unused extras from an older 10-channel database.
    // Channels that already have episodes, a folder, or live/error state are kept.
    const existing = await db.select().from(channels);
    const removed: number[] = [];
    for (const ch of existing) {
      if (ch.channelNumber <= SEED_CHANNELS.length) continue;
      const [ep] = await db
        .select({ id: episodes.id })
        .from(episodes)
        .where(eq(episodes.channelId, ch.id))
        .limit(1);
      const isConfigured =
        Boolean(ep) || Boolean(ch.folderPath) || ch.status === "active" || ch.status === "error";
      if (isConfigured) {
        console.warn(`[DB Init] Keeping configured extra channel ${ch.channelNumber}`);
        continue;
      }
      await db.delete(streamConfigs).where(eq(streamConfigs.channelId, ch.id));
      await db.delete(streamLogs).where(eq(streamLogs.channelId, ch.id));
      await db.delete(episodes).where(eq(episodes.channelId, ch.id));
      await db.delete(channels).where(eq(channels.id, ch.id));
      removed.push(ch.channelNumber);
    }
    if (removed.length > 0) {
      console.log(`[DB Init] Removed unused channels: ${removed.join(", ")}`);
    }

    // Ensure the two playout channels and their stream configs exist.
    for (const seed of SEED_CHANNELS) {
      const [ch] = await db
        .select()
        .from(channels)
        .where(eq(channels.channelNumber, seed.channelNumber))
        .limit(1);

      let channelId = ch?.id;
      if (!ch) {
        const [created] = await db
          .insert(channels)
          .values({
            channelNumber: seed.channelNumber,
            name: seed.name,
            loopEnabled: true,
            status: "idle",
          })
          .returning();
        channelId = created?.id;
      }

      if (!channelId) continue;

      const [cfg] = await db
        .select()
        .from(streamConfigs)
        .where(eq(streamConfigs.channelId, channelId))
        .limit(1);
      if (!cfg) {
        await db.insert(streamConfigs).values({
          channelId,
          outputIp: seed.outputIp,
          outputPort: seed.outputPort,
          bitrateMbps: 5.0,
          resolution: "1080p",
          codec: "h264",
          protocol: "udp",
        });
      }
    }

    const seeded = await db.select().from(channels);
    console.log(`[DB Init] Two-channel profile ready (${seeded.length} channels)`);

    // Seed default NIC config (no QAM parameters needed — DEXIN is external)
    const nicRows = await db.select().from(qamConfig).limit(1);
    if (nicRows.length === 0) {
      await db.insert(qamConfig).values({
        frequencyMhz: 114,
        symbolRateKs: 6875,
        modulation: "QAM256",
        sourceIp: "",
        selectedNicName: "",
      });
    }
  } catch (error) {
    console.error("[DB Init] Error:", error);
  }
}
