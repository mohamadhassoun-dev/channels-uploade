import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { isUnicastDestination, vlcUrlFor } from "@/lib/vlcUrl";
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
  Pause,
  Pencil,
  Plus,
  Power,
  Search,
  Trash2,
  ChevronLeft,
  SkipForward,
  ListVideo,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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

function StatusBadge({ status, paused }: { status: string; paused?: boolean }) {
  const key = paused && status === "idle" ? "paused" : status;
  const config =
    {
      active: { label: "LIVE", className: "status-active border" },
      idle: { label: "IDLE", className: "status-idle border" },
      paused: { label: "PAUSED", className: "border-amber-500/40 bg-amber-500/10 text-amber-600" },
      error: { label: "ERROR", className: "status-error border" },
      starting: { label: "STARTING", className: "status-starting border" },
      stopping: { label: "STOPPING", className: "status-stopping border" },
    }[key] ?? { label: key.toUpperCase(), className: "status-idle border" };

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-semibold tracking-wider font-mono",
        config.className
      )}
    >
      {key === "active" && <span className="w-1.5 h-1.5 rounded-full bg-current pulse-dot" />}
      {key === "error" && <AlertCircle className="w-3 h-3" />}
      {key === "starting" && <Loader2 className="w-3 h-3 animate-spin" />}
      {config.label}
    </span>
  );
}

function ChannelCard({ channel, warnings }: { channel: any; warnings: string[] }) {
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
  const resumeMut = trpc.channels.resume.useMutation({
    onSuccess: (r) => {
      toast.success(r.message);
      utils.channels.list.invalidate();
      utils.channels.liveStates.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const skipMut = trpc.channels.skipEpisode.useMutation({
    onSuccess: (r) => {
      toast.success(r.message);
      utils.channels.list.invalidate();
      utils.channels.liveStates.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const [pickerOpen, setPickerOpen] = useState(false);
  const playEpisodeMut = trpc.channels.playEpisode.useMutation({
    onSuccess: (r) => {
      toast.success(r.message);
      setPickerOpen(false);
      utils.channels.list.invalidate();
      utils.channels.liveStates.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const { data: pickerEps, isLoading: pickerLoading } = trpc.episodes.list.useQuery(
    { channelId: channel.id },
    { enabled: pickerOpen }
  );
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
  const vlcUrl = vlcUrlFor(config);

  const progress =
    channel.totalSeconds > 0
      ? Math.min(100, (channel.elapsedSeconds / channel.totalSeconds) * 100)
      : 0;

  const formatTime = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${sec.toString().padStart(2, "0")}`;
  };

  // Resume positions span the whole playlist (hours), so use h:mm:ss here.
  const formatHMS = (s: number) => {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = Math.floor(s % 60);
    return h > 0
      ? `${h}:${m.toString().padStart(2, "0")}:${sec.toString().padStart(2, "0")}`
      : `${m}:${sec.toString().padStart(2, "0")}`;
  };

  const isActive = channel.status === "active";
  const isIdle = channel.status === "idle";
  const isError = channel.status === "error";
  const isBusy = channel.status === "starting" || channel.status === "stopping";
  // A stopped channel keeps its position, so it can continue from there.
  const canResume = !isActive && !isBusy && channel.elapsedSeconds > 0 && channel.totalSeconds > 0;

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
                      <span title={isUnicastDestination(config) ? `Unicast destination — play this on ${config.outputIp ?? config.secondaryIp} only` : `Multicast group — VLC and the modulator on the same network join ${config.secondaryIp ?? config.outputIp}:${config.secondaryPort ?? config.outputPort}, the same IP and port`}>
                        {vlcUrl ? `VLC: ${vlcUrl}` : "VLC: not set"}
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
            <StatusBadge status={channel.status} paused={canResume} />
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
              ) : canResume ? (
                <>
                  <Clock className="w-3 h-3" />
                  <span className="truncate" title={channel.currentEpisodeName}>
                    Paused at {formatHMS(channel.elapsedSeconds)} — Resume continues here
                  </span>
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
            <div className="flex flex-1 items-center gap-1.5">
              {canResume && (
                <Button
                  size="sm"
                  className="flex-1 h-7 text-xs bg-primary/15 text-primary border border-primary/30 hover:bg-primary/25"
                  variant="outline"
                  title={`Continue from ${formatHMS(channel.elapsedSeconds)}`}
                  onClick={() => resumeMut.mutate({ id: channel.id })}
                  disabled={resumeMut.isPending}
                >
                  {resumeMut.isPending ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <PlayCircle className="w-3 h-3" />
                  )}
                  Resume
                </Button>
              )}
              <Button
                size="sm"
                className={cn(
                  "h-7 text-xs bg-primary/15 text-primary border border-primary/30 hover:bg-primary/25",
                  canResume ? "w-7 p-0 shrink-0" : "flex-1"
                )}
                variant="outline"
                title={canResume ? "Start from episode 1" : undefined}
                onClick={() => startMut.mutate({ id: channel.id })}
                disabled={startMut.isPending}
              >
                {startMut.isPending ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Play className="w-3 h-3" />
                )}
                {!canResume && "Start"}
              </Button>
              <Button
                size="sm"
                className="h-7 w-7 p-0 shrink-0"
                variant="outline"
                title="Play a custom episode"
                onClick={() => setPickerOpen(true)}
                disabled={isBusy}
              >
                <ListVideo className="w-3 h-3" />
              </Button>
            </div>
          ) : isActive ? (
            <>
              <Button
                size="sm"
                className="flex-1 h-7 text-xs"
                variant="outline"
                title="Pause and keep the position — Resume continues here"
                onClick={() => stopMut.mutate({ id: channel.id })}
                disabled={stopMut.isPending}
              >
                {stopMut.isPending ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Pause className="w-3 h-3" />
                )}
                Pause
              </Button>
              <Button
                size="sm"
                className="h-7 w-7 p-0"
                variant="outline"
                title="Skip current episode and play next"
                onClick={() => skipMut.mutate({ id: channel.id })}
                disabled={skipMut.isPending}
              >
                {skipMut.isPending ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <SkipForward className="w-3 h-3" />
                )}
              </Button>
              <Button
                size="sm"
                className="h-7 w-7 p-0"
                variant="outline"
                title="Play a custom episode"
                onClick={() => setPickerOpen(true)}
                disabled={isBusy}
              >
                <ListVideo className="w-3 h-3" />
              </Button>
              <Button
                size="sm"
                className="h-7 w-7 p-0"
                variant="outline"
                title="Restart channel"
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

      {/* Custom episode picker — loaded only when opened */}
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="sm:max-w-lg bg-card border-border">
          <DialogHeader>
            <DialogTitle className="text-base">
              Play episode — Channel {channel.channelNumber}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Choose an episode to play now. The channel starts from the beginning of the selected episode.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-80 overflow-y-auto rounded-lg border border-border divide-y divide-border">
            {pickerLoading ? (
              <div className="flex items-center justify-center py-8 text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" />
              </div>
            ) : !pickerEps || pickerEps.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                No episodes in this channel yet
              </div>
            ) : (
              pickerEps.map((ep: any, i: number) => (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => playEpisodeMut.mutate({ id: channel.id, episodeId: ep.id })}
                  disabled={playEpisodeMut.isPending}
                  className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/50 transition-colors disabled:opacity-60"
                >
                  <span className="w-6 h-6 rounded bg-muted flex items-center justify-center text-[10px] font-mono text-muted-foreground shrink-0">
                    {i + 1}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-1.5 min-w-0">
                      <span className="block text-xs font-medium text-foreground truncate">
                        {ep.filename}
                      </span>
                      {isActive && channel.currentEpisodeIndex === i && (
                        <Badge
                          variant="outline"
                          className="text-[9px] px-1 py-0 h-4 shrink-0 font-normal border-[var(--status-active)]/50 text-[var(--status-active)]"
                        >
                          PLAYING
                        </Badge>
                      )}
                    </span>
                    <span className="block text-[10px] text-muted-foreground font-mono truncate">
                      {ep.filePath}
                    </span>
                  </span>
                  <span className="text-[10px] text-muted-foreground font-mono shrink-0">
                    {formatTime(ep.durationSeconds)}
                  </span>
                  {playEpisodeMut.isPending ? (
                    <Loader2 className="w-3 h-3 animate-spin text-primary shrink-0" />
                  ) : (
                    <Play className="w-3 h-3 text-primary shrink-0" />
                  )}
                </button>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function ChannelsPage() {
  const { data: channelList, isLoading, refetch } = trpc.channels.list.useQuery(undefined, {
    refetchInterval: 3000,
  });
  const utils = trpc.useUtils();
  // One live-states subscription for the whole grid — 1000 cards must not each
  // open their own 3s poll.
  const { data: liveStates } = trpc.channels.liveStates.useQuery(undefined, {
    refetchInterval: 3000,
  });
  const warningsByChannel = new Map((liveStates ?? []).map((s) => [s.channelId, s.warnings ?? []]));

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "paused" | "idle" | "error">(
    "all"
  );
  const [page, setPage] = useState(0);
  const PAGE_SIZE = 24;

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
    if (num !== undefined && (!Number.isInteger(num) || num < 1 || num > 1000)) {
      toast.error("Channel number must be between 1 and 1000");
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
      toast.success("All channels paused — Resume continues from their position");
      utils.channels.list.invalidate();
      utils.channels.liveStates.invalidate();
    },
  });
  const resumeAllMut = trpc.channels.resumeAll.useMutation({
    onSuccess: (r) => {
      toast.success(
        r.resumed > 0
          ? `Resuming ${r.resumed} channel${r.resumed > 1 ? "s" : ""} from the saved position`
          : "Nothing to resume — no stopped channel has a saved position"
      );
      utils.channels.list.invalidate();
      utils.channels.liveStates.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const allChannels = channelList ?? [];
  const totalChannels = allChannels.length;
  const isPaused = (c: any) =>
    c.status === "idle" && c.elapsedSeconds > 0 && c.totalSeconds > 0;
  const activeCount = allChannels.filter((c) => c.status === "active").length;
  const errorCount = allChannels.filter((c) => c.status === "error").length;
  const pausedCount = allChannels.filter(isPaused).length;
  const idleCount = totalChannels - activeCount - errorCount - pausedCount;
  const resumeableCount = allChannels.filter(
    (c) => c.status !== "active" && c.status !== "starting" && c.status !== "stopping" && c.elapsedSeconds > 0 && c.totalSeconds > 0
  ).length;

  // Home-page power icon: one press puts the whole playout server on air.
  // Paused channels continue from their position, idle ones start from the top.
  const serverOnAir = activeCount > 0;
  const allOnAir = totalChannels > 0 && activeCount === totalChannels;
  const serverBusy = startAllMut.isPending || resumeAllMut.isPending;
  const pressPower = async () => {
    if (serverBusy) return;
    if (resumeableCount > 0) await resumeAllMut.mutateAsync().catch(() => undefined);
    await startAllMut.mutateAsync().catch(() => undefined);
    utils.channels.liveStates.invalidate();
  };

  // Search by channel number ("347", "#347", "3" prefix) or by name.
  const q = search.trim().toLowerCase();
  const numeric = q.replace(/^#/, "");
  const filtered = allChannels.filter((c) => {
    const matchesStatus =
      statusFilter === "all" ||
      (statusFilter === "active" && c.status === "active") ||
      (statusFilter === "paused" && isPaused(c)) ||
      (statusFilter === "idle" && c.status === "idle" && !isPaused(c)) ||
      (statusFilter === "error" && c.status === "error");
    if (!matchesStatus) return false;
    if (!q) return true;
    if (/^\d+$/.test(numeric)) {
      const n = String(c.channelNumber);
      return n === numeric || n.startsWith(numeric) || c.name.toLowerCase().includes(q);
    }
    return c.name.toLowerCase().includes(q);
  });
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const visible = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  return (
    <div className="p-6">
      {/* Page header */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <button
            onClick={pressPower}
            disabled={serverBusy || allOnAir || totalChannels === 0}
            title={
              allOnAir
                ? "Server is on air — every channel is streaming"
                : serverBusy
                  ? "Starting the server…"
                  : "Run the server — start every channel"
            }
            aria-label="Run the server"
            className={cn(
              "w-12 h-12 rounded-full border flex items-center justify-center shrink-0 transition-all duration-200",
              serverOnAir
                ? "border-[var(--status-active)]/50 bg-[var(--status-active)]/10 text-[var(--status-active)] glow-active"
                : "border-border bg-card text-muted-foreground hover:text-primary hover:border-primary/40 hover:bg-primary/5",
              (serverBusy || allOnAir || totalChannels === 0) && "opacity-80 cursor-default"
            )}
          >
            {serverBusy ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <Power className="w-5 h-5" />
            )}
          </button>
          <div>
            <h1 className="text-xl font-semibold text-foreground">Channel Dashboard</h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              {activeCount} of {totalChannels} channels streaming
              {errorCount > 0 && (
                <span className="text-[var(--status-error)] ml-2">· {errorCount} error{errorCount > 1 ? "s" : ""}</span>
              )}
            </p>
          </div>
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
            className="h-8 text-xs gap-1.5"
            onClick={() => resumeAllMut.mutate()}
            disabled={resumeAllMut.isPending || resumeableCount === 0}
            title="Continue every stopped channel from where it stopped"
          >
            {resumeAllMut.isPending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <PlayCircle className="w-3.5 h-3.5" />
            )}
            Resume All
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs gap-1.5"
            title="Pause every live channel and keep its position"
            onClick={() => stopAllMut.mutate()}
            disabled={stopAllMut.isPending}
          >
            <StopCircle className="w-3.5 h-3.5" />
            Pause All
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

      {/* Search + status filter */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="relative w-64">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder="Channel number or name — e.g. 347"
            className="h-8 pl-8 text-xs bg-muted border-border"
          />
        </div>
        {(
          [
            ["all", `All ${totalChannels}`],
            ["active", `Live ${activeCount}`],
            ["paused", `Paused ${pausedCount}`],
            ["idle", `Idle ${idleCount}`],
            ["error", `Errors ${errorCount}`],
          ] as const
        ).map(([key, label]) => (
          <Button
            key={key}
            size="sm"
            variant={statusFilter === key ? "default" : "outline"}
            className={cn("h-8 text-xs", statusFilter === key && "bg-primary text-primary-foreground")}
            onClick={() => {
              setStatusFilter(key);
              setPage(0);
            }}
          >
            {label}
          </Button>
        ))}
        <span className="ml-auto text-xs text-muted-foreground font-mono">
          {filtered.length} channel{filtered.length === 1 ? "" : "s"} match
        </span>
      </div>

      {/* Stats row */}
      <div className="grid grid-cols-5 gap-3 mb-6">
        {[
          { label: "Total Channels", value: totalChannels, icon: Tv2, color: "text-primary" },
          { label: "Streaming", value: activeCount, icon: Wifi, color: "text-[var(--status-active)]" },
          { label: "Paused", value: pausedCount, icon: Pause, color: "text-amber-600" },
          { label: "Idle", value: idleCount, icon: WifiOff, color: "text-muted-foreground" },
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
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-52 rounded-xl bg-card border border-border animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filtered.length === 0 && (
              <div className="col-span-full py-12 text-center text-sm text-muted-foreground">
                {totalChannels === 0 ? (
                  <>
                    No channels yet — use <span className="text-foreground font-medium">New Channel</span> to add one.
                  </>
                ) : (
                  <>No channel matches this search or filter.</>
                )}
              </div>
            )}
            {visible.map((channel) => (
              <ChannelCard
                key={channel.id}
                channel={channel}
                warnings={warningsByChannel.get(channel.id) ?? []}
              />
            ))}
          </div>

          {/* Pager — 1000 channels render one page at a time */}
          {filtered.length > PAGE_SIZE && (
            <div className="flex items-center justify-between mt-5">
              <span className="text-xs text-muted-foreground font-mono">
                {safePage * PAGE_SIZE + 1}–{Math.min(filtered.length, (safePage + 1) * PAGE_SIZE)} of{" "}
                {filtered.length}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 w-7 p-0"
                  disabled={safePage === 0}
                  onClick={() => setPage(safePage - 1)}
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </Button>
                <span className="text-xs font-mono text-muted-foreground">
                  Page {safePage + 1} / {pageCount}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 w-7 p-0"
                  disabled={safePage >= pageCount - 1}
                  onClick={() => setPage(safePage + 1)}
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
