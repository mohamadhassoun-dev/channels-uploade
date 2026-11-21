/**
 * Local IPv4 network targets.
 *
 * A RTP/UDP destination is only deliverable when one of this host's interfaces
 * sits on the same subnet as the destination; otherwise the kernel routes the
 * packets out some other interface and the modulator never receives them.
 */

import { networkInterfaces } from "os";
import { execFileSync } from "child_process";
import { realpathSync } from "fs";

export interface LocalTarget {
  name: string;
  address: string;
  netmask: string;
  /** Interface network in CIDR form, e.g. "192.168.0.0/24". */
  subnet: string;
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

/** True for an IPv4 multicast group (224.0.0.0/4), usable for VLC tests. */
export function isMulticastIpv4(ip: string): boolean {
  const value = ipv4ToInt(ip.trim());
  if (value === null) return false;
  return value >= 0xe0000000 && value <= 0xefffffff;
}

export function inSameSubnet(ip: string, address: string, netmask: string): boolean {
  const destination = ipv4ToInt(ip);
  const local = ipv4ToInt(address);
  const mask = ipv4ToInt(netmask);
  if (destination === null || local === null || mask === null) return false;
  return (destination & mask) === (local & mask);
}

export function subnetLabel(address: string, netmask: string): string {
  const local = ipv4ToInt(address);
  const mask = ipv4ToInt(netmask);
  if (local === null || mask === null) return `${address}/${netmask}`;
  const network = (local & mask) >>> 0;
  const bits = mask.toString(2).replace(/0+$/, "").length;
  const dotted = [24, 16, 8, 0].map((shift) => (network >>> shift) & 255).join(".");
  return `${dotted}/${bits}`;
}

const usbCache = new Map<string, boolean>();

/**
 * True for a USB network adapter (a plugged-in dongle), false for a PCI card.
 * Output must leave through the built-in card, so the stream never depends on
 * a USB adapter that can be unplugged or re-enumerated mid-playout.
 */
export function isUsbInterface(name: string): boolean {
  const cached = usbCache.get(name);
  if (cached !== undefined) return cached;
  let usb = name.startsWith("enx");
  try {
    if (process.platform === "linux") {
      usb = /\/usb\d/.test(realpathSync(`/sys/class/net/${name}/device`));
    }
  } catch {
    // Non-Linux host or vanished interface: keep the name-based guess
  }
  usbCache.set(name, usb);
  return usb;
}

/** Every non-loopback, non-USB IPv4 interface on this host. */
export function localTargets(): LocalTarget[] {
  const targets: LocalTarget[] = [];
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    if (!addresses) continue;
    if (isUsbInterface(name)) continue;
    for (const address of addresses) {
      if (address.family !== "IPv4" || address.internal) continue;
      targets.push({
        name,
        address: address.address,
        netmask: address.netmask,
        subnet: subnetLabel(address.address, address.netmask),
      });
    }
  }
  return targets;
}

/** The interface that can deliver packets to `ip`, if any. */
export function findLocalTarget(ip: string): LocalTarget | undefined {
  return targetForOutputs([ip]);
}

/**
 * The best interface for a set of output destinations: the first destination
 * that a local interface can reach wins, so the app can auto-select the NIC
 * that actually carries the stream instead of trusting a stale saved value.
 */
export function targetForOutputs(
  outputIps: string[],
  targets: LocalTarget[] = localTargets()
): LocalTarget | undefined {
  for (const ip of outputIps) {
    if (!ip?.trim()) continue;
    const match = targets.find((target) => inSameSubnet(ip.trim(), target.address, target.netmask));
    if (match) return match;
  }
  return undefined;
}

/**
 * Resolve the interface a stream should be sent from. A saved selection that
 * sits on the destination's network wins (so output can be pinned to one card
 * while another card keeps the management/Wi-Fi traffic); otherwise the first
 * interface on that network is picked automatically.
 */
export function resolveOutputTarget(
  outputIp: string,
  savedIp: string,
  targets: LocalTarget[] = localTargets()
): { target?: LocalTarget; pinned: boolean } {
  const saved = savedIp ? targets.find((entry) => entry.address === savedIp) : undefined;
  if (saved && inSameSubnet(outputIp, saved.address, saved.netmask)) {
    return { target: saved, pinned: true };
  }
  return { target: targetForOutputs([outputIp], targets), pinned: false };
}

/**
 * Interface the kernel actually sends from when the source address is
 * `source`. Two cards on one subnet make the route pick one of them no matter
 * which source the stream asks for, so this is the only truthful way to know
 * whether a selected NIC carries the traffic. Undefined when the lookup is not
 * possible (no `ip` command, Windows, unreachable destination).
 */
export function routeDeviceFor(destination: string, source: string): string | undefined {
  try {
    const output = execFileSync("ip", ["route", "get", destination, "from", source], {
      encoding: "utf8",
      timeout: 1500,
    });
    return /\bdev\s+(\S+)/.exec(output)?.[1];
  } catch {
    return undefined;
  }
}

export function unreachableMessage(ip: string): string {
  const targets = localTargets();
  const available = targets.length
    ? targets.map((target) => `${target.name} ${target.address} (${target.subnet})`).join(", ")
    : "none";
  return (
    `Output IP ${ip} is not reachable from this server: no network interface is on that subnet, ` +
    `so packets would leave through the wrong interface. Interfaces on this server: ${available}`
  );
}
