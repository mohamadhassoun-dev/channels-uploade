/**
 * Task-manager style metrics: CPU, memory and network usage grouped by app.
 *
 * CPU comes from /proc/<pid>/stat deltas (normalized to total host capacity,
 * like Windows Task Manager), memory from /proc/<pid>/statm, and per-app TCP
 * internet rates from `ss -tinp` byte counters. Total network throughput comes
 * from the host interface counters. Localhost connections are excluded from
 * per-app network so the column reflects external/internet traffic.
 */

import fs from "fs";
import os from "os";
import { execFile } from "child_process";
import { promisify } from "util";
import { readCpuUsage, readMemory, readNetwork } from "./systemInfo";

const execFileAsync = promisify(execFile);
const CLK_TCK = 100;
const PAGE_SIZE = 4096;

export interface TaskManagerApp {
  name: string;
  processCount: number;
  cpuPercent: number;
  memoryBytes: number;
  memoryPercent: number;
  rxBytesPerSec: number;
  txBytesPerSec: number;
  connections: number;
}

export interface TaskManagerStatus {
  cpuPercent: number | null;
  cores: number;
  loadAverage: number[];
  memory: {
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
    usagePercent: number;
  };
  network: {
    rxBytesPerSec: number | null;
    txBytesPerSec: number | null;
    rxTotalBytes: number | null;
    txTotalBytes: number | null;
  };
  totalProcesses: number;
  apps: TaskManagerApp[];
  updatedAt: string;
}

interface ProcSnapshot {
  ticks: number;
  startTime: number;
}

interface SocketSample {
  pid: number;
  sent: number;
  recv: number;
}

interface ProcSample {
  pid: number;
  name: string;
  cpuPercent: number;
  memoryBytes: number;
}

let previousProcs = new Map<number, ProcSnapshot>();
let previousProcAt = 0;
let previousSockets = new Map<string, SocketSample>();
let previousNetAt = 0;

function isLoopback(endpoint: string): boolean {
  const host = endpoint.replace(/:\d+$/, "");
  return host.startsWith("127.") || host === "::1" || host === "[::1]" || host === "localhost";
}

function readProcSample(pid: number, cores: number, now: number): { sample: ProcSample; snapshot: ProcSnapshot } | null {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const closeParen = stat.lastIndexOf(")");
    const openParen = stat.indexOf("(");
    if (closeParen < 0 || openParen < 0) return null;

    const comm = stat.slice(openParen + 1, closeParen);
    const fields = stat.slice(closeParen + 2).trim().split(/\s+/);
    const utime = Number(fields[11]);
    const stime = Number(fields[12]);
    const startTime = Number(fields[19]);
    if (!Number.isFinite(utime) || !Number.isFinite(stime) || !Number.isFinite(startTime)) return null;

    const cmdRaw = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
    const cmdParts = cmdRaw.split("\0").filter(Boolean);
    // Kernel threads have no command line — skip them, they are not "apps".
    if (cmdParts.length === 0) return null;

    const statm = fs.readFileSync(`/proc/${pid}/statm`, "utf8").split(/\s+/);
    const rssPages = Number(statm[1] ?? 0);
    const memoryBytes = Number.isFinite(rssPages) ? Math.max(0, rssPages * PAGE_SIZE) : 0;

    const ticks = utime + stime;
    const name = (comm || cmdParts[0].split("/").pop() || "unknown").replace(/-MainThread$/, "");

    let cpuPercent = 0;
    const previous = previousProcs.get(pid);
    const elapsed = (now - previousProcAt) / 1000;
    if (previous && previous.startTime === startTime && previousProcAt > 0 && elapsed > 0.05) {
      const deltaTicks = ticks - previous.ticks;
      if (deltaTicks >= 0) {
        cpuPercent = (deltaTicks / CLK_TCK / elapsed / cores) * 100;
      }
    } else {
      // First sample: fall back to the lifetime average CPU so the table is useful immediately.
      const uptime = os.uptime();
      const startedAt = startTime / CLK_TCK;
      const lifetime = uptime - startedAt;
      if (lifetime > 0.5) {
        cpuPercent = (ticks / CLK_TCK / lifetime / cores) * 100;
      }
    }

    cpuPercent = Math.max(0, Math.min(100, Math.round(cpuPercent * 100) / 100));

    return {
      sample: { pid, name, cpuPercent, memoryBytes },
      snapshot: { ticks, startTime },
    };
  } catch {
    // Process exited while we were reading it.
    return null;
  }
}

async function readSocketSamples(now: number): Promise<Map<number, { sentPerSec: number; recvPerSec: number; connections: number }>> {
  let output = "";
  try {
    const result = await execFileAsync("ss", ["-tinp"], { timeout: 3000, maxBuffer: 8 * 1024 * 1024 });
    output = String(result.stdout ?? "");
  } catch (error) {
    const stdout = (error as { stdout?: string | Buffer } | null)?.stdout;
    output = stdout ? String(stdout) : "";
  }

  const sockets: Array<{ key: string; pid: number; sent: number; recv: number }> = [];
  const lines = output.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || line.startsWith(" ") || line.startsWith("\t") || line.startsWith("State")) continue;

    const userMatch = /users:\(\((.*)\)\)/.exec(line);
    if (!userMatch) continue;

    const tokens = line.trim().split(/\s+/);
    const local = tokens[3] ?? "";
    const peer = tokens[4] ?? "";
    if (isLoopback(local) || isLoopback(peer)) continue;

    const nextLine = lines[i + 1] ?? "";
    const infoLine = nextLine.startsWith("\t") || nextLine.startsWith(" ") ? nextLine : "";
    const sent = Number(/bytes_sent:(\d+)/.exec(infoLine)?.[1] ?? 0);
    const recv = Number(/bytes_received:(\d+)/.exec(infoLine)?.[1] ?? 0);
    if (!Number.isFinite(sent) || !Number.isFinite(recv)) continue;

    const pidMatches = Array.from(userMatch[1].matchAll(/"([^"]+)",pid=(\d+)/g));
    for (const match of pidMatches) {
      const pid = Number(match[2]);
      if (!Number.isFinite(pid)) continue;
      sockets.push({ key: `${pid}|${local}|${peer}`, pid, sent, recv });
    }
  }

  const elapsed = previousNetAt > 0 ? (now - previousNetAt) / 1000 : 0;
  const perPid = new Map<number, { sentPerSec: number; recvPerSec: number; connections: number }>();
  const nextSockets = new Map<string, SocketSample>();

  for (const socket of sockets) {
    const prev = previousSockets.get(socket.key);
    const current = perPid.get(socket.pid) ?? { sentPerSec: 0, recvPerSec: 0, connections: 0 };
    current.connections += 1;

    if (prev && prev.pid === socket.pid && elapsed > 0.05) {
      const deltaSent = socket.sent >= prev.sent ? socket.sent - prev.sent : 0;
      const deltaRecv = socket.recv >= prev.recv ? socket.recv - prev.recv : 0;
      current.sentPerSec += deltaSent / elapsed;
      current.recvPerSec += deltaRecv / elapsed;
    }

    perPid.set(socket.pid, current);
    nextSockets.set(socket.key, { pid: socket.pid, sent: socket.sent, recv: socket.recv });
  }

  previousSockets = nextSockets;
  previousNetAt = now;

  perPid.forEach((stats) => {
    stats.sentPerSec = Math.round(stats.sentPerSec);
    stats.recvPerSec = Math.round(stats.recvPerSec);
  });
  return perPid;
}

export async function getTaskManagerStatus(): Promise<TaskManagerStatus> {
  const now = Date.now();
  const cores = Math.max(1, os.cpus().length);
  const memory = readMemory();
  const cpuPercent = readCpuUsage();
  const networkStats = readNetwork();
  const socketStats = await readSocketSamples(now);

  let pids: number[] = [];
  try {
    pids = fs.readdirSync("/proc").filter((entry) => /^\d+$/.test(entry)).map(Number);
  } catch {
    pids = [];
  }

  const nextProcs = new Map<number, ProcSnapshot>();
  const apps = new Map<string, TaskManagerApp>();
  let totalProcesses = 0;

  for (const pid of pids) {
    const result = readProcSample(pid, cores, now);
    if (!result) continue;
    nextProcs.set(pid, result.snapshot);
    totalProcesses += 1;

    const { name, cpuPercent: procCpu, memoryBytes } = result.sample;
    const net = socketStats.get(pid);
    const app = apps.get(name) ?? {
      name,
      processCount: 0,
      cpuPercent: 0,
      memoryBytes: 0,
      memoryPercent: 0,
      rxBytesPerSec: 0,
      txBytesPerSec: 0,
      connections: 0,
    };

    app.processCount += 1;
    app.cpuPercent += procCpu;
    app.memoryBytes += memoryBytes;
    app.rxBytesPerSec += net?.recvPerSec ?? 0;
    app.txBytesPerSec += net?.sentPerSec ?? 0;
    app.connections += net?.connections ?? 0;
    apps.set(name, app);
  }

  previousProcs = nextProcs;
  previousProcAt = now;

  const appList = Array.from(apps.values()).map((app) => ({
    ...app,
    cpuPercent: Math.round(app.cpuPercent * 100) / 100,
    memoryPercent:
      memory.totalBytes > 0 ? Math.round((app.memoryBytes / memory.totalBytes) * 10000) / 100 : 0,
  }));
  appList.sort((a, b) => b.cpuPercent - a.cpuPercent || b.memoryBytes - a.memoryBytes || a.name.localeCompare(b.name));

  const rxRates = networkStats.map((nic) => nic.rxBytesPerSec).filter((v): v is number => v !== null);
  const txRates = networkStats.map((nic) => nic.txBytesPerSec).filter((v): v is number => v !== null);
  const rxTotals = networkStats.map((nic) => nic.rxTotalBytes).filter((v): v is number => v !== null);
  const txTotals = networkStats.map((nic) => nic.txTotalBytes).filter((v): v is number => v !== null);

  return {
    cpuPercent,
    cores,
    loadAverage: os.loadavg().map((value) => Math.round(value * 100) / 100),
    memory,
    network: {
      rxBytesPerSec: rxRates.length > 0 ? rxRates.reduce((sum, value) => sum + value, 0) : null,
      txBytesPerSec: txRates.length > 0 ? txRates.reduce((sum, value) => sum + value, 0) : null,
      rxTotalBytes: rxTotals.length > 0 ? rxTotals.reduce((sum, value) => sum + value, 0) : null,
      txTotalBytes: txTotals.length > 0 ? txTotals.reduce((sum, value) => sum + value, 0) : null,
    },
    totalProcesses,
    apps: appList,
    updatedAt: new Date(now).toISOString(),
  };
}
