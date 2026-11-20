/**
 * Output self-test: send a few seconds of MPEG-TS to the configured
 * destination and report how many bytes FFmpeg produced plus how much traffic
 * actually left each network interface.
 */

import { spawn } from "child_process";
import * as fs from "fs";
import { ffmpegMissingMessage, resolveFfmpegBinary } from "./ffmpeg";
import { findLocalTarget, localTargets } from "./netTargets";

export interface OutputTestResult {
  ok: boolean;
  bytesSent: number;
  seconds: number;
  usedInterface: string | null;
  interfaceRates: Array<{ name: string; mbps: number }>;
  message: string;
}

const TEST_SECONDS = 4;

function txBytes(name: string): number | null {
  try {
    return Number(fs.readFileSync(`/sys/class/net/${name}/statistics/tx_bytes`, "utf8").trim());
  } catch {
    // Not Linux, or the interface vanished: no counters available
    return null;
  }
}

function frameSize(resolution: string): { width: number; height: number } {
  if (resolution === "720p") return { width: 1280, height: 720 };
  if (resolution === "SD") return { width: 720, height: 576 };
  return { width: 1920, height: 1080 };
}

export async function runOutputTest(options: {
  outputIp: string;
  outputPort: number;
  bitrateMbps: number;
  resolution: string;
  sourceIp?: string;
}): Promise<OutputTestResult> {
  const ffmpegPath = resolveFfmpegBinary("ffmpeg");
  if (!ffmpegPath) {
    return {
      ok: false,
      bytesSent: 0,
      seconds: 0,
      usedInterface: null,
      interfaceRates: [],
      message: ffmpegMissingMessage("ffmpeg"),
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
    `${Math.round(bitrate * 1024 * 1.05)}k`,
  ];
  if (options.sourceIp) args.push("-localaddr", options.sourceIp);
  args.push(`udp://${options.outputIp}:${options.outputPort}`);

  // A destination that never resolves at the link layer makes UDP writes block,
  // so a stalled test must be killed instead of hanging the request.
  let stalled = false;
  const bytesSent = await new Promise<number>((resolve, reject) => {
    const proc = spawn(ffmpegPath, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    let lastSize = 0;
    let pending = "";
    const watchdog = setTimeout(() => {
      stalled = true;
      proc.kill("SIGKILL");
    }, (TEST_SECONDS + 8) * 1000);

    proc.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    proc.stdout.on("data", (chunk: Buffer) => {
      pending += chunk.toString();
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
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
        resolve(lastSize);
        return;
      }
      const detail = stderr.trim().split("\n").filter(Boolean).pop();
      reject(new Error(`Test stream failed (exit ${code})${detail ? `: ${detail}` : ""}`));
    });
  });

  const seconds = Math.max(1, (Date.now() - startedAt) / 1000);
  const countersAvailable = interfaceNames.some((name) => before.get(name) !== null);
  const interfaceRates = interfaceNames.map((name) => {
    const after = txBytes(name);
    const started = before.get(name) ?? null;
    const delta = after !== null && started !== null ? Math.max(0, after - started) : 0;
    return { name, mbps: Math.round((delta * 8) / seconds / 1_000_000) };
  });

  const usedRate = target ? interfaceRates.find((entry) => entry.name === target.name)?.mbps ?? null : null;
  const delivered = usedRate !== null && usedRate > 0;
  const ok = !stalled && (countersAvailable ? bytesSent > 0 && delivered : bytesSent > 0);

  const traffic = interfaceRates
    .filter((entry) => entry.mbps > 0)
    .map((entry) => `${entry.name} ${entry.mbps} Mbps`)
    .join(", ");

  const message =
    `Sent ${Math.round(bytesSent / 1024)} KB of test MPEG-TS to udp://${options.outputIp}:${options.outputPort} ` +
    `in ${seconds.toFixed(1)}s` +
    (traffic ? `; interface traffic: ${traffic}` : countersAvailable ? "; no interface traffic detected" : "") +
    (target ? ` (via ${target.name} ${target.subnet})` : " (no interface on the destination subnet)") +
    (stalled
      ? "; the test stalled — no host answered for this address, so the packets could not be delivered"
      : "");

  return {
    ok,
    bytesSent,
    seconds: Math.round(seconds * 10) / 10,
    usedInterface: target?.name ?? null,
    interfaceRates: interfaceRates.filter((entry) => entry.mbps > 0),
    message,
  };
}
