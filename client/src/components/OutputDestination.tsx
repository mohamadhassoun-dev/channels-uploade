import { useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { CheckCircle2, Loader2, Play, XCircle } from "lucide-react";

export interface OutputTargetView {
  name: string;
  address: string;
  netmask: string;
  subnet: string;
}

function ipv4ToInt(value: string): number | null {
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    result = (result << 8) + octet;
  }
  return result >>> 0;
}

export function ipOnNetwork(ip: string, target: OutputTargetView): boolean {
  const destination = ipv4ToInt(ip);
  const local = ipv4ToInt(target.address);
  const mask = ipv4ToInt(target.netmask);
  if (destination === null || local === null || mask === null) return false;
  return (destination & mask) === (local & mask);
}

/**
 * Pick the network that can reach the modulator, then its input IP.
 * Destinations outside every local subnet are rejected by the server, and the
 * Test Output action proves whether packets actually leave an interface.
 */
export function OutputDestinationRow({
  channel,
  config,
  targets,
  onSaved,
}: {
  channel: { id: number; channelNumber: number; name: string };
  config?: { outputIp: string; outputPort: number };
  targets: OutputTargetView[];
  onSaved: () => void;
}) {
  const [ip, setIp] = useState(config?.outputIp ?? "");
  const [port, setPort] = useState(config?.outputPort ? String(config.outputPort) : "1234");
  const [selectedKey, setSelectedKey] = useState("");
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    setIp(config?.outputIp ?? "");
    setPort(config?.outputPort ? String(config.outputPort) : "1234");
  }, [config?.outputIp, config?.outputPort]);

  const selected = targets.find((t) => `${t.name}-${t.address}` === selectedKey);
  const saveMut = trpc.streamConfig.update.useMutation({
    onSuccess: () => {
      toast.success(`Channel ${channel.channelNumber} destination saved`);
      setResult(null);
      onSaved();
    },
    onError: (e) => toast.error(e.message),
  });
  const testMut = trpc.streamConfig.testOutput.useMutation({
    onSuccess: (r) => setResult(r),
    onError: (e) => toast.error(e.message),
  });

  return (
    <div className="rounded-lg border border-border bg-muted/20 p-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-32 shrink-0">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Channel</div>
          <div className="text-xs font-semibold truncate">
            {channel.channelNumber} · {channel.name}
          </div>
        </div>
        <div className="flex-1 min-w-52">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
            Network that can reach it
          </div>
          <select
            value={selectedKey}
            onChange={(e) => setSelectedKey(e.target.value)}
            className="w-full h-8 rounded-md border border-border bg-background px-2 text-xs font-mono"
          >
            <option value="">Select interface…</option>
            {targets.map((target) => (
              <option key={`${target.name}-${target.address}`} value={`${target.name}-${target.address}`}>
                {target.name} — {target.address} ({target.subnet})
              </option>
            ))}
          </select>
        </div>
        <div className="w-40">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Output IP</div>
          <Input
            value={ip}
            onChange={(e) => setIp(e.target.value)}
            placeholder="169.254.95.118"
            className="h-8 text-xs font-mono"
          />
        </div>
        <div className="w-20">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Port</div>
          <Input
            value={port}
            onChange={(e) => setPort(e.target.value)}
            inputMode="numeric"
            className="h-8 text-xs font-mono"
          />
        </div>
        <Button
          size="sm"
          className="h-8 gap-1.5"
          disabled={saveMut.isPending || !ip.trim()}
          onClick={() =>
            saveMut.mutate({ channelId: channel.id, outputIp: ip.trim(), outputPort: Number(port) })
          }
        >
          {saveMut.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
          Save
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-8 gap-1.5"
          disabled={testMut.isPending}
          onClick={() => testMut.mutate({ channelId: channel.id })}
          title="Send 4 seconds of test video to the saved destination"
        >
          {testMut.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
          Test Output
        </Button>
      </div>

      {selected && ip.trim() && !ipOnNetwork(ip.trim(), selected) && (
        <div className="mt-2 text-[10px] text-[var(--status-error)] flex items-center gap-1.5">
          <XCircle className="w-3 h-3 shrink-0" />
          {ip.trim()} is outside {selected.subnet} — saving is blocked because the stream would leave
          through a different interface.
        </div>
      )}
      {result && (
        <div
          className={`mt-2 text-[10px] font-mono flex items-start gap-1.5 ${
            result.ok ? "text-[var(--status-active)]" : "text-[var(--status-error)]"
          }`}
        >
          {result.ok ? <CheckCircle2 className="w-3 h-3 shrink-0" /> : <XCircle className="w-3 h-3 shrink-0" />}
          <span>{result.message}</span>
        </div>
      )}
      <div className="mt-1.5 text-[10px] text-muted-foreground">
        Test Output sends 4 seconds of MPEG-TS to the saved destination.
      </div>
    </div>
  );
}
