import { trpc } from "@/lib/trpc";
import { Link } from "wouter";
import { Badge } from "@/components/ui/badge";
import { Radio } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { vlcUrlFor } from "@/lib/vlcUrl";

function formatBytes(bytes: number) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${(bytes / 1e3).toFixed(0)} kB`;
}

function formatRate(bitsPerSecond: number) {
  if (bitsPerSecond >= 1e6) return `${(bitsPerSecond / 1e6).toFixed(2)} Mbps`;
  return `${(bitsPerSecond / 1e3).toFixed(0)} kbps`;
}

export default function OutputsPage() {
  const { data: channels } = trpc.channels.list.useQuery(undefined, { refetchInterval: 3000 });
  const { data: configs } = trpc.streamConfig.listAll.useQuery(undefined, { refetchInterval: 10000 });
  const { data: liveStates } = trpc.channels.liveStates.useQuery(undefined, { refetchInterval: 3000 });

  // Rate = change in FFmpeg's cumulative output bytes between samples
  const lastSample = useRef<Map<number, { bytes: number; at: number }>>(new Map());
  const [rates, setRates] = useState<Map<number, number>>(new Map());

  useEffect(() => {
    if (!liveStates) return;
    const next = new Map<number, number>();
    for (const state of liveStates) {
      if (state.outputBytes === undefined) continue;
      const now = Date.now();
      const prev = lastSample.current.get(state.channelId);
      if (prev && now > prev.at && state.outputBytes >= prev.bytes) {
        next.set(state.channelId, ((state.outputBytes - prev.bytes) * 8) / ((now - prev.at) / 1000));
      }
      lastSample.current.set(state.channelId, { bytes: state.outputBytes, at: now });
    }
    setRates(next);
  }, [liveStates]);

  const rows = (channels ?? []).map((ch) => {
    const cfg = configs?.find((c) => c.channelId === ch.id);
    const live = liveStates?.find((s) => s.channelId === ch.id);
    const rate = rates.get(ch.id);
    // Sending = FFmpeg is writing bytes to the output right now
    const sending = ch.status === "active" && live?.status === "active" && rate !== undefined && rate > 0;
    return { ch, cfg, live, rate, sending, vlc: vlcUrlFor(cfg) };
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Outputs</h1>
        <p className="text-sm text-muted-foreground">
          Destination IP:port for every channel. "Sending" means FFmpeg is writing packets to that
          destination right now; the rate and total come from its output counter.
        </p>
      </div>

      <div className="rounded-lg border border-border overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 font-medium">Channel</th>
              <th className="px-4 py-2.5 font-medium">Destination</th>
              <th className="px-4 py-2.5 font-medium">VLC</th>
              <th className="px-4 py-2.5 font-medium">Protocol</th>
              <th className="px-4 py-2.5 font-medium">Leaving via</th>
              <th className="px-4 py-2.5 font-medium">Sent</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">
                  No channels yet.
                </td>
              </tr>
            )}
            {rows.map(({ ch, cfg, live, rate, sending, vlc }) => (
              <tr key={ch.id} className="border-t border-border">
                <td className="px-4 py-2.5">
                  <Link href={`/channels/${ch.id}`} className="hover:underline">
                    {ch.channelNumber}. {ch.name}
                  </Link>
                </td>
                <td className="px-4 py-2.5 font-mono text-muted-foreground">
                  {cfg?.outputIp && cfg?.outputPort ? `${cfg.outputIp}:${cfg.outputPort}` : "—"}
                </td>
                <td className="px-4 py-2.5 font-mono text-muted-foreground">
                  {vlc ?? "—"}
                </td>
                <td className="px-4 py-2.5 font-mono uppercase text-muted-foreground">
                  {cfg?.protocol ?? "—"}
                </td>
                <td className="px-4 py-2.5 font-mono text-muted-foreground">
                  {live?.sourceIp ? `${live.nicName ?? "?"} (${live.sourceIp})` : "—"}
                </td>
                <td className="px-4 py-2.5 font-mono">
                  {live?.outputBytes !== undefined ? (
                    <>
                      {formatBytes(live.outputBytes)}
                      {rate !== undefined && rate > 0 && (
                        <span className="text-muted-foreground"> · {formatRate(rate)}</span>
                      )}
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="px-4 py-2.5">
                  {sending ? (
                    <Badge className="gap-1.5 status-active border">
                      <Radio className="w-3 h-3" /> Sending
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-muted-foreground">
                      {ch.status === "error" ? "Error" : "Not sending"}
                    </Badge>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
