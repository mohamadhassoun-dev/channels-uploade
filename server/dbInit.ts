/**
 * Database initializer for SQLite.
 * Creates all tables and seeds the first DEXIN playout channel on first run.
 */
import { getDb } from "./db";
import { appMeta, channels, streamConfigs, qamConfig } from "../drizzle/schema";
import { eq } from "drizzle-orm";

/** First playout channel (one destination IP:port per DEXIN input). */
const SEED_CHANNELS = [
  { channelNumber: 1, name: "Channel 1", outputIp: "192.168.0.101", outputPort: 1234 },
];

/** app_meta key recording that the one-time default-channel seed already ran. */
const CHANNEL_SEED_MARKER = "channels_seeded";

const CREATE_SQL = `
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

    // Optional live source URL for databases created earlier
    try {
      await db.run("ALTER TABLE `channels` ADD COLUMN `streamUrl` text" as any);
    } catch {
      // Column already exists — nothing to do
    }

    // Optional second destination per channel (e.g. VLC) for databases created earlier
    for (const statement of [
      "ALTER TABLE `stream_configs` ADD COLUMN `secondaryIp` text",
      "ALTER TABLE `stream_configs` ADD COLUMN `secondaryPort` integer",
    ]) {
      try {
        await db.run(statement as any);
      } catch {
        // Column already exists — nothing to do
      }
    }

    // Added columns for databases created before the modulator login existed
    for (const column of ["deviceUser", "devicePassword"]) {
      try {
        await db.run(`ALTER TABLE \`qam_config\` ADD COLUMN \`${column}\` text`);
        console.log(`[DB Init] Added qam_config.${column}`);
      } catch {
        // Column already exists — nothing to do
      }
    }

    // Slot capacity for modulators sold with a different carrier count
    for (const column of ["inputSlots", "outputSlots"]) {
      try {
        await db.run(`ALTER TABLE \`qam_config\` ADD COLUMN \`${column}\` integer DEFAULT 32`);
        console.log(`[DB Init] Added qam_config.${column}`);
      } catch {
        // Column already exists — nothing to do
      }
    }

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

    // Seed the two default channels once, on a fresh database only. Channels the
    // user adds or deletes must survive a restart, so seeding never re-runs and
    // nothing is deleted here.
    const [seedMarker] = await db
      .select()
      .from(appMeta)
      .where(eq(appMeta.key, CHANNEL_SEED_MARKER))
      .limit(1);

    if (seedMarker) {
      console.log("[DB Init] Channels already seeded — keeping the current channel list");
    } else {
      const existingChannels = await db.select({ id: channels.id }).from(channels);
      if (existingChannels.length > 0) {
        // Database from an older version: keep its channels instead of re-seeding
        await db.insert(appMeta).values({ key: CHANNEL_SEED_MARKER, value: "existing-db" });
        console.log(
          `[DB Init] Existing database: keeping ${existingChannels.length} channel(s), not seeding defaults`
        );
      } else {
        for (const seed of SEED_CHANNELS) {
          const [created] = await db
            .insert(channels)
            .values({
              channelNumber: seed.channelNumber,
              name: seed.name,
              loopEnabled: true,
              status: "idle",
            })
            .returning();
          if (!created) continue;
          await db.insert(streamConfigs).values({
            channelId: created.id,
            outputIp: seed.outputIp,
            outputPort: seed.outputPort,
            bitrateMbps: 5.0,
            resolution: "1080p",
            codec: "h264",
            protocol: "udp",
          });
        }
        await db.insert(appMeta).values({ key: CHANNEL_SEED_MARKER, value: "fresh-db" });
        console.log(`[DB Init] Seeded ${SEED_CHANNELS.length} default channels`);
      }
    }

    const seeded = await db.select({ id: channels.id }).from(channels);
    console.log(`[DB Init] Channel list ready (${seeded.length} channel(s))`);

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
