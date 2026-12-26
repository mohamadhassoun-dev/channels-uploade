/**
 * FFmpeg Stream Engine
 * Manages real FFmpeg child processes for each channel.
 *
 * Seamless looping strategy:
 *   - Writes a temporary concat playlist file (list of all episode file paths)
 *   - Spawns a single FFmpeg process with:
 *       -f concat -safe 0 -stream_loop -1 -i <playlist.txt>
 *   - This eliminates the 500ms gap between episodes that per-episode restarts cause.
 *   - On fatal exit (FFmpeg binary missing, network unreachable, etc.) the channel
 *     is set to 'error' status and stops retrying.
 *   - On recoverable exit (e.g. file decode error) the process is restarted once
 *     after a short delay.
 *
 * Error classification:
 *   - Spawn error (ENOENT / EACCES)  → fatal → channel status = 'error', no retry
 *   - Exit code 127 (command not found) → fatal → channel status = 'error', no retry
 *   - Exit code 1 with "No such file"   → recoverable → restart after 3s
 *   - Exit code 1 (generic)             → recoverable → restart after 3s (max 3 retries)
 *   - SIGKILL / SIGTERM                 → intentional stop → no action
 */

import { EventEmitter } from "events";
import { spawn, ChildProcess } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { getDb } from "./db";
import { resolveFfmpegBinary, ffmpegMissingMessage } from "./ffmpeg";
import { evaluateStreamHealth, readUdpBacklogBytes } from "./streamHealth";
import {
  inSameSubnet,
  isMulticastIpv4,
  localTargets,
  resolveOutputTarget,
  routeDeviceFor,
} from "./netTargets";
import { flushUsage, queueUsageBytes } from "./usage";
import { ensureLiveHttpProxy } from "./liveHttpProxy";
import { channels, episodes, streamConfigs, streamLogs, qamConfig } from "../drizzle/schema";
import { eq, asc } from "drizzle-orm";

export type ChannelStatus = "idle" | "active" | "error" | "starting" | "stopping";

export interface ChannelState {
  channelId: number;
  status: ChannelStatus;
  currentEpisodeIndex: number;
  currentEpisodeName: string;
  elapsedSeconds: number;
  totalSeconds: number;
  pid?: number;
  startedAt?: Date;
  lastError?: string;
  /** Latest FFmpeg speed= sample (1 = realtime). */
  speed?: number;
  /** Cumulative bytes FFmpeg has written to the output since this run started. */
  outputBytes?: number;
  /** Bytes queued in the UDP send buffer (Linux only). */
  udpBacklogBytes?: number;
  /** Live problems derived from speed/backlog telemetry. */
  warnings?: string[];
  /** Address FFmpeg binds to (-localaddr) and the interface that owns it. */
  sourceIp?: string;
  nicName?: string;
}

interface EpisodeRow {
  id: number;
  filename: string;
  filePath: string;
  durationSeconds: number;
  sortOrder: number;
}

/** Only hostname-based URLs need the local DNS-safe proxy. */
function needsLiveProxy(url: string): boolean {
  try {
    const hostname = new URL(url).hostname;
    return !/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) && !hostname.includes(":");
  } catch {
    return false;
  }
}

/** True when the IPv4 address is assigned to one of this host's interfaces. */
export function isLocalIpv4(address: string): boolean {
  for (const addrs of Object.values(os.networkInterfaces())) {
    if (addrs?.some((addr) => addr.family === "IPv4" && addr.address === address)) return true;
  }
  return false;
}

/**
 * Map a playlist-relative elapsed time to the episode that should be on air.
 * Episodes with an unknown duration (0) are skipped rather than treated as
 * zero-length. Returns 0 when no duration information is available.
 */
/** Format a playlist-relative position as h:mm:ss. */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`
    : `${m}:${s.toString().padStart(2, "0")}`;
}

/**
 * Map a playlist-relative elapsed time to the episode that should be on air.
 * Episodes with an unknown duration (0) are skipped rather than treated as
 * zero-length. Returns 0 when no duration information is available.
 */
export function resolveEpisodeIndex(
  eps: Array<{ durationSeconds: number }>,
  elapsedSeconds: number
): number {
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

/** Maximum consecutive restart attempts before declaring fatal error */
const MAX_RESTART_ATTEMPTS = 3;

/**
 * Watermark logo drawn over every channel stream.
 * Stored in the project so the production bundle and systemd service can find it
 * regardless of where the server is launched from.
 */
const CHANNEL_LOGO_FILE = "edenlink-logo.png";

export function resolveChannelLogoPath(): string | null {
  const candidates: Array<string | undefined> = [
    process.env.PLAYOUT_LOGO_PATH?.trim(),
    path.resolve(process.cwd(), "server", "assets", CHANNEL_LOGO_FILE),
  ];
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    candidates.push(
      path.resolve(here, "assets", CHANNEL_LOGO_FILE),
      path.resolve(here, "..", "server", "assets", CHANNEL_LOGO_FILE)
    );
  } catch {
    // import.meta.url unavailable in some test loaders — cwd paths still work
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // Ignore inaccessible candidates
    }
  }
  return null;
}

/** Strip queue numbering and extension so the overlay shows only the movie name. */
function movieDisplayName(filename: string): string {
  const withoutExt = filename.replace(/\.[^.]+$/, "");
  return withoutExt.replace(/^\d+\s*-\s*/, "").trim() || withoutExt;
}

function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\{/g, "\\{")
    .replace(/\}/g, "\\}")
    .replace(/[\r\n]+/g, " ");
}

/** Movie queues (channel-4 AR / channel-5 EN) get the movie name text overlay. */
function isMovieChannelEpisodeList(eps: Array<{ filePath: string }>): boolean {
  return eps.some((ep) => {
    const folder = path.basename(path.dirname(ep.filePath));
    return folder === "channel-4" || folder === "channel-5";
  });
}

/** Write an ASS subtitle file that renders only the movie name at bottom-left. */
function writeMovieTitleAss(channelId: number, filename: string): string | null {
  try {
    const assPath = path.join(os.tmpdir(), `playout_title_ch${channelId}.ass`);
    const text = escapeAssText(movieDisplayName(filename));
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
      `Dialogue: 0,0:00:00.00,9:59:59.00,Movie,,0,0,0,,${text}`,
      "",
    ].join("\n");
    fs.writeFileSync(assPath, ass, "utf8");
    return assPath;
  } catch {
    return null;
  }
}

class StreamEngine extends EventEmitter {
  private states = new Map<number, ChannelState>();
  private processes = new Map<number, ChildProcess>();
  private timers = new Map<number, NodeJS.Timeout>();
  private episodeLists = new Map<number, EpisodeRow[]>();
  private restartAttempts = new Map<number, number>();
  private playlistPaths = new Map<number, string>();
  /** Channels currently playing a one-off "resume" run that ends at the list end. */
  private resumeRuns = new Set<number>();
  /** Debounced playlist reloads for active channels whose episodes changed. */
  private refreshTimers = new Map<number, NodeJS.Timeout>();
  private refreshing = new Set<number>();
  /** Last cumulative FFmpeg size= per channel, for usage deltas. */
  private lastSizes = new Map<number, number>();
  /** Channels playing movie episodes with per-episode poster overlays. */
  private movieLogoRuns = new Set<number>();
  /** Episode index currently spawned for a movie poster channel. */
  private movieLogoIndex = new Map<number, number>();
  private usageTimer: NodeJS.Timeout | null = null;
  private initialized = false;

  async init() {
    if (this.initialized) return;
    this.initialized = true;

    // Fold buffered byte deltas into hourly usage buckets every 15 s.
    if (!this.usageTimer) {
      this.usageTimer = setInterval(() => {
        void flushUsage();
      }, 15_000);
      this.usageTimer.unref?.();
    }

    // A crash or restart leaves the FFmpeg child running. It would keep
    // streaming to the same UDP destination alongside the resumed one.
    this.killOrphanedProcesses();

    const db = getDb();
    if (!db) return;

    // Load current states from DB — the process map is empty, so every channel
    // starts idle. Channels that were streaming when the previous process exited
    // are resumed once the states are in place.
    let resumeIds: number[] = [];
    try {
      const allChannels = await db.select().from(channels);
      for (const ch of allChannels) {
        // "starting" means a restart killed the previous process mid-start, so
        // the channel is still meant to be on air.
        if (ch.status === "active" || ch.status === "starting") resumeIds.push(ch.id);
        this.states.set(ch.id, {
          channelId: ch.id,
          status: "idle",
          currentEpisodeIndex: ch.currentEpisodeIndex,
          currentEpisodeName: ch.currentEpisodeName ?? "",
          elapsedSeconds: 0,
          totalSeconds: ch.totalSeconds,
        });
      }
    } catch (e) {
      console.warn("[StreamEngine] Could not load channel states:", e);
    }

    if (resumeIds.length > 0) {
      // Not awaited: the playlist and UDP output can come up while the HTTP
      // server is still starting.
      void this.resumeChannels(resumeIds);
    }
  }

  /** Restart channels that were still streaming when the server went down. */
  private async resumeChannels(channelIds: number[]) {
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
          `Auto-resume failed: ${(error as Error).message}`
        ).catch(() => {});
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }

  /** Kill FFmpeg children left behind by a previous server process. */
  private killOrphanedProcesses() {
    if (process.platform !== "linux") return;

    try {
      for (const entry of fs.readdirSync("/proc", { withFileTypes: true })) {
        if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue;
        const pid = Number(entry.name);
        if (pid === process.pid) continue;

        try {
          const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
          // Playlist name is app-specific: only our own playout FFmpeg matches.
          if (!cmdline.includes("ffmpeg") || !cmdline.includes("playout_ch")) continue;
          process.kill(pid, "SIGKILL");
          console.log(`[StreamEngine] Killed orphaned FFmpeg process ${pid}`);
        } catch {
          // Process exited while scanning, or is not ours to inspect
        }
      }
    } catch {
      // /proc unavailable — nothing to clean up
    }

    try {
      for (const file of fs.readdirSync(os.tmpdir())) {
        if (/^playout_ch\d+\.txt$/.test(file)) {
          fs.unlinkSync(path.join(os.tmpdir(), file));
        }
      }
    } catch {
      // Ignore temp cleanup errors
    }
  }

  /** True when the global stream filter will burn the EdenLink logo into episodes. */
  isLogoOverlayEnabled(): boolean {
    return resolveChannelLogoPath() !== null;
  }

  getState(channelId: number): ChannelState | undefined {
    return this.states.get(channelId);
  }

  getAllStates(): ChannelState[] {
    return Array.from(this.states.values()).map((state) => this.withHealth(state));
  }

  /** Attach live telemetry — FFmpeg speed, UDP backlog and derived warnings. */
  private withHealth(state: ChannelState): ChannelState {
    if (state.status !== "active" || !state.pid) {
      return { ...state, speed: undefined, udpBacklogBytes: undefined, warnings: undefined };
    }
    const udpBacklogBytes = readUdpBacklogBytes(state.pid);
    const warnings = evaluateStreamHealth({ speed: state.speed ?? null, udpBacklogBytes });
    return { ...state, udpBacklogBytes: udpBacklogBytes ?? undefined, warnings };
  }

  // ─── Start Channel ────────────────────────────────────────────────────────

  async startChannel(
    channelId: number,
    options: { resume?: boolean; startIndex?: number } = {}
  ): Promise<{ success: boolean; message: string }> {
    const db = getDb();
    if (!db) return { success: false, message: "Database not available" };

    const [ch] = await db.select().from(channels).where(eq(channels.id, channelId)).limit(1);
    if (!ch) return { success: false, message: "Channel not found" };

    const liveUrl = ch.streamUrl?.trim() || "";
    let validEps: EpisodeRow[] = [];

    if (liveUrl) {
      if (!/^https?:\/\//i.test(liveUrl)) {
        return { success: false, message: "Live stream URL must start with http:// or https://" };
      }
    } else {
      const eps = await db
        .select()
        .from(episodes)
        .where(eq(episodes.channelId, channelId))
        .orderBy(asc(episodes.sortOrder));

      if (eps.length === 0) {
        return { success: false, message: "No episodes configured for this channel" };
      }

      // Validate episode files exist
      validEps = eps.filter((ep) => {
        try {
          return fs.existsSync(ep.filePath);
        } catch {
          return false;
        }
      });

      if (validEps.length === 0) {
        return {
          success: false,
          message: "No valid episode files found. Check that file paths exist on this server.",
        };
      }
    }

    const [config] = await db
      .select()
      .from(streamConfigs)
      .where(eq(streamConfigs.channelId, channelId))
      .limit(1);

    if (!config) return { success: false, message: "Stream config not found" };

    // Without a destination FFmpeg would send to "udp://:0" and the operator
    // would see a healthy process that reaches nothing.
    if (!config.outputIp?.trim() || !config.outputPort) {
      const message =
        "No output destination set. Plug in the modulator, then pick its IP and port under Configuration → Output Destination.";
      await this.addLog(channelId, "warn", message);
      return { success: false, message };
    }

    // Refuse to start without a usable FFmpeg binary and explain how to fix it
    // instead of failing later with an opaque "spawn ffmpeg ENOENT".
    if (!resolveFfmpegBinary("ffmpeg")) {
      const message = ffmpegMissingMessage("ffmpeg");
      await this.addLog(channelId, "error", message);
      await this.setChannelError(channelId, message);
      return { success: false, message };
    }

    // Channel-level loop switch (defaults to enabled)
    const loop = ch.loopEnabled !== false;

    // Resume support: elapsedSeconds is the position inside the whole playlist,
    // so a stopped channel can continue at the same episode and offset instead
    // of starting over at episode 1. A caller can also force a specific episode
    // index (dashboard skip / play custom episode), which starts that episode
    // from its beginning.
    const playlistSeconds = liveUrl ? 0 : validEps.reduce((sum, ep) => sum + ep.durationSeconds, 0);
    let startOffset = 0;
    let startIndex = 0;
    const customStart = !liveUrl && options.startIndex !== undefined;
    if (!liveUrl && customStart) {
      startIndex = Math.min(
        Math.max(0, Math.floor(options.startIndex!)),
        validEps.length - 1
      );
      startOffset = validEps
        .slice(0, startIndex)
        .reduce((sum, ep) => sum + ep.durationSeconds, 0);
    } else if (!liveUrl && options.resume && ch.elapsedSeconds > 0) {
      startOffset = playlistSeconds > 0 ? ch.elapsedSeconds % playlistSeconds : ch.elapsedSeconds;
      startIndex = startOffset > 0 ? resolveEpisodeIndex(validEps, startOffset) : 0;
    }

    // Pick the interface that can actually reach this channel's output. A
    // matching local interface always wins over the saved value, so the NIC is
    // selected automatically and a stale IP from another host cannot break
    // playout. The saved selection is refreshed so the UI shows the real card.
    let sourceIp: string | undefined;
    let nicName: string | undefined;
    try {
      const nicRows = await db.select().from(qamConfig).limit(1);
      const savedIp = nicRows[0]?.sourceIp?.trim();
      // A multicast destination has no subnet to match, so keep the selected
      // card (or the first built-in one) as the source of the stream.
      const multicast = isMulticastIpv4(config.outputIp);
      let { target: local, pinned } = multicast
        ? {
            target:
              (savedIp ? localTargets().find((entry) => entry.address === savedIp) : undefined) ??
              localTargets()[0],
            pinned: false,
          }
        : resolveOutputTarget(config.outputIp, savedIp ?? "");
      // The routing table, not the saved name, decides which card carries the
      // stream: with two ports on the destination subnet the kernel can pick the
      // other one, and packets then leave with a source the modulator rejects.
      if (local) {
        const device = routeDeviceFor(config.outputIp, local.address);
        if (device && device !== local.name) {
          const actual = localTargets().find(
            (entry) =>
              entry.name === device && inSameSubnet(config.outputIp, entry.address, entry.netmask)
          );
          if (actual) {
            await this.addLog(
              channelId,
              "warn",
              `Kernel sends ${config.outputIp} via ${actual.name} (${actual.address}), not ${local.name} — using ${actual.name}`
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
            await db
              .update(qamConfig)
              .set({ sourceIp: local.address, selectedNicName: local.name })
              .where(eq(qamConfig.id, nicRows[0].id));
          }
          await this.addLog(
            channelId,
            "info",
            `Auto-selected network interface ${local.name} (${local.address}) — only it is on the ${local.subnet} network of output ${config.outputIp}`
          );
        }
      } else if (savedIp && isLocalIpv4(savedIp)) {
        sourceIp = savedIp;
        nicName = nicRows[0]?.selectedNicName?.trim() || undefined;
        await this.addLog(
          channelId,
          "warn",
          `No local interface is on the ${config.outputIp} network — falling back to saved ${savedIp} (${nicName ?? "unknown NIC"})`
        );
      } else if (savedIp) {
        await this.addLog(
          channelId,
          "warn",
          `Configured source IP ${savedIp} is not assigned to this server — streaming without -localaddr`
        );
      }
    } catch {
      // nicConfig table may not exist yet, ignore
    }

    // FFmpeg reports a healthy stream even when the destination is routed out
    // another interface, so flag a destination that is not on the NIC's network.
    if (sourceIp && !isMulticastIpv4(config.outputIp)) {
      const sourceSubnet = sourceIp.split(".").slice(0, 3).join(".");
      const destinationSubnet = config.outputIp.split(".").slice(0, 3).join(".");
      if (sourceSubnet !== destinationSubnet) {
        await this.addLog(
          channelId,
          "warn",
          `Output ${config.outputIp} is not on the ${sourceSubnet}.x network of the selected NIC (${sourceIp}) — packets will leave through another interface and never reach the modulator`
        );
      }
    }

    // Stop any existing process for this channel (without persisting idle)
    await this.stopChannel(channelId, false);

    // Reset restart counter
    this.restartAttempts.set(channelId, 0);

    // Update state to starting
    const nowPlaying = liveUrl ? "Live stream" : (validEps[startIndex]?.filename ?? "");
    const state: ChannelState = {
      channelId,
      status: "starting",
      currentEpisodeIndex: startIndex,
      currentEpisodeName: nowPlaying,
      elapsedSeconds: startOffset,
      totalSeconds: playlistSeconds,
      startedAt: new Date(),
      sourceIp,
      nicName,
    };
    this.states.set(channelId, { ...state });
    this.episodeLists.set(channelId, validEps);

    await db
      .update(channels)
      .set({
        status: "starting",
        currentEpisodeIndex: startIndex,
        currentEpisodeName: nowPlaying,
        elapsedSeconds: startOffset,
      })
      .where(eq(channels.id, channelId));

    await this.addLog(
      channelId,
      "info",
      liveUrl
        ? `Starting live channel "${ch.name}" from ${liveUrl} → udp://${config.outputIp}:${config.outputPort}`
        : customStart
          ? `Starting channel "${ch.name}" at episode ${startIndex + 1}/${validEps.length}: "${validEps[startIndex]?.filename ?? ""}" → udp://${config.outputIp}:${config.outputPort}`
          : startOffset > 0
            ? `Resuming channel "${ch.name}" at ${formatClock(startOffset)} — episode ${startIndex + 1}/${validEps.length} → udp://${config.outputIp}:${config.outputPort}`
            : `Starting channel "${ch.name}" with ${validEps.length} episodes → udp://${config.outputIp}:${config.outputPort}`
    );

    if (liveUrl) {
      await this.spawnLiveProcess(channelId, config, liveUrl, sourceIp);
    } else {
      // Write concat playlist and spawn FFmpeg
      this.spawnConcatProcess(
        channelId,
        config,
        validEps,
        sourceIp,
        loop,
        startOffset,
        customStart ? startIndex : undefined
      );
    }

    this.emit("stateChange", channelId, state);
    return { success: true, message: "Channel starting..." };
  }

  // ─── Spawn live stream input (HLS / HTTP) ────────────────────────────────

  private async spawnLiveProcess(
    channelId: number,
    config: {
      outputIp: string;
      outputPort: number;
      bitrateMbps: number;
      resolution: string;
      codec: string;
      protocol: string;
      secondaryIp?: string | null;
      secondaryPort?: number | null;
    },
    liveUrl: string,
    sourceIp: string | undefined
  ) {
    const ffmpegPath = resolveFfmpegBinary("ffmpeg");
    if (!ffmpegPath) {
      const message = ffmpegMissingMessage("ffmpeg");
      this.addLog(channelId, "error", message);
      await this.setChannelError(channelId, message);
      return;
    }

    // IP-literal sources connect directly. Hostname sources go through the
    // local proxy so the bundled FFmpeg never resolves DNS itself.
    let httpProxy: string | undefined;
    if (needsLiveProxy(liveUrl)) {
      try {
        httpProxy = await ensureLiveHttpProxy();
      } catch (error) {
        this.addLog(
          channelId,
          "warn",
          `Live proxy unavailable (${(error as Error).message}) — trying direct connection`
        );
      }
    }

    // The channel may have been stopped while the proxy was starting.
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
      config.secondaryIp && config.secondaryPort
        ? { ip: config.secondaryIp, port: config.secondaryPort }
        : null,
      true,
      httpProxy
    );

    this.addLog(channelId, "debug", `FFmpeg: ${ffmpegPath} ${cmd.join(" ")}`);

    let proc: ChildProcess;
    try {
      proc = spawn(ffmpegPath, cmd, {
        stdio: ["ignore", "pipe", "pipe"],
        detached: false,
      });
    } catch (err: unknown) {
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
      state.startedAt = new Date();
      this.states.set(channelId, { ...state });
    }

    const db = getDb();
    if (db) {
      db.update(channels)
        .set({
          status: "active",
          currentEpisodeIndex: 0,
          currentEpisodeName: "Live stream",
          elapsedSeconds: 0,
          totalSeconds: 0,
        })
        .where(eq(channels.id, channelId))
        .catch(() => {});
    }

    // A live process that stays up for a while should get a fresh set of
    // reconnect attempts after a later source drop.
    const resetTimer = setTimeout(() => {
      if (this.processes.get(channelId) === proc) this.restartAttempts.set(channelId, 0);
    }, 30_000);
    resetTimer.unref?.();

    this.addLog(
      channelId,
      "info",
      `Streaming live source ${liveUrl} → udp://${config.outputIp}:${config.outputPort}`
    );

    proc.stderr?.on("data", (data: Buffer) => {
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
        if (previous !== undefined && total > previous) {
          queueUsageBytes(channelId, total - previous);
        }
      }
      if (
        line.includes("Error") ||
        line.includes("error") ||
        line.includes("frame=") ||
        line.includes("fps=") ||
        line.includes("bitrate=")
      ) {
        this.addLog(channelId, line.toLowerCase().includes("error") ? "error" : "debug", line);
      }
    });

    proc.stdout?.on("data", (data: Buffer) => {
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
        const errMsg = `Live FFmpeg exited ${attempts} times (code=${code}). Giving up — check the live source URL.`;
        this.addLog(channelId, "error", errMsg);
        void this.setChannelError(channelId, errMsg);
        return;
      }

      this.addLog(
        channelId,
        "warn",
        `Live source ended (code=${code}) — reconnecting (attempt ${attempts}/${MAX_RESTART_ATTEMPTS})`
      );

      setTimeout(() => {
        const latestState = this.states.get(channelId);
        if (latestState && (latestState.status === "active" || latestState.status === "starting")) {
          void this.spawnLiveProcess(channelId, config, liveUrl, sourceIp);
        }
      }, 3000);
    });

    proc.on("error", (err) => {
      this.addLog(channelId, "error", `FFmpeg process error: ${err.message}`);
      void this.setChannelError(channelId, err.message);
    });
  }

  // ─── Write concat playlist and spawn FFmpeg ───────────────────────────────

  private spawnConcatProcess(
    channelId: number,
    config: {
      outputIp: string;
      outputPort: number;
      bitrateMbps: number;
      resolution: string;
      codec: string;
      protocol: string;
      secondaryIp?: string | null;
      secondaryPort?: number | null;
    },
    eps: EpisodeRow[],
    sourceIp: string | undefined,
    loop: boolean,
    seekSeconds = 0,
    forcedStartIndex?: number
  ) {
    // Resolve the binary again for restarts: the process environment (or the
    // bundled ffmpeg-static install) may have changed since the channel started.
    const ffmpegPath = resolveFfmpegBinary("ffmpeg");
    if (!ffmpegPath) {
      const message = ffmpegMissingMessage("ffmpeg");
      this.addLog(channelId, "error", message);
      this.setChannelError(channelId, message);
      return;
    }

    // Resume runs start at the saved episode with an `inpoint` offset instead of
    // a global -ss: the concat demuxer cannot seek hours into a multi-file
    // playlist (it would crawl in realtime), but seeks instantly inside the one
    // file it opens first. Such a run ends at the last episode; the exit handler
    // then starts the normal looping playlist from episode 1.
    const startIndex =
      forcedStartIndex !== undefined
        ? Math.min(Math.max(0, Math.floor(forcedStartIndex)), eps.length - 1)
        : seekSeconds > 0
          ? resolveEpisodeIndex(eps, seekSeconds)
          : 0;
    const offsetBeforeStart = eps
      .slice(0, startIndex)
      .reduce((sum, ep) => sum + ep.durationSeconds, 0);
    const inpoint = seekSeconds > 0 ? Math.max(0, seekSeconds - offsetBeforeStart) : 0;
    // Movie channels (with cached posters) play one movie per FFmpeg run so the
    // movie poster overlay changes with each movie. The exit handler advances
    // to the next episode when the current file ends.
    const moviePosterMode = isMovieChannelEpisodeList(eps);
    if (moviePosterMode) {
      this.movieLogoRuns.add(channelId);
      this.movieLogoIndex.set(channelId, startIndex);
      this.resumeRuns.delete(channelId);
    } else {
      this.movieLogoRuns.delete(channelId);
      this.movieLogoIndex.delete(channelId);
    }
    const runEps = moviePosterMode
      ? [eps[startIndex]!]
      : startIndex > 0
        ? eps.slice(startIndex)
        : eps;
    // A partial run starts at a chosen episode, plays to the end, then exits so
    // the exit handler can resume the normal full loop from episode 1. Disable
    // FFmpeg's own loop for this run so it does not loop the sliced playlist.
    const partialRun = !moviePosterMode && (seekSeconds > 0 || startIndex > 0) && loop;
    if (partialRun) this.resumeRuns.add(channelId);
    else if (!moviePosterMode) this.resumeRuns.delete(channelId);

    // Write a temporary concat playlist file
    const playlistPath = path.join(os.tmpdir(), `playout_ch${channelId}.txt`);
    try {
      // FFmpeg concat format: one "file 'path'" line per episode
      // Paths with backslashes on Windows need forward slashes or escaping
      const lines = runEps
        .map((ep, i) => {
          const file = `file '${ep.filePath.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`;
          return i === 0 && inpoint > 0.5 ? `${file}\ninpoint ${inpoint.toFixed(3)}` : file;
        })
        .join("\n");
      // Plain UTF-8 — a BOM makes FFmpeg's concat demuxer reject the first line
      fs.writeFileSync(playlistPath, lines + "\n", "utf8");
      this.playlistPaths.set(channelId, playlistPath);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.addLog(channelId, "error", `Failed to write concat playlist: ${msg}`);
      this.setChannelError(channelId, `Playlist write failed: ${msg}`);
      return;
    }

    const episodeTitlePath = moviePosterMode
      ? writeMovieTitleAss(channelId, eps[startIndex]?.filename ?? "")
      : null;
    const cmd = this.buildFfmpegArgs(
      playlistPath,
      config.outputIp,
      config.outputPort,
      config.bitrateMbps,
      config.resolution,
      config.protocol,
      sourceIp,
      true, // useConcat
      moviePosterMode ? false : partialRun ? false : loop,
      config.secondaryIp && config.secondaryPort
        ? { ip: config.secondaryIp, port: config.secondaryPort }
        : null,
      false,
      undefined,
      episodeTitlePath
    );

    this.addLog(channelId, "debug", `FFmpeg: ${ffmpegPath} ${cmd.join(" ")}`);

    let proc: ChildProcess;
    try {
      proc = spawn(ffmpegPath, cmd, {
        stdio: ["ignore", "pipe", "pipe"],
        detached: false,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.addLog(
        channelId,
        "error",
        `Failed to spawn FFmpeg (${ffmpegPath}): ${msg}. ${ffmpegMissingMessage("ffmpeg")}`
      );
      // Fatal: FFmpeg binary not found
      this.setChannelError(channelId, `FFmpeg not found: ${msg}`);
      return;
    }

    this.processes.set(channelId, proc);

    // Update state to active
    const state = this.states.get(channelId);
    if (state) {
      state.status = "active";
      const index = startIndex;
      state.currentEpisodeIndex = index;
      state.currentEpisodeName = eps[index]?.filename ?? "";
      state.elapsedSeconds = seekSeconds;
      state.totalSeconds = eps.reduce((sum, ep) => sum + ep.durationSeconds, 0);
      state.pid = proc.pid;
      state.startedAt = new Date();
      this.states.set(channelId, { ...state });
    }

    const db = getDb();
    if (db) {
      db.update(channels)
        .set({
          status: "active",
          currentEpisodeIndex: state?.currentEpisodeIndex ?? 0,
          currentEpisodeName: state?.currentEpisodeName ?? "",
          elapsedSeconds: seekSeconds,
        })
        .where(eq(channels.id, channelId))
        .catch(() => {});
    }

    this.addLog(
      channelId,
      "info",
      (partialRun
        ? `Started at ${formatClock(seekSeconds)} — episode ${startIndex + 1}/${eps.length}, playing to the end of the playlist, then looping from episode 1`
        : loop
          ? `Streaming ${eps.length} episode(s) in seamless loop via concat playlist`
          : `Streaming ${eps.length} episode(s) once (loop disabled)`)
    );

    // Capture FFmpeg stderr (progress/info output)
    proc.stderr?.on("data", (data: Buffer) => {
      const line = data.toString().trim();
      // FFmpeg reports "speed=1.02x" on its progress line. Keep the latest sample
      // so the dashboard can flag a stream that is not paced at realtime.
      const speedMatch = line.match(/speed=\s*([\d.]+)x/);
      if (speedMatch) {
        const parsed = Number(speedMatch[1]);
        const current = this.states.get(channelId);
        if (current && Number.isFinite(parsed) && parsed > 0) {
          current.speed = parsed;
          this.states.set(channelId, current);
        }
      }
      // FFmpeg's stats line also reports the cumulative output size
      // ("size=  12345kB"). Consecutive samples become the data-usage deltas;
      // the first sample and post-restart resets count as zero.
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
        if (previous !== undefined && total > previous) {
          queueUsageBytes(channelId, total - previous);
        }
      }

      // Only log important lines to avoid flooding
      if (
        line.includes("Error") ||
        line.includes("error") ||
        line.includes("frame=") ||
        line.includes("fps=") ||
        line.includes("bitrate=")
      ) {
        this.addLog(channelId, line.toLowerCase().includes("error") ? "error" : "debug", line);
      }
    });

    proc.stdout?.on("data", (data: Buffer) => {
      this.addLog(channelId, "debug", data.toString().trim());
    });

    // Start progress timer (tracks the current episode across the playlist)
    this.startProgressTimer(channelId, eps);

    // On process exit — classify and handle
    proc.on("exit", (code, signal) => {
      const currentState = this.states.get(channelId);
      if (!currentState || currentState.status === "idle" || currentState.status === "stopping") {
        return; // Intentional stop
      }

      // Clear progress timer
      const timer = this.timers.get(channelId);
      if (timer) {
        clearInterval(timer);
        this.timers.delete(channelId);
      }

      if (signal === "SIGKILL" || signal === "SIGTERM") {
        return; // Intentional kill — stopChannel handles state update
      }

      // Movie poster channels run one movie at a time: when the file ends,
      // continue with the next movie so its poster overlay is swapped in.
      if (code === 0 && this.movieLogoRuns.has(channelId)) {
        if (!loop) {
          this.movieLogoRuns.delete(channelId);
          this.movieLogoIndex.delete(channelId);
          this.addLog(channelId, "info", "Movie finished — looping disabled, channel stopped");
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
        const nextOffset = currentEps
          .slice(0, nextIndex)
          .reduce((sum, ep) => sum + ep.durationSeconds, 0);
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

      // The resume run reached the last episode — switch to the normal looping
      // playlist so playback continues from episode 1, as a loop would.
      if (code === 0 && this.resumeRuns.has(channelId)) {
        this.resumeRuns.delete(channelId);
        this.addLog(
          channelId,
          "info",
          "Reached the last episode in this run — continuing playlist loop from episode 1"
        );
        const resumeEps = this.episodeLists.get(channelId) ?? eps;
        this.spawnConcatProcess(channelId, config, resumeEps, sourceIp, loop, 0);
        return;
      }

      // Playlist finished with looping disabled — stop cleanly instead of retrying
      if (code === 0 && !loop) {
        this.addLog(channelId, "info", "Playlist finished — looping disabled, channel stopped");
        void this.stopChannel(channelId);
        return;
      }

      // Classify exit
      const isFatal = this.isFatalExit(code, signal);

      if (isFatal) {
        const errMsg = `FFmpeg exited fatally (code=${code}, signal=${signal}). Check FFmpeg installation and network connectivity.`;
        this.addLog(channelId, "error", errMsg);
        this.setChannelError(channelId, errMsg);
        return;
      }

      // Recoverable exit — attempt restart
      const attempts = (this.restartAttempts.get(channelId) ?? 0) + 1;
      this.restartAttempts.set(channelId, attempts);

      if (attempts > MAX_RESTART_ATTEMPTS) {
        const errMsg = `FFmpeg exited ${attempts} times (code=${code}). Giving up — check episode files and stream config.`;
        this.addLog(channelId, "error", errMsg);
        this.setChannelError(channelId, errMsg);
        return;
      }

      this.addLog(
        channelId,
        "warn",
        `FFmpeg exited with code ${code} — restarting (attempt ${attempts}/${MAX_RESTART_ATTEMPTS})`
      );

      // Restart after delay
      setTimeout(() => {
        const latestState = this.states.get(channelId);
        if (latestState && latestState.status === "active") {
          const currentEps = this.episodeLists.get(channelId) ?? eps;
          // Continue where the failed run stopped instead of restarting at the
          // first episode after a decode/network hiccup.
          this.spawnConcatProcess(
            channelId,
            config,
            currentEps,
            sourceIp,
            loop,
            Math.max(0, latestState.elapsedSeconds)
          );
        }
      }, 3000);
    });

    proc.on("error", (err) => {
      // Spawn-level errors (ENOENT, EACCES) — always fatal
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
  isFatalExit(code: number | null, signal: NodeJS.Signals | null): boolean {
    if (signal === "SIGSEGV" || signal === "SIGBUS" || signal === "SIGABRT") return true;
    if (code === 127 || code === 126) return true;
    return false;
  }

  // ─── Stop Channel ─────────────────────────────────────────────────────────

  /** `persistIdle=false` is used by startChannel, whose internal stop must not
   *  write "idle" over the row it is about to mark "starting" — a restart in
   *  between those two writes otherwise left the channel idle. */
  async stopChannel(channelId: number, persistIdle = true): Promise<{ success: boolean; message: string }> {
    const db = getDb();

    // Clear progress timer
    const timer = this.timers.get(channelId);
    if (timer) {
      clearInterval(timer);
      this.timers.delete(channelId);
    }

    // Kill FFmpeg process
    const proc = this.processes.get(channelId);
    if (proc && !proc.killed) {
      try {
        proc.kill("SIGKILL");
      } catch {
        // Process may already be dead
      }
      this.processes.delete(channelId);
    }

    // Clean up concat playlist temp file
    const playlistPath = this.playlistPaths.get(channelId);
    if (playlistPath) {
      try {
        fs.unlinkSync(playlistPath);
      } catch {
        // Ignore cleanup errors
      }
      this.playlistPaths.delete(channelId);
    }

    // Reset restart counter
    this.restartAttempts.delete(channelId);
    this.lastSizes.delete(channelId);
    this.movieLogoRuns.delete(channelId);
    this.movieLogoIndex.delete(channelId);
    await flushUsage();

    // Keep the position so Resume can continue where the channel stopped.
    const previous = this.states.get(channelId);
    const savedElapsed = previous?.elapsedSeconds ?? 0;
    const savedIndex = previous?.currentEpisodeIndex ?? 0;
    const savedName = previous?.currentEpisodeName ?? "";
    const savedTotal = previous?.totalSeconds ?? 0;

    const newState: ChannelState = {
      channelId,
      status: "idle",
      currentEpisodeIndex: savedIndex,
      currentEpisodeName: savedName,
      elapsedSeconds: savedElapsed,
      totalSeconds: savedTotal,
      pid: undefined,
    };
    this.states.set(channelId, newState);

    if (db && persistIdle) {
      await db
        .update(channels)
        .set({
          status: "idle",
          currentEpisodeIndex: savedIndex,
          currentEpisodeName: savedName,
          elapsedSeconds: savedElapsed,
          totalSeconds: savedTotal,
        })
        .where(eq(channels.id, channelId));
    }

    await this.addLog(
      channelId,
      "info",
      savedElapsed > 0
        ? `Channel stopped at ${formatClock(savedElapsed)} — press Resume to continue from here`
        : "Channel stopped"
    );
    this.emit("stateChange", channelId, newState);
    return { success: true, message: "Channel stopped" };
  }

  async restartChannel(channelId: number): Promise<{ success: boolean; message: string }> {
    await this.stopChannel(channelId);
    await new Promise((r) => setTimeout(r, 800));
    return this.startChannel(channelId);
  }

  /** Advance an active channel to the next valid episode in its playlist. */
  async skipEpisode(channelId: number): Promise<{ success: boolean; message: string }> {
    const db = getDb();
    if (!db) return { success: false, message: "Database not available" };
    const state = this.states.get(channelId);
    if (!state || state.status !== "active") {
      return { success: false, message: "Channel is not running" };
    }
    const eps = await db
      .select()
      .from(episodes)
      .where(eq(episodes.channelId, channelId))
      .orderBy(asc(episodes.sortOrder));
    const validEps = eps.filter((ep) => {
      try {
        return fs.existsSync(ep.filePath);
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
    return result.success
      ? { success: true, message: `Skipping to next episode: ${validEps[nextIndex]?.filename ?? ""}` }
      : result;
  }

  /** Start a channel at a specific episode from the beginning. */
  async playEpisode(
    channelId: number,
    episodeId: number
  ): Promise<{ success: boolean; message: string }> {
    const db = getDb();
    if (!db) return { success: false, message: "Database not available" };
    const eps = await db
      .select()
      .from(episodes)
      .where(eq(episodes.channelId, channelId))
      .orderBy(asc(episodes.sortOrder));
    const validEps = eps.filter((ep) => {
      try {
        return fs.existsSync(ep.filePath);
      } catch {
        return false;
      }
    });
    const targetIndex = validEps.findIndex((ep) => ep.id === episodeId);
    if (targetIndex < 0) {
      return { success: false, message: "Episode not found for this channel" };
    }
    const result = await this.startChannel(channelId, { startIndex: targetIndex });
    return result.success
      ? { success: true, message: `Playing episode: ${validEps[targetIndex]?.filename ?? ""}` }
      : result;
  }

  /** Continue a stopped channel from the position saved when it was stopped. */
  async resumeChannel(channelId: number): Promise<{ success: boolean; message: string }> {
    const result = await this.startChannel(channelId, { resume: true });
    return result.success ? { success: true, message: "Resuming from the last position..." } : result;
  }

  /** Debounced reload for an active channel after its episode list changes. */
  schedulePlaylistRefresh(channelId: number, delayMs = 2000) {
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
  async refreshChannelPlaylist(channelId: number): Promise<{ success: boolean; message: string }> {
    const state = this.states.get(channelId);
    if (!state || state.status !== "active") {
      return { success: true, message: "Channel not active" };
    }
    if (this.refreshing.has(channelId)) {
      this.schedulePlaylistRefresh(channelId, 1000);
      return { success: false, message: "Playlist refresh already in progress" };
    }
    this.refreshing.add(channelId);
    try {
      // stopChannel persists the live position; startChannel(resume) rebuilds the
      // concat playlist from the latest episodes and seeks back to that point.
      await this.stopChannel(channelId);
      await new Promise((resolve) => setTimeout(resolve, 300));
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
  async resumeAll(): Promise<{ resumed: number; skipped: number }> {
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

  async startAll(): Promise<void> {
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

  async stopAll(): Promise<void> {
    const db = getDb();
    if (!db) return;
    const allChannels = await db.select().from(channels);
    for (const ch of allChannels) {
      await this.stopChannel(ch.id);
    }
  }

  // ─── Progress Timer ───────────────────────────────────────────────────────

  private startProgressTimer(channelId: number, eps: EpisodeRow[]) {
    // Clear any existing timer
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
      // Wrap elapsed time within total playlist duration (loop display)
      if (totalDuration > 0 && state.elapsedSeconds >= totalDuration) {
        state.elapsedSeconds = state.elapsedSeconds % totalDuration;
      }
      if (totalDuration > 0) {
        const index = resolveEpisodeIndex(eps, state.elapsedSeconds);
        state.currentEpisodeIndex = index;
        state.currentEpisodeName = eps[index]?.filename ?? state.currentEpisodeName;
      }
      this.states.set(channelId, { ...state });

      // Persist on episode change and every 5s to reduce writes
      const episodeChanged = state.currentEpisodeIndex !== previousIndex;
      if (episodeChanged || state.elapsedSeconds % 5 === 0) {
        const db = getDb();
        if (db) {
          await db
            .update(channels)
            .set({
              elapsedSeconds: state.elapsedSeconds,
              currentEpisodeIndex: state.currentEpisodeIndex,
              currentEpisodeName: state.currentEpisodeName,
            })
            .where(eq(channels.id, channelId))
            .catch(() => {});
        }
      }

      this.emit("progress", channelId, state);
    }, 1000);

    this.timers.set(channelId, timer);
  }

  // ─── Error State ──────────────────────────────────────────────────────────

  private async setChannelError(channelId: number, message: string) {
    // Clear progress timer
    const timer = this.timers.get(channelId);
    if (timer) {
      clearInterval(timer);
      this.timers.delete(channelId);
    }

    // Kill process if still running
    const proc = this.processes.get(channelId);
    if (proc && !proc.killed) {
      try { proc.kill("SIGKILL"); } catch { /* ignore */ }
      this.processes.delete(channelId);
    }

    const state = this.states.get(channelId);
    const errorState: ChannelState = {
      channelId,
      status: "error",
      currentEpisodeIndex: state?.currentEpisodeIndex ?? 0,
      currentEpisodeName: state?.currentEpisodeName ?? "",
      elapsedSeconds: 0,
      totalSeconds: state?.totalSeconds ?? 0,
      lastError: message,
    };
    this.states.set(channelId, errorState);

    const db = getDb();
    if (db) {
      await db
        .update(channels)
        .set({ status: "error" })
        .where(eq(channels.id, channelId))
        .catch(() => {});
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
  buildFfmpegArgs(
    filePath: string,
    outputIp: string,
    outputPort: number,
    bitrateMbps: number,
    resolution: string,
    protocol: string,
    sourceIp?: string,
    useConcat = false,
    loop = true,
    secondary?: { ip: string; port: number } | null,
    live = false,
    httpProxy?: string,
    titleAssPath?: string | null
  ): string[] {
    const resMap: Record<string, string> = {
      "1080p": "1920x1080",
      "720p": "1280x720",
      SD: "720x576",
    };
    const size = resMap[resolution] ?? "1920x1080";
    const bitrateK = Math.round(bitrateMbps * 1000);
    // Match the H.264 level to the selected raster. Level 3.0 cannot legally
    // carry 1080p frames and can make hardware decoders reject the stream.
    const h264Level = resolution === "1080p" ? "4.0" : resolution === "720p" ? "3.1" : "3.0";

    // Build output URL — always UDP for DEXIN compatibility
    const url = `udp://${outputIp}:${outputPort}`;

    const args: string[] = [];

    if (live) {
      // Live HLS/HTTP input has its own clock; never pace it with -re.
      args.push("-rw_timeout", "15000000");
      if (httpProxy) args.push("-http_proxy", httpProxy);
      args.push("-i", filePath);
    } else if (useConcat) {
      // Pace the concat input at real time. Without -re FFmpeg encodes as fast as
      // the CPU allows (measured 9x) and floods the modulator far above -muxrate.
      args.push("-re");
      // Seamless loop via concat demuxer — every episode plays back-to-back
      args.push("-f", "concat", "-safe", "0");
      if (loop) {
        args.push("-stream_loop", "-1");
      }
      args.push("-i", filePath);
    } else {
      // Single file, realtime read
      args.push("-re", "-i", filePath);
    }

    // Burn the EdenLink logo into the top-left area of every stream, offset
    // slightly right from the left edge. Decode the PNG once and let overlay
    // repeat its last frame (`eof_action=repeat`, `repeatlast=1`): `-loop 1`
    // on the image input decodes the PNG repeatedly and burns CPU, while a
    // stateful `loop` filter can stop producing the logo during long-running
    // playlists. Keeping the overlay alive via repeatlast is both cheap and
    // stable for every source format and loop boundary.
    const logoPath = resolveChannelLogoPath();
    let titleOverlayPath: string | null = null;
    if (titleAssPath) {
      try {
        if (fs.existsSync(titleAssPath)) titleOverlayPath = titleAssPath;
      } catch {
        // Ignore missing subtitle file
      }
    }
    if (logoPath || titleOverlayPath) {
      const [outWidth, outHeight] = size.split("x").map(Number);
      const margin = Math.max(8, Math.round(outWidth * 0.015));
      // Left side, shifted slightly right of the corner (50% further left
      // than the previous 4% offset).
      const logoX = margin + Math.round(outWidth * 0.02);
      const filters: string[] = [`[0:v]scale=${outWidth}:${outHeight}[vbase]`];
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
        const escaped = titleOverlayPath
          .replace(/\\/g, "\\\\")
          .replace(/:/g, "\\:")
          .replace(/'/g, "\\'");
        filters.push(`[${current}]subtitles='${escaped}'[vout]`);
        current = "vout";
      }
      if (current !== "vout") {
        // Logo-only chain keeps the same output label as the original command.
        filters[filters.length - 1] = filters[filters.length - 1]!.replace("[vlogo]", "[vout]");
      }
      args.push("-filter_complex", filters.join(";"), "-map", "[vout]", "-map", "0:a:0?");
    }

    args.push(
      "-c:v", "libx264",        // H.264 video codec
      "-pix_fmt", "yuv420p",    // Pixel format for compatibility
      "-profile:v", "baseline", // H.264 baseline profile
      "-level:v", h264Level,     // H.264 level matched to output resolution
      "-b:v", `${bitrateK}k`,   // Video bitrate
      "-maxrate", `${Math.round(bitrateK * 1.2)}k`, // Max bitrate
      "-bufsize", `${bitrateK * 2}k`,   // Buffer size
      "-s", size,               // Resolution
      "-preset", "ultrafast",   // Fastest encoding (sacrifice quality for speed)
      // Bound the encoder's thread pool. x264 otherwise sizes it for the whole
      // host (~1.5 cores × 32 here) per stream; measured on this box, 8 threads
      // keeps 5.45× realtime per stream versus 5.58× unbounded, so the cap costs
      // nothing and stops concurrent channels from oversubscribing the CPU.
      "-threads", "8",
      "-r", "25",               // Output framerate (25 fps)
      "-g", "50",               // GOP size (2 seconds at 25fps)
      "-c:a", "libmp3lame",     // MP3 audio codec (better VLC compatibility)
      "-b:a", "128k",           // Audio bitrate
      "-ar", "48000",           // Audio sample rate
      "-f", "mpegts",           // MPEG-TS container (SPTS)
      "-muxrate", `${bitrateK + 128}k`, // Mux rate for MPEG-TS
      "-fflags", "nobuffer"     // Minimize buffering
    );

    // Bind to specific NIC if sourceIp provided
    if (sourceIp && sourceIp.trim() !== "") {
      args.push("-localaddr", sourceIp);
    }

    // 7 × 188-byte TS packets per datagram (1316 bytes). FFmpeg's default 1472
    // exceeds VLC's receive buffer, which then reports "packet truncated
    // (MTU was 1316)" and loses data; 1316 is also the DVB norm.
    if (secondary && secondary.ip.trim() !== "") {
      // One encode, two destinations: tee duplicates the same mux to both UDP
      // targets. Each destination must be a separate tee slave.
      const primaryUrl = `udp://${outputIp}:${outputPort}?pkt_size=1316`;
      const secondaryUrl = `udp://${secondary.ip}:${secondary.port}?pkt_size=1316`;
      // With the logo/title overlay the streams are already mapped to [vout] + audio.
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
  buildFfmpegCommand(
    filePath: string,
    outputIp: string,
    outputPort: number,
    bitrateMbps: number,
    resolution: string,
    protocol: string,
    sourceIp?: string,
    live = false
  ): string {
    const args = this.buildFfmpegArgs(
      filePath,
      outputIp,
      outputPort,
      bitrateMbps,
      resolution,
      protocol,
      sourceIp,
      false, // single-file preview
      true,
      null,
      live
    );
    return "ffmpeg " + args.map((a) => (a.includes(" ") ? `"${a}"` : a)).join(" ");
  }

  // ─── Logging ──────────────────────────────────────────────────────────────

  async addLog(
    channelId: number,
    level: "info" | "warn" | "error" | "debug",
    message: string
  ) {
    const db = getDb();
    if (!db) return;
    try {
      await db.insert(streamLogs).values({ channelId, level, message });
    } catch {
      // Ignore log write failures
    }
  }
}

export const streamEngine = new StreamEngine();
