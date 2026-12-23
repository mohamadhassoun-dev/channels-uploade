/**
 * The URL to paste into VLC.
 *
 * `udp://@host:port` makes VLC bind to `host`, which only works on a machine
 * that owns that address — on any other PC VLC fails with "Cannot assign
 * requested address". A multicast group is joined instead of bound, so only
 * multicast destinations go in the `@host` part; unicast destinations are
 * played with `udp://@:port`, i.e. listen on every interface.
 */

export interface VlcDestination {
  outputIp?: string | null;
  outputPort?: number | null;
  secondaryIp?: string | null;
  secondaryPort?: number | null;
}

function isMulticast(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  const first = Number(parts[0]);
  return Number.isInteger(first) && first >= 224 && first <= 239;
}

/** Paste-ready VLC URL for a channel, or null when no destination is saved. */
export function vlcUrlFor(config?: VlcDestination | null): string | null {
  if (!config) return null;
  const ip = config.secondaryIp?.trim() || config.outputIp?.trim();
  const port = config.secondaryPort || config.outputPort;
  if (!ip || !port) return null;
  return isMulticast(ip) ? `udp://@${ip}:${port}` : `udp://@:${port}`;
}

/** True when the destination is a unicast address only its owner can bind. */
export function isUnicastDestination(config?: VlcDestination | null): boolean {
  if (!config) return false;
  const ip = config.secondaryIp?.trim() || config.outputIp?.trim();
  if (!ip) return false;
  return !isMulticast(ip);
}
