/**
 * Modulator discovery.
 *
 * When the modulator is plugged in, the operator should not have to remember
 * its IP: sweep the network of every local interface and list the hosts that
 * answer, so the destination can be picked from a list.
 *
 * Discovery is deliberately simple and dependency-free: a bounded ICMP sweep
 * of each interface's /24 populates the kernel neighbour (ARP) table, which is
 * then read back. Only hosts with a resolved MAC are reported, i.e. devices
 * that really exist on the local segment.
 */

import { execFile } from "child_process";
import { promisify } from "util";
import { localTargets, type LocalTarget } from "./netTargets";

const exec = promisify(execFile);

export interface DiscoveredDevice {
  ip: string;
  mac: string;
  nicName: string;
  subnet: string;
  state: string;
}

export interface ScannedNetwork {
  nicName: string;
  address: string;
  subnet: string;
  hostsProbed: number;
}

export interface DiscoveryResult {
  devices: DiscoveredDevice[];
  interfaces: LocalTarget[];
  scanned: ScannedNetwork[];
  durationMs: number;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = (value << 8) + octet;
  }
  return value >>> 0;
}

function intToIpv4(value: number): string {
  return [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join(".");
}

/** Every other host in the /24 that contains `address`. */
function hostsToScan(address: string): string[] {
  const self = ipv4ToInt(address);
  if (self === null) return [];
  const network = (self & 0xffffff00) >>> 0;
  const hosts: string[] = [];
  for (let host = 1; host <= 254; host++) {
    const ip = (network + host) >>> 0;
    if (ip === self) continue;
    hosts.push(intToIpv4(ip));
  }
  return hosts;
}

interface Neighbour {
  mac: string;
  nicName: string;
  state: string;
}

const ANSWERED = new Set(["REACHABLE", "STALE", "DELAY", "PROBE", "PERMANENT"]);

async function readNeighbours(): Promise<Map<string, Neighbour>> {
  const found = new Map<string, Neighbour>();
  let output = "";
  try {
    // `ip` lives in /sbin on many distributions, which is not always on PATH.
    const result = await exec(process.env.IP_BINARY || "/usr/sbin/ip", ["neigh", "show"], {
      encoding: "utf8",
      timeout: 4000,
    });
    output = result.stdout;
  } catch {
    try {
      const result = await exec("ip", ["neigh", "show"], { encoding: "utf8", timeout: 4000 });
      output = result.stdout;
    } catch {
      return found;
    }
  }

  for (const line of output.split("\n")) {
    const match = /^(\d+\.\d+\.\d+\.\d+)\s+dev\s+(\S+)(?:\s+lladdr\s+([0-9a-f:]{17}))?\s+(\w+)/i.exec(
      line.trim()
    );
    if (!match) continue;
    const [, ip, nicName, mac, state] = match;
    if (!mac) continue;
    found.set(ip, { mac: mac.toLowerCase(), nicName, state: state.toUpperCase() });
  }
  return found;
}

/** Run `task` over `items` with a fixed number of workers. */
async function withConcurrency<T>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<void>
): Promise<void> {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++]!;
      await task(current);
    }
  });
  await Promise.all(workers);
}

async function ping(ip: string): Promise<void> {
  try {
    await exec("ping", ["-n", "-q", "-c", "1", "-W", "1", ip], { timeout: 2500 });
  } catch {
    // No answer is a normal result for an unused address.
  }
}

/**
 * Sweep every local network and return the devices that answered. Neighbours
 * the kernel already knows are included even when the sweep is skipped (non
 * Linux hosts, or a very slow network), because they are still real devices.
 */
export async function discoverModulators(): Promise<DiscoveryResult> {
  const startedAt = Date.now();
  const interfaces = localTargets();
  const neighbours = await readNeighbours();

  const scanned: ScannedNetwork[] = [];
  const canPing = process.platform !== "win32";

  if (canPing) {
    for (const target of interfaces) {
      const hosts = hostsToScan(target.address);
      // Skip hosts the kernel already resolved: no need to probe them again.
      const pending = hosts.filter((ip) => {
        const neighbour = neighbours.get(ip);
        return !(neighbour && ANSWERED.has(neighbour.state));
      });
      await withConcurrency(pending, 96, ping);
      scanned.push({
        nicName: target.name,
        address: target.address,
        subnet: target.subnet,
        hostsProbed: hosts.length,
      });
    }
  } else {
    for (const target of interfaces) {
      scanned.push({
        nicName: target.name,
        address: target.address,
        subnet: target.subnet,
        hostsProbed: 0,
      });
    }
  }

  const resolved = await readNeighbours();
  const subnetOf = (nicName: string) =>
    interfaces.find((entry) => entry.name === nicName)?.subnet ?? "";

  const devices: DiscoveredDevice[] = [];
  for (const [ip, neighbour] of Array.from(resolved.entries())) {
    if (!ANSWERED.has(neighbour.state)) continue;
    if (!subnetOf(neighbour.nicName)) continue; // outside our own networks
    devices.push({
      ip,
      mac: neighbour.mac,
      nicName: neighbour.nicName,
      subnet: subnetOf(neighbour.nicName),
      state: neighbour.state,
    });
  }

  devices.sort((a, b) => {
    const left = ipv4ToInt(a.ip) ?? 0;
    const right = ipv4ToInt(b.ip) ?? 0;
    return left - right;
  });

  return {
    devices,
    interfaces,
    scanned,
    durationMs: Date.now() - startedAt,
  };
}
