/**
 * Playout health checks.
 *
 * Two failure modes are invisible in the channel status but break the broadcast:
 *   - FFmpeg encodes faster than realtime (a missing `-re`) and floods the
 *     modulator far above the configured muxrate.
 *   - The UDP socket backs up because the link/modulator cannot absorb the
 *     stream; packets are dropped once the send buffer is full.
 *
 * Both are measured from the running process: `speed=` from FFmpeg's stderr and
 * the socket's tx_queue from /proc, so they reflect reality rather than config.
 */

import * as fs from "fs";

/** FFmpeg's reported speed drifts slightly around 1.0x even when healthy. */
export const SPEED_MIN = 0.85;
export const SPEED_MAX = 1.15;

/**
 * Beyond this the kernel send buffer is filling up — datagrams start dropping.
 * The default buffer is 208 KB and steady state is 0, but the muxrate pacing
 * produces short bursts of ~33 KB; alarm at ~1/3 of the buffer, not on jitter.
 */
export const BACKLOG_LIMIT_BYTES = 64 * 1024;

export interface StreamHealthInput {
  speed: number | null;
  udpBacklogBytes: number | null;
}

export interface StreamHealth {
  speed: number | null;
  udpBacklogBytes: number | null;
  warnings: string[];
}

/** Turn the raw measurements into operator-facing warnings (empty = healthy). */
export function evaluateStreamHealth(input: StreamHealthInput): string[] {
  const warnings: string[] = [];
  const { speed, udpBacklogBytes } = input;

  if (speed !== null && Number.isFinite(speed) && speed > SPEED_MAX) {
    warnings.push(
      `FFmpeg is encoding at ${speed.toFixed(1)}× realtime — the modulator receives roughly ` +
        `${speed.toFixed(1)}× the configured bitrate, well above its muxrate.`
    );
  } else if (speed !== null && Number.isFinite(speed) && speed > 0 && speed < SPEED_MIN) {
    // Either the encoder or the source is behind — the speed sample alone does
    // not say which, so do not blame the CPU outright.
    warnings.push(
      `FFmpeg is running below realtime (${speed.toFixed(2)}×) — the stream is falling ` +
        `behind and viewers will see stutter.`
    );
  }

  if (udpBacklogBytes !== null && udpBacklogBytes > BACKLOG_LIMIT_BYTES) {
    warnings.push(
      `UDP socket has ${Math.round(udpBacklogBytes / 1024)} KB queued — the network or the ` +
        `modulator cannot absorb the stream, packets are being dropped.`
    );
  }

  return warnings;
}

/**
 * Bytes waiting in the process's UDP send buffers.
 *
 * Linux-only: reads the socket inodes held by the PID from /proc/<pid>/fd and
 * sums their tx_queue in /proc/net/udp{,6}. Returns null when the data is not
 * available (other platforms, process gone, or not a UDP socket), so callers
 * simply skip the backlog warning instead of reporting a false alarm.
 */
export function readUdpBacklogBytes(pid: number): number | null {
  try {
    const fdDir = `/proc/${pid}/fd`;
    const inodes = new Set<string>();
    for (const fd of fs.readdirSync(fdDir)) {
      try {
        const match = fs.readlinkSync(`${fdDir}/${fd}`).match(/^socket:\[(\d+)\]$/);
        if (match) inodes.add(match[1]);
      } catch {
        // fd closed between readdir and readlink — ignore
      }
    }
    if (inodes.size === 0) return null;

    let total = 0;
    let found = false;
    for (const table of ["/proc/net/udp", "/proc/net/udp6"]) {
      let raw: string;
      try {
        raw = fs.readFileSync(table, "utf8");
      } catch {
        continue;
      }
      for (const line of raw.split("\n").slice(1)) {
        const cols = line.trim().split(/\s+/);
        // sl local rem st tx_queue:rx_queue tr:tm->when retrnsmt uid timeout inode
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
