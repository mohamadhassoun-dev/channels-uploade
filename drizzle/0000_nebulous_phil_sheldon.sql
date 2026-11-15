CREATE TABLE `channels` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`channelNumber` integer NOT NULL,
	`name` text NOT NULL,
	`folderPath` text,
	`loopEnabled` integer DEFAULT true NOT NULL,
	`status` text DEFAULT 'idle' NOT NULL,
	`currentEpisodeIndex` integer DEFAULT 0 NOT NULL,
	`currentEpisodeName` text,
	`elapsedSeconds` integer DEFAULT 0 NOT NULL,
	`totalSeconds` integer DEFAULT 0 NOT NULL,
	`createdAt` text DEFAULT (datetime('now')) NOT NULL,
	`updatedAt` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `channels_channelNumber_unique` ON `channels` (`channelNumber`);--> statement-breakpoint
CREATE TABLE `episodes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`channelId` integer NOT NULL,
	`filename` text NOT NULL,
	`filePath` text NOT NULL,
	`sortOrder` integer DEFAULT 0 NOT NULL,
	`durationSeconds` integer DEFAULT 0 NOT NULL,
	`createdAt` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `qam_channel_map` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`channelId` integer NOT NULL,
	`qamSlot` integer NOT NULL,
	`frequency` real DEFAULT 114 NOT NULL,
	`updatedAt` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `qam_channel_map_channelId_unique` ON `qam_channel_map` (`channelId`);--> statement-breakpoint
CREATE TABLE `qam_config` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`frequencyMhz` real DEFAULT 114 NOT NULL,
	`symbolRateKs` integer DEFAULT 6875 NOT NULL,
	`modulation` text DEFAULT 'QAM256' NOT NULL,
	`deviceIp` text DEFAULT '192.168.1.1',
	`devicePort` integer DEFAULT 80,
	`notes` text,
	`sourceIp` text DEFAULT '',
	`selectedNicName` text DEFAULT '',
	`updatedAt` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `stream_configs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`channelId` integer NOT NULL,
	`outputIp` text DEFAULT '192.168.1.101' NOT NULL,
	`outputPort` integer DEFAULT 1234 NOT NULL,
	`bitrateMbps` real DEFAULT 5 NOT NULL,
	`resolution` text DEFAULT '1080p' NOT NULL,
	`codec` text DEFAULT 'h264' NOT NULL,
	`protocol` text DEFAULT 'rtp' NOT NULL,
	`createdAt` text DEFAULT (datetime('now')) NOT NULL,
	`updatedAt` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stream_configs_channelId_unique` ON `stream_configs` (`channelId`);--> statement-breakpoint
CREATE TABLE `stream_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`channelId` integer NOT NULL,
	`level` text DEFAULT 'info' NOT NULL,
	`message` text NOT NULL,
	`createdAt` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`openId` text NOT NULL,
	`name` text,
	`email` text,
	`loginMethod` text,
	`role` text DEFAULT 'user' NOT NULL,
	`createdAt` text DEFAULT (datetime('now')) NOT NULL,
	`updatedAt` text DEFAULT (datetime('now')) NOT NULL,
	`lastSignedIn` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_openId_unique` ON `users` (`openId`);