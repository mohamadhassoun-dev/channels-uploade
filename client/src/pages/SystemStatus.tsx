import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { Sparkline } from "@/components/Sparkline";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  RefreshCw, Server, Cpu, MemoryStick, HardDrive, Wifi, WifiOff, AlertCircle,
  Network, Zap, Thermometer, Activity,
} from "lucide-react";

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

/** Headline number plus the bar that makes it readable at a glance. */
function ResourceCard({ label, percent, detail, sub, icon: Icon }: {
  label: string; percent: number | null; detail: string; sub?: string; icon: any;
}) {
  return (
    <div className="bg-card border border-border rounded-xl p-4">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2 text-xs font-medium text-foreground">
          <Icon className="w-3.5 h-3.5 text-primary/70" />
          {label}
        </div>
        <span className="text-lg font-bold font-mono text-primary">
          {percent === null ? "—" : `${percent}%`}
        </span>
      </div>
      <Progress value={percent ?? 0} className="h-1.5 bg-muted" />
      <div className="text-[10px] text-muted-foreground font-mono mt-2">{detail}</div>
      {sub && <div className="text-[10px] text-muted-foreground mt-0.5 truncate">{sub}</div>}
    </div>
  );
}

/** A metric card whose sparkline rolls over the last couple of minutes. */
function ChartCard({ label, values, max, valueText, footer, icon: Icon, color }: {
  label: string;
  values: number[];
  max?: number;
  valueText: string;
  footer: string;
  icon: any;
  color: string;
}) {
  return (
    <div className="bg-card border border-border rounded-xl p-4">
      <div className="flex items-center justify-between mb-1">
        <div className="flex items-center gap-2 text-xs font-medium text-foreground">
          <Icon className="w-3.5 h-3.5 text-primary/70" />
          {label}
        </div>
        <span className={cn("text-sm font-bold font-mono", color)}>{valueText}</span>
      </div>
      <div className={color}>
        <Sparkline values={values} max={max} />
      </div>
      <div className="text-[10px] text-muted-foreground font-mono mt-1">{footer}</div>
    </div>
  );
}

const formatBytes = (bytes?: number | null) => {
  if (bytes === null || bytes === undefined) return "—";
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  return `${Math.round(bytes / 1e6)} MB`;
};

const formatRate = (bytesPerSec?: number | null) => {
  if (bytesPerSec === null || bytesPerSec === undefined) return "—";
  if (bytesPerSec >= 1e6) return `${((bytesPerSec * 8) / 1e6).toFixed(2)} Mbps`;
  return `${Math.max(0, Math.round(bytesPerSec / 1024))} KB/s`;
};

export default function SystemStatusPage() {
  const { data: summary, refetch, isLoading } = trpc.systemStatus.summary.useQuery(undefined, {
    refetchInterval: 5000,
  });
  const { data: device } = trpc.systemStatus.device.useQuery(undefined, {
    refetchInterval: 3000,
  });
  // History is sampled server-side every 3 s and returned with the stats, so the
  // charts survive a reload and keep filling while no page is open.
  const history = device?.history ?? [];
  const cpuNow = device?.cpu.usagePercent ?? null;
  const txNowMbps = history.length > 0 ? history[history.length - 1].txMbps : null;
  const rxNowMbps = history.length > 0 ? history[history.length - 1].rxMbps : null;
  const txPeak = history.reduce((peak, sample) => Math.max(peak, sample.txMbps), 0);
  const collecting = history.length < 2;

  const { data: channels } = trpc.channels.list.useQuery(undefined, { refetchInterval: 3000 });
  const { data: allConfigs } = trpc.streamConfig.listAll.useQuery();
  const { data: nicCfg } = trpc.nicConfig.getConfig.useQuery();
  // The address each running stream is bound to, straight from the engine
  const { data: liveStates } = trpc.channels.liveStates.useQuery(undefined, {
    refetchInterval: 5000,
  });
  const liveSource = liveStates?.find((state) => state.status === "active" && state.sourceIp);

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
          <h1 className="text-xl font-semibold text-foreground">System</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Device resources, network traffic, stream summary and hardware configuration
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

      {/* Device resources — what the playout actually consumes on this machine */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-3">
        <ResourceCard
          label="Memory"
          percent={device?.memory.usagePercent ?? null}
          detail={
            device
              ? `${formatBytes(device.memory.usedBytes)} used of ${formatBytes(device.memory.totalBytes)}`
              : "—"
          }
          sub={device ? `${formatBytes(device.memory.freeBytes)} available` : undefined}
          icon={MemoryStick}
        />
        <ResourceCard
          label="Disk"
          percent={device?.disk.usagePercent ?? null}
          detail={
            device
              ? `${formatBytes(device.disk.usedBytes)} used of ${formatBytes(device.disk.totalBytes)}`
              : "—"
          }
          sub={device ? `${formatBytes(device.disk.freeBytes)} free · ${device.disk.path}` : undefined}
          icon={HardDrive}
        />

        {/* Host temperature — the modulator's own sensor needs its management login */}
        <div className="bg-card border border-border rounded-xl p-4">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2 text-xs font-medium text-foreground">
              <Thermometer className="w-3.5 h-3.5 text-primary/70" />
              Temperature
            </div>
            <span className="text-lg font-bold font-mono text-primary">
              {device?.temperatures?.length ? `${device.temperatures[0].celsius}°C` : "—"}
            </span>
          </div>
          <div className="space-y-0.5">
            {(device?.temperatures ?? []).map((sensor) => (
              <div key={sensor.source} className="flex items-center justify-between text-[10px] text-muted-foreground font-mono">
                <span className="truncate">{sensor.source}</span>
                <span className="text-foreground shrink-0 ml-2">{sensor.celsius}°C</span>
              </div>
            ))}
            {!device?.temperatures?.length && (
              <div className="text-[10px] text-muted-foreground">No sensors exposed by this host</div>
            )}
          </div>
        </div>
      </div>

      {/* Rolling history — CPU and total NIC throughput over the last 2 minutes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <ChartCard
          label="CPU usage"
          values={history.map((sample) => sample.cpu ?? 0)}
          max={100}
          valueText={cpuNow === null ? "—" : `${cpuNow}%`}
          footer={
            (collecting ? "collecting samples…" : "last 2 min · scale 0–100%") +
            (device ? ` · ${device.cpu.cores} cores · load ${device.loadAverage.map((l) => l.toFixed(2)).join(" / ")}` : "")
          }
          icon={Cpu}
          color="text-primary"
        />
        <ChartCard
          label="Network throughput"
          values={history.map((sample) => sample.txMbps)}
          max={Math.max(txPeak, 1)}
          valueText={txNowMbps === null ? "—" : `${txNowMbps.toFixed(2)} Mbps TX`}
          footer={
            collecting
              ? "collecting samples…"
              : `last 2 min · peak ${txPeak.toFixed(2)} Mbps · RX now ${(rxNowMbps ?? 0).toFixed(2)} Mbps`
          }
          icon={Network}
          color="text-[var(--status-active)]"
        />
      </div>

      {/* Network interfaces — the stream leaves through one of these */}
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="flex items-center gap-3 px-5 py-4 border-b border-border">
          <Network className="w-4 h-4 text-primary/70" />
          <span className="text-sm font-semibold">Network Interfaces</span>
          <span className="text-[10px] text-muted-foreground font-mono ml-auto">
            live throughput
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/30">
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">Interface</th>
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">Address</th>
                <th className="text-left px-4 py-2.5 text-muted-foreground font-medium">Link</th>
                <th className="text-right px-4 py-2.5 text-muted-foreground font-medium">RX</th>
                <th className="text-right px-4 py-2.5 text-muted-foreground font-medium">TX</th>
                <th className="text-right px-4 py-2.5 text-muted-foreground font-medium">Total RX / TX</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(device?.network ?? []).length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-4 text-muted-foreground">
                    Reading interface counters…
                  </td>
                </tr>
              )}
              {(device?.network ?? []).map((nic) => (
                <tr key={nic.name} className="hover:bg-muted/20">
                  <td className="px-4 py-2.5 font-mono text-foreground">
                    {nic.name}
                    {nic.state === "up" && (
                      <span className="ml-1.5 inline-block w-1.5 h-1.5 rounded-full bg-[var(--status-active)] align-middle" />
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-muted-foreground">
                    {nic.addresses.length > 0 ? nic.addresses.join(", ") : "—"}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-muted-foreground">
                    {nic.state ?? "—"}
                    {nic.speedMbps ? ` · ${nic.speedMbps} Mbps` : ""}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-right text-foreground">
                    {formatRate(nic.rxBytesPerSec)}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-right text-foreground">
                    {formatRate(nic.txBytesPerSec)}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-right text-muted-foreground">
                    {formatBytes(nic.rxTotalBytes)} / {formatBytes(nic.txTotalBytes)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
              { label: "Hostname", value: device?.hostname ?? "—" },
              { label: "Kernel", value: device ? `${device.platform} ${device.release} · ${device.arch}` : "—" },
              { label: "CPU", value: device?.cpu.model ?? "—" },
              { label: "Logical CPUs", value: device ? `${device.cpu.cores}` : "—" },
              {
                label: "Load average",
                value: device ? device.loadAverage.map((value) => value.toFixed(2)).join(" / ") : "—",
              },
              {
                label: "Memory",
                value: device
                  ? `${formatBytes(device.memory.usedBytes)} / ${formatBytes(device.memory.totalBytes)} (${device.memory.usagePercent}%)`
                  : "—",
              },
              {
                label: "Disk",
                value: device
                  ? `${formatBytes(device.disk.usedBytes)} / ${formatBytes(device.disk.totalBytes)} (${device.disk.usagePercent ?? 0}%) · ${device.disk.path}`
                  : "—",
              },
              { label: "Database", value: device ? `${formatBytes(device.databaseBytes)} · playout.db` : "—" },
              { label: "Node.js", value: device?.nodeVersion ?? summary?.nodeVersion ?? "—" },
              { label: "Process Memory (RSS)", value: summary?.memoryMb ? `${summary.memoryMb} MB` : "—" },
              { label: "Host Uptime", value: device ? formatUptime(device.uptimeSeconds) : "—" },
              { label: "App Uptime", value: device ? formatUptime(device.processUptimeSeconds) : "—" },
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between text-sm gap-3">
                <span className="text-muted-foreground shrink-0">{row.label}</span>
                <span className="font-mono text-foreground truncate text-right" title={row.value}>
                  {row.value}
                </span>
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
              {
                label: "Protocol",
                value:
                  Array.from(new Set((allConfigs ?? []).map((cfg) => cfg.protocol.toUpperCase()))).join(" / ") ||
                  "—",
              },
              { label: "Channels", value: String(summary?.total ?? 0) },
              { label: "Source NIC", value: liveSource?.nicName ?? nicCfg?.selectedNicName ?? "Not selected" },
              { label: "Source IP", value: liveSource?.sourceIp ?? nicCfg?.sourceIp ?? "Not selected" },
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">{row.label}</span>
                <span className={`font-mono ${
                  (row.label === "Source NIC" || row.label === "Source IP") && !(liveSource?.sourceIp ?? nicCfg?.sourceIp)
                    ? "text-[var(--status-error)]"
                    : "text-foreground"
                }`}>{row.value}</span>
              </div>
            ))}
            {liveStates?.filter((state) => state.status === "active").map((state) => (
              <div key={state.channelId} className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Channel {state.channelId} bound to</span>
                <span className="font-mono text-foreground">
                  {state.sourceIp ? `${state.sourceIp} · ${state.nicName}` : "auto"}
                </span>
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
          <span className="text-[10px] text-muted-foreground font-mono ml-auto">
            {activeChannels.length} live · {idleChannels.length} idle · {errorChannels.length} error
          </span>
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
