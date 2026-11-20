/**
 * Device metrics for the System page.
 *
 * Everything here comes from the host the playout server runs on, so the page
 * shows what the broadcast actually consumes: CPU, memory, disk, and per-NIC
 * throughput (the stream leaves through one of those interfaces).
 *
 * Rates are computed from two samples, so the first call after startup reports
 * null throughput rather than a meaningless average since boot. All readers are
 * best-effort and return null where the platform does not expose the value —
 * the UI hides what is unknown instead of guessing.
 */

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

export interface CpuStats {
  model: string;
  cores: number;
  usagePercent: number | null;
}

export interface MemoryStats {
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  usagePercent: number;
}

export interface DiskStats {
  path: string;
  totalBytes: number | null;
  usedBytes: number | null;
  freeBytes: number | null;
  usagePercent: number | null;
}

export interface NetworkInterfaceStats {
  name: string;
  addresses: string[];
  state: string | null;
  speedMbps: number | null;
  rxBytesPerSec: number | null;
  txBytesPerSec: number | null;
  rxTotalBytes: number | null;
  txTotalBytes: number | null;
}

export interface TemperatureReading {
  /** hwmon label (e.g. "Package id 0") or thermal-zone type. */
  source: string;
  celsius: number;
}

export interface SystemStats {
  hostname: string;
  platform: string;
  release: string;
  arch: string;
  nodeVersion: string;
  uptimeSeconds: number;
  processUptimeSeconds: number;
  loadAverage: number[];
  cpu: CpuStats;
  memory: MemoryStats;
  disk: DiskStats;
  databaseBytes: number | null;
  temperatures: TemperatureReading[];
  network: NetworkInterfaceStats[];
}

// ─── CPU ──────────────────────────────────────────────────────────────────────

interface CpuTimes {
  idle: number;
  total: number;
}

function readCpuTimes(): CpuTimes {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.irq + t.idle;
  }
  return { idle, total };
}

let previousCpu: CpuTimes | null = null;

/** CPU busy percentage between the two most recent calls. */
export function readCpuUsage(): number | null {
  const current = readCpuTimes();
  const previous = previousCpu;
  previousCpu = current;

  if (previous) {
    const totalDelta = current.total - previous.total;
    const idleDelta = current.idle - previous.idle;
    if (totalDelta > 0 && idleDelta >= 0) {
      return Math.round(((totalDelta - idleDelta) / totalDelta) * 1000) / 10;
    }
  }

  // First sample: average since boot
  if (current.total > 0) {
    return Math.round(((current.total - current.idle) / current.total) * 1000) / 10;
  }
  return null;
}

// ─── Memory & disk ────────────────────────────────────────────────────────────

export function readMemory(): MemoryStats {
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = totalBytes - freeBytes;
  return {
    totalBytes,
    usedBytes,
    freeBytes,
    usagePercent: totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0,
  };
}

export function readDisk(target: string = process.cwd()): DiskStats {
  try {
    const stats = fs.statfsSync(target);
    const totalBytes = stats.bsize * stats.blocks;
    const usedBytes = (stats.blocks - stats.bfree) * stats.bsize;
    const freeBytes = stats.bavail * stats.bsize;
    return {
      path: target,
      totalBytes,
      usedBytes,
      freeBytes,
      usagePercent: totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : null,
    };
  } catch {
    return { path: target, totalBytes: null, usedBytes: null, freeBytes: null, usagePercent: null };
  }
}

// ─── Temperature ──────────────────────────────────────────────────────────────

/** CPU package / board sensors, in °C. Empty when the host exposes none. */
export function readTemperatures(): TemperatureReading[] {
  const readings: TemperatureReading[] = [];
  const add = (source: string, milli: number | null) => {
    if (milli === null || milli <= 0 || milli > 150000) return;
    if (readings.some((entry) => entry.source === source)) return;
    readings.push({ source, celsius: Math.round(milli / 100) / 10 });
  };

  // hwmon: keep the package sensors (per-core values only repeat them)
  try {
    for (const hw of Array.from(fs.readdirSync("/sys/class/hwmon")).sort()) {
      const dir = `/sys/class/hwmon/${hw}`;
      const chip = readText(`${dir}/name`) ?? hw;
      for (const file of Array.from(fs.readdirSync(dir))) {
        const match = file.match(/^temp(\d+)_input$/);
        if (!match) continue;
        const label = readText(`${dir}/temp${match[1]}_label`) ?? "";
        if (/^core\s+\d+$/i.test(label)) continue;
        add(label || chip, readCounter(`${dir}/${file}`));
      }
    }
  } catch {
    // Not Linux — fall through to thermal zones
  }

  // thermal zones are a useful fallback when hwmon is unavailable
  if (readings.length === 0) {
    try {
      for (const zone of Array.from(fs.readdirSync("/sys/class/thermal"))) {
        if (!zone.startsWith("thermal_zone")) continue;
        const dir = `/sys/class/thermal/${zone}`;
        add(readText(`${dir}/type`) ?? zone, readCounter(`${dir}/temp`));
      }
    } catch {
      // No thermal information on this platform
    }
  }

  // Hottest first, and only the couple that matter on the page
  return readings.sort((a, b) => b.celsius - a.celsius).slice(0, 4);
}

// ─── Network ──────────────────────────────────────────────────────────────────

const NET_DIR = "/sys/class/net";

interface NetCounters {
  rx: number;
  tx: number;
  at: number;
}

const previousNet = new Map<string, NetCounters>();

function readCounter(file: string): number | null {
  try {
    const value = Number(fs.readFileSync(file, "utf8").trim());
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8").trim() || null;
  } catch {
    return null;
  }
}

function interfaceAddresses(name: string): string[] {
  const entries = os.networkInterfaces()[name] ?? [];
  return entries
    .filter((entry) => entry.address)
    .map((entry) => `${entry.address}/${entry.netmask}`.replace(/\/undefined$/, ""));
}

export function readNetwork(): NetworkInterfaceStats[] {
  const names = new Set(Object.keys(os.networkInterfaces()));
  try {
    for (const name of fs.readdirSync(NET_DIR)) names.add(name);
  } catch {
    // Not Linux — fall back to the interfaces Node knows about
  }

  const now = Date.now();
  const result: NetworkInterfaceStats[] = [];

  for (const name of Array.from(names).sort()) {
    if (name === "lo") continue;

    // Byte counters live one level down in statistics/ (operstate/speed do not)
    const rxTotalBytes = readCounter(path.join(NET_DIR, name, "statistics", "rx_bytes"));
    const txTotalBytes = readCounter(path.join(NET_DIR, name, "statistics", "tx_bytes"));
    const previous = previousNet.get(name);
    let rxBytesPerSec: number | null = null;
    let txBytesPerSec: number | null = null;

    if (previous && rxTotalBytes !== null && txTotalBytes !== null) {
      const seconds = (now - previous.at) / 1000;
      // Counters reset when an interface is recreated — never report negatives
      if (seconds > 0.2 && rxTotalBytes >= previous.rx && txTotalBytes >= previous.tx) {
        rxBytesPerSec = Math.round((rxTotalBytes - previous.rx) / seconds);
        txBytesPerSec = Math.round((txTotalBytes - previous.tx) / seconds);
      }
    }

    if (rxTotalBytes !== null && txTotalBytes !== null) {
      previousNet.set(name, { rx: rxTotalBytes, tx: txTotalBytes, at: now });
    }

    const speed = readCounter(path.join(NET_DIR, name, "speed"));

    result.push({
      name,
      addresses: interfaceAddresses(name),
      state: readText(path.join(NET_DIR, name, "operstate")),
      speedMbps: speed !== null && speed > 0 ? speed : null,
      rxBytesPerSec,
      txBytesPerSec,
      rxTotalBytes,
      txTotalBytes,
    });
  }

  return result;
}

// ─── Snapshot ─────────────────────────────────────────────────────────────────

function databaseBytes(): number | null {
  try {
    return fs.statSync(path.join(process.cwd(), "playout.db")).size;
  } catch {
    return null;
  }
}

// ─── Rolling history ──────────────────────────────────────────────────────────

export interface MetricHistoryPoint {
  /** Epoch milliseconds of the sample. */
  at: number;
  cpu: number | null;
  txMbps: number;
  rxMbps: number;
}

/** 400 points at the 3 s sampler interval ≈ 20 minutes of history. */
const HISTORY_LIMIT = 400;
const history: MetricHistoryPoint[] = [];
let sampler: NodeJS.Timeout | null = null;

function recordHistory(stats: SystemStats) {
  const txBytes = stats.network.reduce((sum, nic) => sum + (nic.txBytesPerSec ?? 0), 0);
  const rxBytes = stats.network.reduce((sum, nic) => sum + (nic.rxBytesPerSec ?? 0), 0);
  history.push({
    at: Date.now(),
    cpu: stats.cpu.usagePercent,
    txMbps: (txBytes * 8) / 1e6,
    rxMbps: (rxBytes * 8) / 1e6,
  });
  if (history.length > HISTORY_LIMIT) history.splice(0, history.length - HISTORY_LIMIT);
}

/** Most recent history points (default: the 2-minute window the charts show). */
export function getMetricHistory(limit = 40): MetricHistoryPoint[] {
  return history.slice(-limit);
}

/**
 * Sample the device every `intervalMs` so history keeps filling while no page is
 * open — that is what lets the charts survive a reload. Started on first use and
 * unref'd so it never keeps the process alive.
 */
export function startSystemSampler(intervalMs = 3000) {
  if (sampler) return;
  sampler = setInterval(() => recordHistory(readSystemStats()), intervalMs);
  sampler.unref?.();
  recordHistory(readSystemStats());
}

export function readSystemStats(): SystemStats {
  startSystemSampler();
  const cpus = os.cpus();
  return {
    hostname: os.hostname(),
    platform: os.platform(),
    release: os.release(),
    arch: os.arch(),
    nodeVersion: process.version,
    uptimeSeconds: Math.round(os.uptime()),
    processUptimeSeconds: Math.round(process.uptime()),
    loadAverage: os.loadavg().map((value) => Math.round(value * 100) / 100),
    cpu: {
      model: cpus[0]?.model?.trim() ?? "Unknown CPU",
      cores: cpus.length,
      usagePercent: readCpuUsage(),
    },
    memory: readMemory(),
    disk: readDisk(),
    databaseBytes: databaseBytes(),
    temperatures: readTemperatures(),
    network: readNetwork(),
  };
}
