import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  ArrowDown,
  ArrowUp,
  Cpu,
  Gauge,
  MemoryStick,
  Network,
  RefreshCw,
  Layers,
} from "lucide-react";

type SortKey = "name" | "processCount" | "cpuPercent" | "memoryBytes" | "rxBytesPerSec" | "txBytesPerSec" | "connections";

const formatBytes = (bytes?: number | null) => {
  if (bytes === null || bytes === undefined) return "—";
  if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(2)} TB`;
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  if (bytes >= 1e3) return `${(bytes / 1e3).toFixed(1)} KB`;
  return `${Math.max(0, Math.round(bytes))} B`;
};

const formatRate = (bytesPerSec?: number | null) => {
  if (bytesPerSec === null || bytesPerSec === undefined) return "—";
  if (bytesPerSec >= 1e6) return `${(bytesPerSec / 1e6).toFixed(2)} MB/s`;
  if (bytesPerSec >= 1e3) return `${(bytesPerSec / 1e3).toFixed(1)} KB/s`;
  return `${Math.max(0, Math.round(bytesPerSec))} B/s`;
};

const formatPercent = (value?: number | null) => {
  if (value === null || value === undefined) return "—";
  return `${value.toFixed(1)}%`;
};

function SummaryCard({
  label,
  value,
  sub,
  icon: Icon,
  color = "text-primary",
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon: any;
  color?: string;
}) {
  return (
    <div className="bg-card border border-border rounded-xl p-4 flex items-start gap-3">
      <div className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 bg-muted border border-border">
        <Icon className={cn("w-4 h-4", color)} />
      </div>
      <div className="min-w-0">
        <div className={cn("text-2xl font-bold font-mono", color)}>{value}</div>
        <div className="text-xs font-medium text-foreground mt-0.5">{label}</div>
        {sub && <div className="text-[10px] text-muted-foreground mt-0.5 truncate">{sub}</div>}
      </div>
    </div>
  );
}

export default function TaskManagerPage() {
  const [sortKey, setSortKey] = useState<SortKey>("cpuPercent");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const { data, refetch, isLoading } = trpc.taskManager.status.useQuery(undefined, {
    refetchInterval: 2000,
  });

  const apps = useMemo(() => {
    const list = [...(data?.apps ?? [])];
    list.sort((a, b) => {
      const aValue = a[sortKey];
      const bValue = b[sortKey];
      let cmp: number;
      if (typeof aValue === "string" && typeof bValue === "string") {
        cmp = aValue.localeCompare(bValue);
      } else {
        cmp = Number(aValue) - Number(bValue);
      }
      if (cmp === 0) cmp = a.name.localeCompare(b.name);
      return sortDir === "asc" ? cmp : -cmp;
    });
    return list;
  }, [data?.apps, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((dir) => (dir === "desc" ? "asc" : "desc"));
    } else {
      setSortKey(key);
      setSortDir(key === "name" ? "asc" : "desc");
    }
  };

  const SortHeader = ({ label, sortBy, className }: { label: string; sortBy: SortKey; className?: string }) => (
    <button
      type="button"
      onClick={() => toggleSort(sortBy)}
      className={cn(
        "inline-flex items-center gap-1 font-mono uppercase tracking-wider text-[10px] text-muted-foreground hover:text-foreground transition-colors",
        className
      )}
    >
      {label}
      {sortKey === sortBy &&
        (sortDir === "asc" ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
    </button>
  );

  const cpu = data?.cpuPercent ?? null;
  const memory = data?.memory;
  const network = data?.network;
  const totalNetworkBytes =
    network && network.rxTotalBytes !== null && network.txTotalBytes !== null
      ? network.rxTotalBytes + network.txTotalBytes
      : null;

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="text-xl font-semibold text-foreground flex items-center gap-2">
            <Gauge className="w-5 h-5 text-primary" />
            Task Manager
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Live CPU, memory and internet usage by application
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-muted-foreground font-mono">
            updated {data ? new Date(data.updatedAt).toLocaleTimeString("en-US", { hour12: false }) : "—"} · refreshes every 2 s
          </span>
          <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => refetch()}>
            <RefreshCw className="w-3 h-3" />
            Refresh
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center h-40 text-muted-foreground text-sm">
          Reading process list...
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            <SummaryCard
              label="CPU Usage"
              value={cpu === null ? "—" : `${cpu.toFixed(1)}%`}
              sub={
                data
                  ? `${data.cores} cores · load ${data.loadAverage.map((v) => v.toFixed(2)).join(" / ")}`
                  : undefined
              }
              icon={Cpu}
              color="text-primary"
            />
            <SummaryCard
              label="Memory Usage"
              value={memory ? formatPercent(memory.usagePercent) : "—"}
              sub={
                memory
                  ? `${formatBytes(memory.usedBytes)} used of ${formatBytes(memory.totalBytes)}`
                  : undefined
              }
              icon={MemoryStick}
              color="text-[var(--status-starting)]"
            />
            <SummaryCard
              label="Network Traffic"
              value={formatRate(network?.rxBytesPerSec)}
              sub={
                network
                  ? `RX now · TX ${formatRate(network.txBytesPerSec)}${totalNetworkBytes !== null ? ` · total ${formatBytes(totalNetworkBytes)}` : ""}`
                  : undefined
              }
              icon={Network}
              color="text-[var(--status-active)]"
            />
            <SummaryCard
              label="Processes"
              value={data?.totalProcesses ?? 0}
              sub={`${data?.apps.length ?? 0} applications tracked`}
              icon={Layers}
              color="text-foreground"
            />
          </div>

          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="flex items-center gap-3 px-5 py-4 border-b border-border">
              <Layers className="w-4 h-4 text-primary/70" />
              <span className="text-sm font-semibold">Applications</span>
              <span className="text-[10px] text-muted-foreground font-mono ml-auto">
                grouped by process name · click headers to sort
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/30">
                    <th className="text-left px-4 py-2.5">
                      <SortHeader label="Application" sortBy="name" />
                    </th>
                    <th className="text-right px-4 py-2.5">
                      <SortHeader label="Processes" sortBy="processCount" />
                    </th>
                    <th className="text-left px-4 py-2.5 w-44">
                      <SortHeader label="CPU" sortBy="cpuPercent" />
                    </th>
                    <th className="text-left px-4 py-2.5 w-52">
                      <SortHeader label="Memory" sortBy="memoryBytes" />
                    </th>
                    <th className="text-right px-4 py-2.5">
                      <SortHeader label="Internet RX" sortBy="rxBytesPerSec" />
                    </th>
                    <th className="text-right px-4 py-2.5">
                      <SortHeader label="Internet TX" sortBy="txBytesPerSec" />
                    </th>
                    <th className="text-right px-4 py-2.5">
                      <SortHeader label="Connections" sortBy="connections" />
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40">
                  {apps.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                        No processes found.
                      </td>
                    </tr>
                  ) : (
                    apps.map((app) => (
                      <tr key={app.name} className="hover:bg-muted/20 transition-colors">
                        <td className="px-4 py-2.5">
                          <span className="font-medium text-foreground font-mono">{app.name}</span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-muted-foreground tabular-nums">
                          {app.processCount}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            <Progress value={Math.min(100, app.cpuPercent)} className="h-1.5 flex-1 bg-muted" />
                            <span className="w-14 text-right font-mono text-foreground tabular-nums">
                              {app.cpuPercent.toFixed(1)}%
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            <Progress value={Math.min(100, app.memoryPercent)} className="h-1.5 flex-1 bg-muted" />
                            <span className="w-28 text-right font-mono text-foreground tabular-nums">
                              {formatBytes(app.memoryBytes)}
                            </span>
                          </div>
                          <div className="text-[10px] text-muted-foreground font-mono text-right mt-0.5">
                            {app.memoryPercent.toFixed(1)}%
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-[var(--status-active)] tabular-nums">
                          {formatRate(app.rxBytesPerSec)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-primary tabular-nums">
                          {formatRate(app.txBytesPerSec)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-muted-foreground tabular-nums">
                          {app.connections}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="mt-3 text-[10px] text-muted-foreground font-mono">
            CPU is normalized to total host capacity. Per-app internet columns measure external TCP traffic
            (HTTP/HTTPS downloads and streams); host totals include all network interfaces, and localhost traffic is excluded.
          </div>
        </>
      )}
    </div>
  );
}
