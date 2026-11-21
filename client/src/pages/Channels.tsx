import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Link } from "wouter";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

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
  // Inline rename
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(channel.name);
  const renameMut = trpc.channels.update.useMutation({
    onSuccess: () => {
      toast.success("Channel renamed");
      utils.channels.list.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const saveName = () => {
    const next = draftName.trim();
    setEditingName(false);
    if (!next || next === channel.name) {
      setDraftName(channel.name);
      return;
    }
    renameMut.mutate({ id: channel.id, name: next });
  };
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
  const deleteMut = trpc.channels.delete.useMutation({
    onSuccess: (r) => {
      toast.success(`Channel ${r.channelNumber} deleted`);
      utils.channels.list.invalidate();
      utils.channels.liveStates.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const { data: config } = trpc.streamConfig.get.useQuery({ channelId: channel.id });
  const [editingVlc, setEditingVlc] = useState(false);
  const [vlcPortDraft, setVlcPortDraft] = useState("");
  const [vlcIpDraft, setVlcIpDraft] = useState("");
  const vlcMut = trpc.streamConfig.update.useMutation({
    onSuccess: () => {
      toast.success("VLC destination saved");
      setEditingVlc(false);
      utils.streamConfig.get.invalidate({ channelId: channel.id });
    },
    onError: (e) => toast.error(e.message),
  });
  const { data: liveStates } = trpc.channels.liveStates.useQuery(undefined, {
    refetchInterval: 3000,
  });
  const warnings = liveStates?.find((s) => s.channelId === channel.id)?.warnings ?? [];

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
            <div className="min-w-0">
              {editingName ? (
                <Input
                  autoFocus
                  value={draftName}
                  maxLength={60}
                  onChange={(e) => setDraftName(e.target.value)}
                  onBlur={saveName}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") saveName();
                    if (e.key === "Escape") {
                      setEditingName(false);
                      setDraftName(channel.name);
                    }
                  }}
                  className="h-6 w-36 px-1.5 text-sm font-semibold bg-muted border-border"
                />
              ) : (
                <div className="flex items-center gap-1 min-w-0">
                  <div className="text-sm font-semibold text-foreground leading-none truncate max-w-40">
                    {channel.name}
                  </div>
                  <button
                    onClick={() => {
                      setDraftName(channel.name);
                      setEditingName(true);
                    }}
                    title="Rename channel"
                    className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-primary transition-all shrink-0">
                    <Pencil className="w-3 h-3" />
                  </button>
                </div>
              )}
              {config && (
                <div className="text-xs text-muted-foreground font-mono mt-0.5">
                  {config.outputIp}:{config.outputPort}
                </div>
              )}
              {config && (
                <div className="text-xs text-muted-foreground font-mono mt-0.5 flex items-center gap-1">
                  {editingVlc ? (
                    <>
                      <span>VLC: udp://@</span>
                      <input
                        autoFocus
                        value={vlcIpDraft}
                        onChange={(e) => setVlcIpDraft(e.target.value)}
                        placeholder="239.0.0.1"
                        className="w-28 bg-transparent border border-border rounded px-1"
                      />
                      <span>:</span>
                      <input
                        type="number"
                        value={vlcPortDraft}
                        onChange={(e) => setVlcPortDraft(e.target.value)}
                        className="w-16 bg-transparent border border-border rounded px-1"
                      />
                      <button
                        onClick={() =>
                          vlcMut.mutate({
                            channelId: channel.id,
                            secondaryIp: vlcIpDraft.trim(),
                            secondaryPort: Number(vlcPortDraft),
                          })
                        }
                        className="text-primary">
                        Save
                      </button>
                    </>
                  ) : (
                    <>
                      <span title="Open this in VLC: Media → Open Network Stream">
                        {config.secondaryIp && config.secondaryPort
                          ? `VLC: udp://@${config.secondaryIp}:${config.secondaryPort}`
                          : config.outputIp && config.outputPort
                            ? `VLC: udp://@${config.outputIp}:${config.outputPort}`
                            : "VLC: not set"}
                      </span>
                      <button
                        onClick={() => {
                          setVlcIpDraft(config.secondaryIp ?? "239.0.0.1");
                          setVlcPortDraft(String(config.secondaryPort ?? ""));
                          setEditingVlc(true);
                        }}
                        title="Set VLC port"
                        className="text-muted-foreground hover:text-primary">
                        <Pencil className="w-3 h-3" />
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <StatusBadge status={channel.status} />
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <button
                  title="Delete channel"
                  className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-[var(--status-error)] transition-all p-0.5 shrink-0">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete “{channel.name}”?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Channel {channel.channelNumber} is removed
                    {channel.status === "active" ? " and its stream is stopped" : ""} together with its
                    playlist, stream config and logs. Video files on disk are not deleted.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-[var(--status-error)] text-white hover:bg-[var(--status-error)]/90"
                    onClick={() => deleteMut.mutate({ id: channel.id })}>
                    {deleteMut.isPending ? "Deleting…" : "Delete channel"}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>

        {/* Live health — pacing and network backpressure */}
        {isActive && warnings.length > 0 && (
          <div className="mb-3 flex items-start gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1.5">
            <AlertCircle className="w-3 h-3 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-[10px] leading-tight text-amber-700 space-y-0.5">
              {warnings.map((w) => (
                <div key={w}>{w}</div>
              ))}
            </div>
          </div>
        )}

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

  // Create channel form
  const [showCreate, setShowCreate] = useState(false);
  const [newChannelName, setNewChannelName] = useState("");
  const [newChannelNumber, setNewChannelNumber] = useState("");
  const createMut = trpc.channels.create.useMutation({
    onSuccess: (r) => {
      toast.success(`Channel ${r.channelNumber} created`);
      setShowCreate(false);
      setNewChannelName("");
      setNewChannelNumber("");
      utils.channels.list.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const submitCreate = () => {
    const name = newChannelName.trim();
    if (!name) {
      toast.error("Enter a channel name");
      return;
    }
    const num = newChannelNumber.trim() ? Number(newChannelNumber.trim()) : undefined;
    if (num !== undefined && (!Number.isInteger(num) || num < 1 || num > 64)) {
      toast.error("Channel number must be between 1 and 64");
      return;
    }
    createMut.mutate({ name, channelNumber: num });
  };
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
            className="h-8 text-xs gap-1.5"
            onClick={() => setShowCreate((v) => !v)}
          >
            <Plus className="w-3.5 h-3.5" />
            New Channel
          </Button>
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

      {/* New channel form */}
      {showCreate && (
        <div className="bg-card border border-border rounded-xl p-4 mb-6">
          <div className="flex items-center gap-2 mb-3">
            <Plus className="w-4 h-4 text-primary/70" />
            <span className="text-sm font-medium">New Channel</span>
          </div>
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Label className="text-xs text-muted-foreground mb-1 block">Name</Label>
              <Input
                autoFocus
                value={newChannelName}
                maxLength={60}
                onChange={(e) => setNewChannelName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") submitCreate(); }}
                placeholder="Sports HD"
                className="text-xs bg-muted border-border"
              />
            </div>
            <div className="w-32">
              <Label className="text-xs text-muted-foreground mb-1 block">Number (optional)</Label>
              <Input
                value={newChannelNumber}
                onChange={(e) => setNewChannelNumber(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") submitCreate(); }}
                placeholder="auto"
                inputMode="numeric"
                className="text-xs font-mono bg-muted border-border"
              />
            </div>
            <Button size="sm" className="h-8 gap-1.5" onClick={submitCreate} disabled={createMut.isPending}>
              {createMut.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              Create
            </Button>
            <Button size="sm" variant="ghost" className="h-8" onClick={() => setShowCreate(false)}>
              Cancel
            </Button>
          </div>
          <p className="text-[10px] text-muted-foreground mt-2">
            A default stream config is created automatically — set its output IP and port on the channel page.
          </p>
        </div>
      )}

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
          {(channelList ?? []).length === 0 && (
            <div className="col-span-full py-12 text-center text-sm text-muted-foreground">
              No channels yet — use <span className="text-foreground font-medium">New Channel</span> to add one.
            </div>
          )}
          {(channelList ?? []).map((channel) => (
            <ChannelCard key={channel.id} channel={channel} />
          ))}
        </div>
      )}
    </div>
  );
}
