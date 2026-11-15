import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { RefreshCw, Server, Cpu, MemoryStick, Wifi, WifiOff, AlertCircle, CheckCircle2, Network, Zap, Activity } from "lucide-react";

function StatCard({ label, value, sub, icon: Icon, color = "text-primary" }: {
  label: string; value: string | number; sub?: string; icon: any; color?: string;
}) {
  return (
    <div className="bg-card border border-border rounded-xl p-4 flex items-start gap-3">
      <div className={cn("w-9 h-9 rounded-lg flex items-center justify-center shrink-0", "bg-muted border border-border")}>
        <Icon className={cn("w-4 h-4", color)} />
      </div>
      <div>
        <div className={cn("text-2xl font-bold font-mono", color)}>{value}</div>
        <div className="text-xs font-medium text-foreground mt-0.5">{label}</div>
        {sub && <div className="text-[10px] text-muted-foreground mt-0.5">{sub}</div>}
      </div>
    </div>
  );
}

export default function SystemStatusPage() {
  const { data: summary, refetch, isLoading } = trpc.systemStatus.summary.useQuery(undefined, {
    refetchInterval: 5000,
  });
  const { data: channels } = trpc.channels.list.useQuery(undefined, { refetchInterval: 3000 });
  const { data: allConfigs } = trpc.streamConfig.listAll.useQuery();
  const { data: nicCfg } = trpc.nicConfig.getConfig.useQuery();

  const formatUptime = (s: number) => {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = Math.floor(s % 60);
    return `${h}h ${m}m ${sec}s`;
  };

  const activeChannels = channels?.filter((c) => c.status === "active") ?? [];
  const errorChannels = channels?.filter((c) => c.status === "error") ?? [];
  const idleChannels = channels?.filter((c) => c.status === "idle") ?? [];

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-foreground">System Status</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Server health, stream summary, and hardware configuration
          </p>
        </div>
        <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => refetch()}>
          <RefreshCw className="w-3 h-3" />
          Refresh
        </Button>
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          label="Active Streams"
          value={summary?.active ?? 0}
          sub={`of ${summary?.total ?? 2} channels`}
          icon={Wifi}
          color="text-[var(--status-active)]"
        />
        <StatCard
          label="Idle Channels"
          value={summary?.idle ?? 0}
          icon={WifiOff}
          color="text-muted-foreground"
        />
        <StatCard
          label="Stream Errors"
          value={summary?.error ?? 0}
          icon={AlertCircle}
          color={summary?.error ? "text-[var(--status-error)]" : "text-muted-foreground"}
        />
        <StatCard
          label="Server Uptime"
          value={summary?.uptime ? formatUptime(summary.uptime) : "—"}
          icon={Activity}
          color="text-primary"
        />
      </div>

      <div className="grid grid-cols-2 gap-6">
        {/* Server info */}
        <div className="bg-card border border-border rounded-xl overflow-hidden">
          <div className="flex items-center gap-3 px-5 py-4 border-b border-border">
            <Server className="w-4 h-4 text-primary/70" />
            <span className="text-sm font-semibold">Server Information</span>
          </div>
          <div className="p-4 space-y-3">
            {[
              { label: "Platform", value: summary?.platform ?? "—" },
              { label: "Node.js", value: summary?.nodeVersion ?? "—" },
              { label: "Memory (RSS)", value: summary?.memoryMb ? `${summary.memoryMb} MB` : "—" },
              { label: "Uptime", value: summary?.uptime ? formatUptime(summary.uptime) : "—" },
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">{row.label}</span>
                <span className="font-mono text-foreground">{row.value}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Output / NIC info */}
        <div className="bg-card border border-border rounded-xl overflow-hidden">
          <div className="flex items-center gap-3 px-5 py-4 border-b border-border">
            <Network className="w-4 h-4 text-primary/70" />
            <span className="text-sm font-semibold">Stream Output</span>
          </div>
          <div className="p-4 space-y-3">
            {[
              { label: "Output Device", value: "DEXIN NDS3332 (external)" },
              { label: "Connection", value: "Network cable (RJ-45)" },
              { label: "Protocol", value: "RTP/UDP SPTS" },
              { label: "Channels", value: String(summary?.total ?? 2) },
              { label: "Source NIC", value: nicCfg?.selectedNicName ?? "Not selected" },
              { label: "Source IP", value: nicCfg?.sourceIp ?? "Not selected" },
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">{row.label}</span>
                <span className={`font-mono ${
                  (row.label === "Source NIC" || row.label === "Source IP") && !nicCfg?.sourceIp
                    ? "text-[var(--status-error)]"
                    : "text-foreground"
                }`}>{row.value}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* All channels status table */}
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="flex items-center gap-3 px-5 py-4 border-b border-border">
          <Zap className="w-4 h-4 text-primary/70" />
          <span className="text-sm font-semibold">All Channels Status</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/30">
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">CH</th>
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">Name</th>
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">Status</th>
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">Now Playing</th>
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">Progress</th>
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">Output</th>
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">Bitrate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(channels ?? []).map((ch) => {
                const cfg = allConfigs?.find((c) => c.channelId === ch.id);
                const progress =
                  ch.totalSeconds > 0
                    ? Math.min(100, (ch.elapsedSeconds / ch.totalSeconds) * 100)
                    : 0;
                const isActive = ch.status === "active";
                const isError = ch.status === "error";

                return (
                  <tr key={ch.id} className="hover:bg-muted/20">
                    <td className="px-4 py-2.5 font-mono text-primary font-semibold">{ch.channelNumber}</td>
                    <td className="px-4 py-2.5 text-foreground">{ch.name}</td>
                    <td className="px-4 py-2.5">
                      <span className={cn(
                        "inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold font-mono",
                        isActive ? "status-active border" : isError ? "status-error border" : "status-idle border"
                      )}>
                        {isActive && <span className="w-1.5 h-1.5 rounded-full bg-current pulse-dot" />}
                        {ch.status.toUpperCase()}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground max-w-48 truncate">
                      {ch.currentEpisodeName || "—"}
                    </td>
                    <td className="px-4 py-2.5 w-32">
                      {isActive && ch.totalSeconds > 0 ? (
                        <div className="flex items-center gap-2">
                          <Progress value={progress} className="h-1 flex-1 bg-muted" />
                          <span className="text-[10px] text-muted-foreground font-mono shrink-0">
                            {Math.round(progress)}%
                          </span>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-muted-foreground">
                      {cfg ? `${cfg.outputIp}:${cfg.outputPort}` : "—"}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-muted-foreground">
                      {cfg ? `${cfg.bitrateMbps} Mbps` : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
