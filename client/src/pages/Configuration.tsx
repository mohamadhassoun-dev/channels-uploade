import { useState, useEffect } from "react";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  Wifi, Loader2, Network, RefreshCw, CheckCircle2, Server, Wand2,
} from "lucide-react";
import { OutputDestinationRow } from "@/components/OutputDestination";
import { ModulatorFinder } from "@/components/ModulatorFinder";
export default function ConfigurationPage() {
  const { data: qam, refetch: refetchQam } = trpc.nicConfig.getConfig.useQuery();
  const { data: channels } = trpc.channels.list.useQuery();
  const { data: allConfigs, refetch: refetchConfigs } = trpc.streamConfig.listAll.useQuery();

  // NIC detection
  const {
    data: nics,
    refetch: refetchNics,
    isFetching: nicsLoading,
  } = trpc.network.listInterfaces.useQuery(undefined, {
    refetchOnWindowFocus: false,
  });
  const [selectedNic, setSelectedNic] = useState<{ name: string; address: string } | null>(null);

  // Sync selected NIC from saved config
  useEffect(() => {
    if (qam?.selectedNicName && qam?.sourceIp && !selectedNic) {
      setSelectedNic({ name: qam.selectedNicName, address: qam.sourceIp });
    }
  }, [qam]);

  const selectNicMut = trpc.network.selectInterface.useMutation({
    onSuccess: (r) => {
      toast.success(`Network interface selected: ${r.nicName} (${r.sourceIp})`);
      refetchQam();
    },
    onError: (e) => toast.error(e.message),
  });

  const isSelected = (nic: { name: string; address: string }) =>
    selectedNic?.name === nic.name && selectedNic?.address === nic.address;

  // Source address each channel is actually streaming from right now
  const { data: liveStates } = trpc.channels.liveStates.useQuery(undefined, {
    refetchInterval: 5000,
  });
  const liveFor = (channelId: number) =>
    liveStates?.find((state) => state.channelId === channelId && state.sourceIp);

  // Pick the card on the output's subnet instead of asking the operator
  const autoSelectMut = trpc.network.autoSelect.useMutation({
    onSuccess: (result) => {
      setSelectedNic({ name: result.nicName, address: result.sourceIp });
      toast.success(
        `Auto-selected ${result.nicName} (${result.sourceIp}) — reaches ${result.matchedOutputs.join(", ") || "the modulator"}`
      );
      refetchQam();
      refetchNics();
    },
    onError: (error) => toast.error(error.message),
  });

  const getConfig = (channelId: number) =>
    allConfigs?.find((c) => c.channelId === channelId);

  return (
    <div className="p-6 max-w-5xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Configuration</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Select the network interface to bind RTP/UDP output streams, and review channel stream parameters
        </p>
      </div>

      {/* ─── Network Interface Selector ─────────────────────────────────────────── */}
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center">
              <Network className="w-4 h-4 text-primary" />
            </div>
            <div>
              <div className="text-sm font-semibold">Network Interface (NIC)</div>
              <div className="text-xs text-muted-foreground">
                Select the network card to bind RTP/UDP output streams to the DEXIN modulator
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={() => autoSelectMut.mutate()}
              disabled={autoSelectMut.isPending}
            >
              {autoSelectMut.isPending
                ? <Loader2 className="w-3 h-3 animate-spin" />
                : <Wand2 className="w-3 h-3" />}
              Auto-select
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 text-xs"
              onClick={() => refetchNics()}
              disabled={nicsLoading}
            >
              {nicsLoading
                ? <Loader2 className="w-3 h-3 animate-spin" />
                : <RefreshCw className="w-3 h-3" />}
              Refresh
            </Button>
          </div>
        </div>

        {/* Selected NIC banner */}
        {(qam?.selectedNicName || selectedNic) && (
          <div className="mx-5 mt-4 px-4 py-2.5 rounded-lg bg-primary/10 border border-primary/25 flex items-center gap-3">
            <CheckCircle2 className="w-4 h-4 text-primary shrink-0" />
            <div className="flex-1 min-w-0">
              <span className="text-xs font-semibold text-primary">Active Interface: </span>
              <span className="text-xs font-mono text-foreground">
                {selectedNic?.name ?? qam?.selectedNicName}
              </span>
              <span className="text-xs text-muted-foreground ml-2 font-mono">
                {selectedNic?.address ?? qam?.sourceIp}
              </span>
            </div>
            <span className="text-[10px] font-mono text-primary/70 bg-primary/10 px-2 py-0.5 rounded border border-primary/20">
              SELECTED
            </span>
          </div>
        )}

        <div className="p-5">
          {nicsLoading && !nics ? (
            <div className="flex items-center justify-center py-8 gap-2 text-muted-foreground text-sm">
              <Loader2 className="w-4 h-4 animate-spin" />
              Scanning network interfaces…
            </div>
          ) : !nics || nics.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-sm">
              No network interfaces detected. Click Refresh to scan.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2">
              {nics.map((nic) => {
                const active = isSelected(nic);
                return (
                  <button
                    key={`${nic.name}-${nic.address || "noip"}`}
                    disabled={!nic.address || nic.usb}
                    title={
                      nic.usb
                        ? "USB network adapter — outputs use the built-in PCI card only"
                        : nic.address
                          ? undefined
                          : "This port has no IPv4 address yet"
                    }
                    onClick={() => {
                      if (!nic.address || nic.usb) return;
                      setSelectedNic({ name: nic.name, address: nic.address });
                      selectNicMut.mutate({ nicName: nic.name, sourceIp: nic.address });
                    }}
                    className={cn(
                      "w-full flex items-center gap-4 px-4 py-3 rounded-lg border text-left transition-all duration-150",
                      (!nic.address || nic.usb) && "opacity-60 cursor-not-allowed",
                      active
                        ? "border-primary/50 bg-primary/10 ring-1 ring-primary/30"
                        : "border-border bg-muted/30 hover:bg-muted/60 hover:border-border/80"
                    )}
                  >
                    {/* Selection indicator */}
                    <div className={cn(
                      "w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors",
                      active ? "border-primary bg-primary" : "border-muted-foreground/40"
                    )}>
                      {active && <div className="w-1.5 h-1.5 rounded-full bg-primary-foreground" />}
                    </div>

                    {/* NIC icon */}
                    <div className={cn(
                      "w-8 h-8 rounded-lg border flex items-center justify-center shrink-0",
                      nic.internal
                        ? "bg-muted border-border"
                        : active
                          ? "bg-primary/15 border-primary/30"
                          : "bg-muted/50 border-border"
                    )}>
                      {nic.internal
                        ? <Server className="w-3.5 h-3.5 text-muted-foreground" />
                        : <Network className={cn("w-3.5 h-3.5", active ? "text-primary" : "text-muted-foreground")} />
                      }
                    </div>

                    {/* NIC details */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className={cn(
                          "text-sm font-semibold",
                          active ? "text-primary" : "text-foreground"
                        )}>
                          {nic.name}
                        </span>
                        {!nic.address && (
                          <span className="text-[10px] font-mono text-amber-500 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/30">
                            NO IPv4
                          </span>
                        )}
                        {nic.internal && (
                          <span className="text-[10px] font-mono text-muted-foreground bg-muted px-1.5 py-0.5 rounded border border-border">
                            LOOPBACK
                          </span>
                        )}
                        {nic.usb && (
                          <span className="text-[10px] font-mono text-muted-foreground bg-muted px-1.5 py-0.5 rounded border border-border">
                            USB · NOT USED
                          </span>
                        )}
                        {active && (
                          <span className="text-[10px] font-mono text-primary bg-primary/10 px-1.5 py-0.5 rounded border border-primary/25">
                            SELECTED
                          </span>
                        )}
                        {nic.recommended && !active && (
                          <span className="text-[10px] font-mono text-[var(--status-active)] bg-[var(--status-active)]/10 px-1.5 py-0.5 rounded border border-current/30">
                            RECOMMENDED
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 mt-0.5">
                        <span className={cn(
                          "text-xs font-mono",
                          active ? "text-primary/80" : "text-muted-foreground"
                        )}>
                          {nic.address || "no IPv4 address — needs a static IP"}
                        </span>
                        {nic.netmask && (
                          <>
                            <span className="text-[10px] text-muted-foreground/60">·</span>
                            <span className="text-[10px] font-mono text-muted-foreground/70">
                              {nic.netmask}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* MAC address */}
                    <div className="text-right shrink-0">
                      <div className="text-[10px] font-mono text-muted-foreground/60 uppercase tracking-wider">
                        MAC
                      </div>
                      <div className="text-xs font-mono text-muted-foreground">
                        {nic.mac}
                      </div>
                    </div>

                    {/* Transport badge */}
                    <div className={cn(
                      "text-[10px] font-mono px-2 py-1 rounded border shrink-0",
                      active
                        ? "text-primary bg-primary/10 border-primary/25"
                        : "text-muted-foreground bg-muted border-border"
                    )}>
                      {nic.usb ? "USB" : "PCI"}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* FFmpeg binding hint */}
          {selectedNic && (
            <div className="mt-4 px-4 py-3 rounded-lg bg-muted/50 border border-border text-xs font-mono text-muted-foreground">
              <span className="text-foreground font-semibold">FFmpeg binding: </span>
              <span className="text-primary">-localaddr {selectedNic.address}</span>
              <span className="text-muted-foreground/60 ml-2">
                — {channels?.length ?? 2} streams will be sent from this interface to the DEXIN unit
              </span>
            </div>
          )}
        </div>
      </div>

      {/* ─── Find Modulator ─────────────────────────────────────────────────────── */}
      <ModulatorFinder
        onChanged={() => {
          refetchConfigs();
          refetchNics();
          refetchQam();
        }}
      />

      {/* ─── Output Destination ──────────────────────────────────────────────────── */}
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="flex items-center gap-3 px-5 py-4 border-b border-border">
          <div className="w-8 h-8 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center">
            <Wifi className="w-4 h-4 text-primary" />
          </div>
          <div>
            <div className="text-sm font-semibold">Output Destination</div>
            <div className="text-xs text-muted-foreground">
              Pick the network that can reach the modulator, then its input IP — destinations outside
              every local subnet are rejected
            </div>
          </div>
        </div>
        <div className="p-5 space-y-3">
          {(channels ?? []).length === 0 && (
            <div className="text-center py-4 text-xs text-muted-foreground">No channels to configure</div>
          )}
          {(channels ?? []).map((ch) => (
            <OutputDestinationRow
              key={ch.id}
              channel={ch}
              config={getConfig(ch.id)}
              targets={(nics ?? []).filter((nic) => !nic.internal && !nic.usb)}
              onSaved={() => refetchConfigs()}
            />
          ))}
        </div>
      </div>

      {/* ─── Stream Output Summary ───────────────────────────────────────────────── */}
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="flex items-center gap-3 px-5 py-4 border-b border-border">
          <div className="w-8 h-8 rounded-lg bg-muted border border-border flex items-center justify-center">
            <Wifi className="w-4 h-4 text-muted-foreground" />
          </div>
          <div>
            <div className="text-sm font-semibold">Stream Output Summary</div>
            <div className="text-xs text-muted-foreground">
              All {channels?.length ?? 2} channels RTP/UDP output — streams feed directly into the DEXIN NDS3332
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/30">
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">CH</th>
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">Name</th>
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">Output IP</th>
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">Port</th>
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">Bitrate</th>
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">Resolution</th>
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">Protocol</th>
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">Streaming from</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(channels ?? []).map((ch) => {
                const cfg = getConfig(ch.id);
                return (
                  <tr key={ch.id} className="hover:bg-muted/20">
                    <td className="px-4 py-2.5 font-mono text-primary font-semibold">{ch.channelNumber}</td>
                    <td className="px-4 py-2.5 text-foreground">{ch.name}</td>
                    <td className="px-4 py-2.5 font-mono text-muted-foreground">{cfg?.outputIp ?? "—"}</td>
                    <td className="px-4 py-2.5 font-mono text-muted-foreground">{cfg?.outputPort ?? "—"}</td>
                    <td className="px-4 py-2.5 font-mono text-muted-foreground">{cfg ? `${cfg.bitrateMbps} Mbps` : "—"}</td>
                    <td className="px-4 py-2.5 font-mono text-muted-foreground">{cfg?.resolution ?? "—"}</td>
                    <td className="px-4 py-2.5 font-mono text-[var(--status-active)] uppercase">{cfg?.protocol ?? "—"}</td>
                    <td className="px-4 py-2.5 font-mono text-muted-foreground">
                      {liveFor(ch.id) ? (
                        <>
                          {liveFor(ch.id)!.sourceIp}
                          <span className="text-muted-foreground/60"> · {liveFor(ch.id)!.nicName}</span>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Source NIC row at bottom */}
        {(selectedNic || qam?.sourceIp) && (
          <div className="px-4 py-3 border-t border-border bg-muted/20 flex items-center gap-3 text-xs font-mono text-muted-foreground">
            <Network className="w-3.5 h-3.5 text-primary/60 shrink-0" />
            <span>
              Source NIC:{" "}
              <span className="text-primary">
                {selectedNic?.name ?? qam?.selectedNicName}
              </span>
              <span className="ml-2 text-muted-foreground/70">
                ({selectedNic?.address ?? qam?.sourceIp})
              </span>
            </span>
            <span className="ml-auto text-muted-foreground/50">→ DEXIN NDS3332 (external)</span>
          </div>
        )}
      </div>

    </div>
  );
}
