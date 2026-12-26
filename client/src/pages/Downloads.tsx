import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  Film,
  HardDrive,
  Loader2,
  RefreshCw,
} from "lucide-react";

type FilterKey = "all" | "downloading" | "done" | "remaining" | "error";

const formatBytes = (bytes?: number | null) => {
  if (bytes === null || bytes === undefined) return "—";
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.max(0, Math.round(bytes / 1024))} KB`;
};

const formatDuration = (seconds?: number | null) => {
  if (!seconds) return "—";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
};

const formatClock = (iso?: string | null) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
};

function StatusPill({ status }: { status: string }) {
  if (status === "downloading") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-semibold tracking-wider font-mono status-active border">
        <Loader2 className="w-3 h-3 animate-spin" />
        DOWNLOADING
      </span>
    );
  }
  if (status === "done") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-semibold tracking-wider font-mono status-active border">
        <CheckCircle2 className="w-3 h-3" />
        DONE
      </span>
    );
  }
  if (status === "error") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-semibold tracking-wider font-mono status-error border">
        <AlertCircle className="w-3 h-3" />
        ERROR
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-semibold tracking-wider font-mono status-idle border">
      <Clock className="w-3 h-3" />
      REMAINING
    </span>
  );
}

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

export default function DownloadsPage({ queue = "ar" }: { queue?: "ar" | "en" }) {
  const [filter, setFilter] = useState<FilterKey>("all");
  const { data, refetch, isLoading } = trpc.downloads.status.useQuery({ queue }, {
    refetchInterval: 3000,
  });

  const items = data?.items ?? [];
  const counts = useMemo(
    () => ({
      all: items.length,
      downloading: data?.downloading ?? 0,
      done: data?.done ?? 0,
      remaining: data?.remaining ?? 0,
      error: data?.failed ?? 0,
    }),
    [items.length, data?.downloading, data?.done, data?.remaining, data?.failed]
  );

  const filtered = useMemo(
    () => (filter === "all" ? items : items.filter((item) => item.status === filter)),
    [items, filter]
  );

  const total = data?.total ?? 0;
  const done = data?.done ?? 0;
  const overallPercent = total > 0 ? Math.round((done / total) * 100) : 0;
  const active = data?.active ?? null;

  const filters: { key: FilterKey; label: string }[] = [
    { key: "all", label: "All" },
    { key: "downloading", label: "Downloading" },
    { key: "done", label: "Done" },
    { key: "remaining", label: "Remaining" },
    { key: "error", label: "Errors" },
  ];

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="text-xl font-semibold text-foreground">
            Downloads {queue.toUpperCase()}
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {queue === "ar"
              ? "Channel 4 Arabic movie queue — downloading to NAS and adding to playlist"
              : "Channel 5 English movie queue — downloading to NAS and adding to playlist"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 px-2.5 h-8 rounded-md border text-xs font-mono",
              data?.workerRunning
                ? "status-active border"
                : "status-idle border"
            )}
          >
            <span
              className={cn(
                "w-1.5 h-1.5 rounded-full",
                data?.workerRunning ? "bg-current pulse-dot" : "bg-current"
              )}
            />
            {data?.workerRunning ? "Worker running" : "Worker idle"}
          </span>
          <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => refetch()}>
            <RefreshCw className="w-3 h-3" />
            Refresh
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center h-40 text-muted-foreground text-sm">
          Loading download queue...
        </div>
      ) : total === 0 ? (
        <div className="flex flex-col items-center justify-center h-48 gap-2 bg-card border border-border rounded-xl">
          <Download className="w-8 h-8 text-muted-foreground/30" />
          <span className="text-sm text-muted-foreground">No download queue found</span>
        </div>
      ) : (
        <>
          {/* Summary cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            <SummaryCard
              label="Downloading"
              value={data?.downloading ?? 0}
              sub={active ? `${active.percent.toFixed(1)}% · ${active.speedKBps ?? 0} KB/s` : "Nothing active"}
              icon={Loader2}
              color="text-primary"
            />
            <SummaryCard
              label="Done"
              value={done}
              sub={`${formatBytes(data?.bytesDone ?? 0)} on NAS`}
              icon={CheckCircle2}
              color="text-[var(--status-active)]"
            />
            <SummaryCard
              label="Remaining"
              value={data?.remaining ?? 0}
              sub={data?.failed ? `${data.failed} failed` : "Waiting in queue"}
              icon={Clock}
              color="text-[var(--status-starting)]"
            />
            <SummaryCard
              label="Total Queue"
              value={total}
              sub={`${overallPercent}% of movies finished`}
              icon={Film}
              color="text-foreground"
            />
          </div>

          {/* Overall + active download */}
          <div className="bg-card border border-border rounded-xl p-4 mb-4">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                <HardDrive className="w-3.5 h-3.5 text-primary/70" />
                Overall progress
              </div>
              <span className="text-xs font-mono text-muted-foreground">
                {done}/{total} movies · {overallPercent}%
              </span>
            </div>
            <Progress value={overallPercent} className="h-2 bg-muted" />

            {active ? (
              <div className="mt-4 pt-4 border-t border-border/60">
                <div className="flex items-start justify-between gap-4 mb-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-primary mb-1">
                      Currently downloading · {active.index}/{total}
                    </div>
                    <div className="text-sm font-medium text-foreground truncate" dir="auto" title={active.name}>
                      {active.name}
                    </div>
                    <div className="text-[11px] text-muted-foreground font-mono truncate mt-0.5">
                      {active.filename}
                    </div>
                  </div>
                  <StatusPill status="downloading" />
                </div>
                <Progress value={active.percent} className="h-3 bg-muted" />
                <div className="flex items-center justify-between mt-1.5 text-[11px] font-mono text-muted-foreground">
                  <span>
                    {formatBytes(active.downloadedBytes)} / {formatBytes(active.sizeBytes)} ({active.percent.toFixed(1)}%)
                  </span>
                  <span>{active.speedKBps ?? 0} KB/s</span>
                </div>
              </div>
            ) : (
              <div className="mt-3 text-xs text-muted-foreground">
                {done >= total
                  ? "All movies in the queue are downloaded."
                  : data?.workerRunning
                    ? "Preparing the next movie..."
                    : "No active download — the worker is not running."}
              </div>
            )}
          </div>

          {/* Filters */}
          <div className="flex items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-1 flex-wrap">
              {filters.map((f) => (
                <button
                  key={f.key}
                  onClick={() => setFilter(f.key)}
                  className={cn(
                    "px-2.5 py-1 rounded text-[10px] font-semibold font-mono uppercase tracking-wider transition-all flex items-center gap-1.5",
                    filter === f.key
                      ? "bg-primary/15 text-primary border border-primary/30"
                      : "text-muted-foreground hover:text-foreground border border-transparent hover:border-border"
                  )}
                >
                  {f.label}
                  <span className="opacity-70">{counts[f.key]}</span>
                </button>
              ))}
            </div>
            <span className="text-[10px] text-muted-foreground font-mono">
              last activity {formatClock(data?.lastLogAt)} · refreshed {formatClock(data?.updatedAt)}
            </span>
          </div>

          {/* Queue list */}
          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/30 text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                    <th className="text-left px-4 py-2.5 w-12">#</th>
                    <th className="text-left px-4 py-2.5">Movie</th>
                    <th className="text-left px-4 py-2.5 w-36">Status</th>
                    <th className="text-left px-4 py-2.5 w-56">Progress / Size</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40">
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-10 text-center text-muted-foreground">
                        No movies in this filter.
                      </td>
                    </tr>
                  ) : (
                    filtered.map((item) => (
                      <tr
                        key={item.streamId}
                        className={cn(
                          "hover:bg-muted/20 transition-colors",
                          item.status === "downloading" && "bg-primary/5"
                        )}
                      >
                        <td className="px-4 py-2.5 font-mono text-muted-foreground tabular-nums align-top">
                          {item.index}
                        </td>
                        <td className="px-4 py-2.5 align-top">
                          <div className="font-medium text-foreground" dir="auto">
                            {item.name}
                          </div>
                          <div className="text-[10px] text-muted-foreground font-mono mt-0.5 flex items-center gap-2 flex-wrap">
                            <span>ID {item.streamId}</span>
                            <span>{item.ext.toUpperCase()}</span>
                            {item.rating && <span>★ {item.rating}</span>}
                            {item.durationSeconds ? <span>{formatDuration(item.durationSeconds)}</span> : null}
                          </div>
                          {item.error && (
                            <div className="text-[10px] text-[var(--status-error)] mt-1">{item.error}</div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 align-top">
                          <StatusPill status={item.status} />
                        </td>
                        <td className="px-4 py-2.5 align-top">
                          {item.status === "downloading" ? (
                            <div>
                              <Progress value={item.percent} className="h-1.5 bg-muted mb-1" />
                              <div className="text-[10px] font-mono text-muted-foreground">
                                {formatBytes(item.downloadedBytes)} / {formatBytes(item.sizeBytes)} ·{" "}
                                {item.percent.toFixed(1)}%
                                {item.speedKBps ? ` · ${item.speedKBps} KB/s` : ""}
                              </div>
                            </div>
                          ) : (
                            <span className="font-mono text-muted-foreground">
                              {formatBytes(item.sizeBytes)}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
