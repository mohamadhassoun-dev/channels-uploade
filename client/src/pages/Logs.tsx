import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { ScrollText, RefreshCw, Trash2, Filter, AlertCircle, Info, AlertTriangle, Bug } from "lucide-react";

const LEVEL_CONFIG = {
  info: { icon: Info, color: "text-[var(--status-active)]", bg: "bg-[var(--status-active)]/10" },
  warn: { icon: AlertTriangle, color: "text-[var(--status-starting)]", bg: "bg-[var(--status-starting)]/10" },
  error: { icon: AlertCircle, color: "text-[var(--status-error)]", bg: "bg-[var(--status-error)]/10" },
  debug: { icon: Bug, color: "text-muted-foreground", bg: "bg-muted/30" },
};

export default function LogsPage() {
  const [selectedChannel, setSelectedChannel] = useState<number | undefined>(undefined);
  const [levelFilter, setLevelFilter] = useState<string>("all");

  const { data: channels } = trpc.channels.list.useQuery();
  const { data: logs, refetch, isLoading } = trpc.logs.list.useQuery(
    { channelId: selectedChannel, limit: 200 },
    { refetchInterval: 5000 }
  );
  const clearMut = trpc.logs.clear.useMutation({
    onSuccess: () => { toast.success("Logs cleared"); refetch(); },
  });

  const filteredLogs = logs?.filter((l) =>
    levelFilter === "all" ? true : l.level === levelFilter
  ) ?? [];

  const formatTime = (date: Date | string) => {
    const d = new Date(date);
    return d.toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  };

  return (
    <div className="p-6 flex flex-col h-full">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Stream Logs</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            FFmpeg output, errors, and reconnection events
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => refetch()}>
            <RefreshCw className="w-3 h-3" />
            Refresh
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 text-xs text-[var(--status-error)] border-[var(--status-error)]/30 hover:bg-[var(--status-error)]/10"
            onClick={() => clearMut.mutate({ channelId: selectedChannel })}
            disabled={clearMut.isPending}
          >
            <Trash2 className="w-3 h-3" />
            Clear
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-3 mb-4">
        {/* Channel filter */}
        <div className="flex items-center gap-2">
          <Filter className="w-3.5 h-3.5 text-muted-foreground" />
          <select
            value={selectedChannel ?? "all"}
            onChange={(e) => setSelectedChannel(e.target.value === "all" ? undefined : parseInt(e.target.value))}
            className="h-8 px-3 rounded-md border border-border bg-muted text-xs font-mono text-foreground"
          >
            <option value="all">All Channels</option>
            {(channels ?? []).map((ch) => (
              <option key={ch.id} value={ch.id}>
                CH{ch.channelNumber}: {ch.name}
              </option>
            ))}
          </select>
        </div>

        {/* Level filter */}
        <div className="flex items-center gap-1">
          {["all", "info", "warn", "error", "debug"].map((level) => (
            <button
              key={level}
              onClick={() => setLevelFilter(level)}
              className={cn(
                "px-2.5 py-1 rounded text-[10px] font-semibold font-mono uppercase tracking-wider transition-all",
                levelFilter === level
                  ? "bg-primary/15 text-primary border border-primary/30"
                  : "text-muted-foreground hover:text-foreground border border-transparent hover:border-border"
              )}
            >
              {level}
            </button>
          ))}
        </div>

        <span className="text-xs text-muted-foreground ml-auto">
          {filteredLogs.length} entries
        </span>
      </div>

      {/* Log viewer */}
      <div className="flex-1 bg-background border border-border rounded-xl overflow-hidden font-mono">
        <div className="h-full overflow-y-auto">
          {isLoading ? (
            <div className="flex items-center justify-center h-32 text-muted-foreground text-sm">
              Loading logs...
            </div>
          ) : filteredLogs.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-32 gap-2">
              <ScrollText className="w-8 h-8 text-muted-foreground/30" />
              <span className="text-sm text-muted-foreground">No log entries</span>
            </div>
          ) : (
            <div className="divide-y divide-border/30">
              {filteredLogs.map((log) => {
                const cfg = LEVEL_CONFIG[log.level] ?? LEVEL_CONFIG.info;
                const Icon = cfg.icon;
                const ch = channels?.find((c) => c.id === log.channelId);
                return (
                  <div
                    key={log.id}
                    className={cn(
                      "flex items-start gap-3 px-4 py-2 text-xs hover:bg-muted/20 transition-colors",
                    )}
                  >
                    <span className="text-muted-foreground/60 shrink-0 tabular-nums w-20">
                      {formatTime(log.createdAt)}
                    </span>
                    <span className={cn(
                      "shrink-0 w-5 h-5 rounded flex items-center justify-center",
                      cfg.bg
                    )}>
                      <Icon className={cn("w-3 h-3", cfg.color)} />
                    </span>
                    {ch && (
                      <span className="shrink-0 text-[10px] font-semibold text-primary/70 w-12">
                        CH{ch.channelNumber}
                      </span>
                    )}
                    <span className={cn("flex-1 leading-relaxed", cfg.color)}>
                      {log.message}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
