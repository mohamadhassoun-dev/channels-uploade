import { trpc } from "@/lib/trpc";
import { Link } from "wouter";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { toast } from "sonner";
import {
  Play,
  Square,
  RefreshCw,
  Tv2,
  Film,
  Clock,
  Zap,
  PlayCircle,
  StopCircle,
  ChevronRight,
  Wifi,
  WifiOff,
  AlertCircle,
  Loader2,
} from "lucide-react";

function StatusBadge({ status }: { status: string }) {
  const config = {
    active: { label: "LIVE", className: "status-active border" },
    idle: { label: "IDLE", className: "status-idle border" },
    error: { label: "ERROR", className: "status-error border" },
    starting: { label: "STARTING", className: "status-starting border" },
    stopping: { label: "STOPPING", className: "status-stopping border" },
  }[status] ?? { label: status.toUpperCase(), className: "status-idle border" };

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-semibold tracking-wider font-mono",
        config.className
      )}
    >
      {status === "active" && <span className="w-1.5 h-1.5 rounded-full bg-current pulse-dot" />}
      {status === "error" && <AlertCircle className="w-3 h-3" />}
      {status === "starting" && <Loader2 className="w-3 h-3 animate-spin" />}
      {config.label}
    </span>
  );
}

function ChannelCard({ channel }: { channel: any }) {
  const utils = trpc.useUtils();
  const startMut = trpc.channels.start.useMutation({
    onSuccess: (r) => {
      toast.success(r.message);
      utils.channels.list.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const stopMut = trpc.channels.stop.useMutation({
    onSuccess: (r) => {
      toast.success(r.message);
      utils.channels.list.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const restartMut = trpc.channels.restart.useMutation({
    onSuccess: (r) => {
      toast.success(r.message);
      utils.channels.list.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const { data: config } = trpc.streamConfig.get.useQuery({ channelId: channel.id });

  const progress =
    channel.totalSeconds > 0
      ? Math.min(100, (channel.elapsedSeconds / channel.totalSeconds) * 100)
      : 0;

  const formatTime = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${sec.toString().padStart(2, "0")}`;
  };

  const isActive = channel.status === "active";
  const isIdle = channel.status === "idle";
  const isError = channel.status === "error";
  const isBusy = channel.status === "starting" || channel.status === "stopping";

  return (
    <div
      className={cn(
        "relative flex flex-col rounded-xl border bg-card transition-all duration-200 hover:border-border/80 group overflow-hidden",
        isActive && "border-[var(--status-active)]/30 glow-active",
        isError && "border-[var(--status-error)]/30",
        !isActive && !isError && "border-border"
      )}
    >
      {/* Top accent line */}
      <div
        className={cn(
          "h-0.5 w-full",
          isActive && "bg-[var(--status-active)]",
          isError && "bg-[var(--status-error)]",
          isIdle && "bg-border",
          isBusy && "bg-[var(--status-starting)] shimmer"
        )}
      />

      <div className="p-4">
        {/* Header */}
        <div className="flex items-start justify-between mb-3">
          <div className="flex items-center gap-2.5">
            <div
              className={cn(
                "w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold font-mono border",
                isActive
                  ? "bg-[var(--status-active)]/10 border-[var(--status-active)]/30 text-[var(--status-active)]"
                  : "bg-muted border-border text-muted-foreground"
              )}
            >
              {channel.channelNumber}
            </div>
            <div>
              <div className="text-sm font-semibold text-foreground leading-none">
                {channel.name}
              </div>
              {config && (
                <div className="text-xs text-muted-foreground font-mono mt-0.5">
                  {config.outputIp}:{config.outputPort}
                </div>
              )}
            </div>
          </div>
          <StatusBadge status={channel.status} />
        </div>

        {/* Current episode */}
        <div className="mb-3 min-h-[40px]">
          {isActive && channel.currentEpisodeName ? (
            <div>
              <div className="flex items-center gap-1.5 mb-1">
                <Film className="w-3 h-3 text-primary/70" />
                <span className="text-xs text-muted-foreground">Now Playing</span>
              </div>
              <div className="text-xs font-medium text-foreground truncate">
                {channel.currentEpisodeName}
              </div>
              {channel.totalSeconds > 0 && (
                <div className="flex items-center gap-2 mt-1.5">
                  <Progress
                    value={progress}
                    className="h-1 flex-1 bg-muted"
                  />
                  <span className="text-[10px] text-muted-foreground font-mono shrink-0">
                    {formatTime(channel.elapsedSeconds)}/{formatTime(channel.totalSeconds)}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {isError ? (
                <>
                  <AlertCircle className="w-3 h-3 text-[var(--status-error)]" />
                  <span className="text-[var(--status-error)]">Stream error</span>
                </>
              ) : (
                <>
                  <WifiOff className="w-3 h-3" />
                  <span>No active stream</span>
                </>
              )}
            </div>
          )}
        </div>

        {/* Stream info */}
        {config && (
          <div className="flex items-center gap-3 mb-3 text-[10px] text-muted-foreground font-mono">
            <span>{config.resolution}</span>
            <span className="text-border">·</span>
            <span>{config.bitrateMbps} Mbps</span>
            <span className="text-border">·</span>
            <span>{config.protocol.toUpperCase()}</span>
          </div>
        )}

        {/* Controls */}
        <div className="flex items-center gap-2">
          {isIdle || isError ? (
            <Button
              size="sm"
              className="flex-1 h-7 text-xs bg-primary/15 text-primary border border-primary/30 hover:bg-primary/25"
              variant="outline"
              onClick={() => startMut.mutate({ id: channel.id })}
              disabled={startMut.isPending}
            >
              {startMut.isPending ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Play className="w-3 h-3" />
              )}
              Start
            </Button>
          ) : isActive ? (
            <>
              <Button
                size="sm"
                className="flex-1 h-7 text-xs"
                variant="outline"
                onClick={() => stopMut.mutate({ id: channel.id })}
                disabled={stopMut.isPending}
              >
                {stopMut.isPending ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Square className="w-3 h-3" />
                )}
                Stop
              </Button>
              <Button
                size="sm"
                className="h-7 w-7 p-0"
                variant="outline"
                onClick={() => restartMut.mutate({ id: channel.id })}
                disabled={restartMut.isPending}
              >
                <RefreshCw className={cn("w-3 h-3", restartMut.isPending && "animate-spin")} />
              </Button>
            </>
          ) : (
            <Button size="sm" className="flex-1 h-7 text-xs" variant="outline" disabled>
              <Loader2 className="w-3 h-3 animate-spin" />
              {channel.status}...
            </Button>
          )}

          <Link href={`/channels/${channel.id}`}>
            <Button
              size="sm"
              className="h-7 w-7 p-0 shrink-0"
              variant="ghost"
            >
              <ChevronRight className="w-3 h-3" />
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function ChannelsPage() {
  const { data: channelList, isLoading, refetch } = trpc.channels.list.useQuery(undefined, {
    refetchInterval: 3000,
  });
  const utils = trpc.useUtils();

  const startAllMut = trpc.channels.startAll.useMutation({
    onSuccess: () => {
      toast.success("All channels starting...");
      utils.channels.list.invalidate();
    },
  });
  const stopAllMut = trpc.channels.stopAll.useMutation({
    onSuccess: () => {
      toast.success("All channels stopped");
      utils.channels.list.invalidate();
    },
  });

  const activeCount = channelList?.filter((c) => c.status === "active").length ?? 0;
  const errorCount = channelList?.filter((c) => c.status === "error").length ?? 0;

  return (
    <div className="p-6">
      {/* Page header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Channel Dashboard</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {activeCount} of {channelList?.length ?? 2} channels streaming
            {errorCount > 0 && (
              <span className="text-[var(--status-error)] ml-2">· {errorCount} error{errorCount > 1 ? "s" : ""}</span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs gap-1.5"
            onClick={() => refetch()}
          >
            <RefreshCw className="w-3 h-3" />
            Refresh
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs gap-1.5 text-[var(--status-error)] border-[var(--status-error)]/30 hover:bg-[var(--status-error)]/10"
            onClick={() => stopAllMut.mutate()}
            disabled={stopAllMut.isPending}
          >
            <StopCircle className="w-3.5 h-3.5" />
            Stop All
          </Button>
          <Button
            size="sm"
            className="h-8 text-xs gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90"
            onClick={() => startAllMut.mutate()}
            disabled={startAllMut.isPending}
          >
            {startAllMut.isPending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <PlayCircle className="w-3.5 h-3.5" />
            )}
            Start All
          </Button>
        </div>
      </div>

      {/* Stats row */}
      <div className="grid grid-cols-4 gap-3 mb-6">
        {[
          { label: "Total Channels", value: channelList?.length ?? 2, icon: Tv2, color: "text-primary" },
          { label: "Streaming", value: activeCount, icon: Wifi, color: "text-[var(--status-active)]" },
          { label: "Idle", value: (channelList?.length ?? 2) - activeCount - errorCount, icon: WifiOff, color: "text-muted-foreground" },
          { label: "Errors", value: errorCount, icon: AlertCircle, color: "text-[var(--status-error)]" },
        ].map((stat) => (
          <div key={stat.label} className="bg-card border border-border rounded-lg px-4 py-3 flex items-center gap-3">
            <stat.icon className={cn("w-4 h-4 shrink-0", stat.color)} />
            <div>
              <div className={cn("text-xl font-bold font-mono", stat.color)}>{stat.value}</div>
              <div className="text-xs text-muted-foreground">{stat.label}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Channel grid */}
      {isLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="h-52 rounded-xl bg-card border border-border animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {(channelList ?? []).map((channel) => (
            <ChannelCard key={channel.id} channel={channel} />
          ))}
        </div>
      )}
    </div>
  );
}
