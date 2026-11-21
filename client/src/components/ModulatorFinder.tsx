import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { CheckCircle2, Loader2, Radar, Trash2, Wifi } from "lucide-react";

/**
 * Finds the modulator after it is plugged in: sweeps the local networks, lists
 * the devices that answered, then assigns the chosen IP to every channel with
 * consecutive ports (channel 1 → 1234, channel 2 → 1235, …).
 */
export function ModulatorFinder({ onChanged }: { onChanged: () => void }) {
  const { data: channels } = trpc.channels.list.useQuery();
  const { data: configs } = trpc.streamConfig.listAll.useQuery();
  const [devices, setDevices] = useState<
    Array<{ ip: string; mac: string; nicName: string; subnet: string; state: string }>
  >([]);
  const [scanned, setScanned] = useState<
    Array<{ nicName: string; address: string; subnet: string; hostsProbed: number }>
  >([]);
  const [pickedIp, setPickedIp] = useState("");
  const [basePort, setBasePort] = useState("1234");
  const [elapsed, setElapsed] = useState<number | null>(null);
  const [assigning, setAssigning] = useState(false);

  const scanMut = trpc.network.discover.useMutation({
    onSuccess: (result) => {
      setDevices(result.devices);
      setScanned(result.scanned);
      setElapsed(result.durationMs);
      if (result.devices.length > 0 && !result.devices.some((d) => d.ip === pickedIp)) {
        setPickedIp(result.devices[0]!.ip);
      }
      if (result.devices.length === 0) {
        toast.message("No devices answered", {
          description:
            "Check that the modulator is plugged in and its port shows a link, then scan again.",
        });
      }
    },
    onError: (error) => toast.error(error.message),
  });

  const updateMut = trpc.streamConfig.update.useMutation();
  const clearMut = trpc.streamConfig.clearAll.useMutation({
    onSuccess: (result) => {
      toast.success(`Cleared the output of ${result.cleared} channel(s)`);
      setPickedIp("");
      setDevices([]);
      onChanged();
    },
    onError: (error) => toast.error(error.message),
  });

  const channelList = channels ?? [];
  const portFor = (index: number) => Number(basePort || 1234) + index;

  const assign = async () => {
    if (!pickedIp.trim()) {
      toast.error("Scan and pick a device first");
      return;
    }
    if (channelList.length === 0) {
      toast.error("No channels to assign");
      return;
    }
    setAssigning(true);
    const failures: string[] = [];
    let saved = 0;
    for (let index = 0; index < channelList.length; index++) {
      const channel = channelList[index]!;
      try {
        await updateMut.mutateAsync({
          channelId: channel.id,
          outputIp: pickedIp.trim(),
          outputPort: portFor(index),
        });
        saved++;
      } catch (error) {
        failures.push(`${channel.name}: ${(error as Error).message}`);
      }
    }
    setAssigning(false);
    onChanged();
    if (saved > 0) {
      toast.success(
        `Channel ${channelList[0]!.channelNumber} → ${pickedIp}:${portFor(0)}` +
          (saved > 1 ? `, ${saved} channels total` : "")
      );
    }
    for (const failure of failures) toast.error(failure);
  };

  const configured = (configs ?? []).filter((config) => config.outputIp?.trim());

  return (
    <div className="bg-card border border-border rounded-xl overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center">
            <Radar className="w-4 h-4 text-primary" />
          </div>
          <div>
            <div className="text-sm font-semibold">Find Modulator</div>
            <div className="text-xs text-muted-foreground">
              Plug the modulator in, scan, then pick its IP and port
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={() => scanMut.mutate()}
            disabled={scanMut.isPending}
          >
            {scanMut.isPending ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Radar className="w-3 h-3" />
            )}
            {scanMut.isPending ? "Scanning…" : "Scan network"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 text-xs"
            onClick={() => {
              if (!window.confirm("Stop every channel and clear all output destinations?")) return;
              clearMut.mutate();
            }}
            disabled={clearMut.isPending}
            title="Stop every stream and remove the saved output IP:port of every channel"
          >
            {clearMut.isPending ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Trash2 className="w-3 h-3" />
            )}
            Clear all outputs
          </Button>
        </div>
      </div>

      <div className="p-5 space-y-3">
        {scanned.length > 0 && (
          <div className="text-[10px] font-mono text-muted-foreground">
            Scanned{" "}
            {scanned
              .map((entry) => `${entry.subnet} via ${entry.nicName} (${entry.hostsProbed} hosts)`)
              .join(", ")}
            {elapsed !== null ? ` in ${(elapsed / 1000).toFixed(1)}s` : ""}
          </div>
        )}

        {devices.length > 0 ? (
          <div className="space-y-1.5">
            {devices.map((device) => {
              const active = pickedIp === device.ip;
              return (
                <button
                  key={`${device.nicName}-${device.ip}`}
                  onClick={() => setPickedIp(device.ip)}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg border text-left text-xs font-mono transition-colors ${
                    active
                      ? "border-primary/50 bg-primary/10 ring-1 ring-primary/30"
                      : "border-border bg-muted/30 hover:bg-muted/60"
                  }`}
                >
                  <Wifi className={`w-3.5 h-3.5 shrink-0 ${active ? "text-primary" : "text-muted-foreground"}`} />
                  <span className="w-32 font-semibold text-foreground">{device.ip}</span>
                  <span className="text-muted-foreground">{device.mac}</span>
                  <span className="ml-auto text-muted-foreground/70">
                    {device.nicName} · {device.subnet}
                  </span>
                  {active && <CheckCircle2 className="w-3.5 h-3.5 text-primary shrink-0" />}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="text-xs text-muted-foreground">
            No scan yet. Plug the modulator into a network port, then press{" "}
            <span className="text-foreground">Scan network</span>.
          </div>
        )}

        <div className="flex flex-wrap items-end gap-2 pt-1">
          <div className="w-40">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
              Output IP
            </div>
            <Input
              value={pickedIp}
              onChange={(event) => setPickedIp(event.target.value)}
              placeholder="169.254.95.118"
              className="h-8 text-xs font-mono"
            />
          </div>
          <div className="w-24">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
              First port
            </div>
            <Input
              value={basePort}
              onChange={(event) => setBasePort(event.target.value)}
              inputMode="numeric"
              className="h-8 text-xs font-mono"
            />
          </div>
          <Button
            size="sm"
            className="h-8 gap-1.5"
            onClick={assign}
            disabled={assigning || !pickedIp.trim() || channelList.length === 0}
          >
            {assigning ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
            Assign to all channels
          </Button>
          <div className="text-[10px] font-mono text-muted-foreground">
            {channelList.length > 0
              ? channelList
                  .map((channel) => `CH${channel.channelNumber} → ${pickedIp || "?"}:${portFor(channelList.indexOf(channel))}`)
                  .join(" · ")
              : "no channels"}
          </div>
        </div>

        <div className="text-[10px] text-muted-foreground">
          Discovery sweeps every local network; only devices that answer are listed.{" "}
          {configured.length > 0
            ? `${configured.length} channel(s) currently have a destination saved.`
            : "No channel has a destination saved."}
        </div>
      </div>
    </div>
  );
}
