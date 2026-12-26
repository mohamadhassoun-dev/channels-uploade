import { useState, useEffect, useRef } from "react";
import { useParams, Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { OutputDestinationRow } from "@/components/OutputDestination";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import {
  ArrowLeft, Play, PlayCircle, Pause, RefreshCw, Film, FolderOpen,
  Plus, Trash2, GripVertical, Settings, Wifi, Clock,
  Loader2, AlertCircle, Code, ChevronUp, ChevronDown, Upload,
} from "lucide-react";

export default function ChannelDetailPage() {
  const params = useParams<{ id: string }>();
  const channelId = parseInt(params.id ?? "0");
  const utils = trpc.useUtils();

  const { data: channel, isLoading } = trpc.channels.get.useQuery(
    { id: channelId },
    { refetchInterval: 2000 }
  );
  const { data: eps, refetch: refetchEps } = trpc.episodes.list.useQuery({ channelId });
  const { data: liveStates } = trpc.channels.liveStates.useQuery(undefined, {
    refetchInterval: 2000,
  });
  const warnings = liveStates?.find((s) => s.channelId === channelId)?.warnings ?? [];
  const { data: config } = trpc.streamConfig.get.useQuery({ channelId });
  const { data: ffmpegCmd } = trpc.streamConfig.getFfmpegCommand.useQuery({ channelId });
  const { data: nics } = trpc.network.listInterfaces.useQuery(undefined, {
    refetchOnWindowFocus: false,
  });

  // Episode form
  const [newFilename, setNewFilename] = useState("");
  const [newFilePath, setNewFilePath] = useState("");
  const [newDuration, setNewDuration] = useState(300);
  const [folderPath, setFolderPath] = useState(channel?.folderPath ?? "");
  const [streamUrl, setStreamUrl] = useState(channel?.streamUrl ?? "");
  const [scanPath, setScanPath] = useState("");
  const [scanning, setScanning] = useState(false);
  // Video upload state (any container FFmpeg can decode)
  const [uploading, setUploading] = useState<{ name: string; pct: number; preparing: boolean } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Stream config form
  const [outputIp, setOutputIp] = useState(config?.outputIp ?? "169.254.95.118");
  const [outputPort, setOutputPort] = useState(config?.outputPort ?? 1234);
  const [bitrate, setBitrate] = useState(config?.bitrateMbps ?? 5);
  const [resolution, setResolution] = useState<"1080p" | "720p" | "SD">(config?.resolution ?? "1080p");
  const [protocol, setProtocol] = useState<"rtp" | "udp">(config?.protocol ?? "udp");

  // Load the live source URL when the channel data first arrives
  useEffect(() => {
    if (channel) setStreamUrl(channel.streamUrl ?? "");
  }, [channel?.id]);

  // Sync form state when config data loads from server
  useEffect(() => {
    if (config) {
      setOutputIp(config.outputIp ?? "169.254.95.118");
      setOutputPort(config.outputPort ?? 1234);
      setBitrate(config.bitrateMbps ?? 5);
      setResolution(config.resolution ?? "1080p");
      setProtocol(config.protocol ?? "udp");
    }
  }, [config]);

  const startMut = trpc.channels.start.useMutation({
    onSuccess: (r) => { toast.success(r.message); utils.channels.get.invalidate({ id: channelId }); },
    onError: (e) => toast.error(e.message),
  });
  const stopMut = trpc.channels.stop.useMutation({
    onSuccess: (r) => { toast.success(r.message); utils.channels.get.invalidate({ id: channelId }); },
    onError: (e) => toast.error(e.message),
  });
  const restartMut = trpc.channels.restart.useMutation({
    onSuccess: (r) => { toast.success(r.message); utils.channels.get.invalidate({ id: channelId }); },
    onError: (e) => toast.error(e.message),
  });
  const resumeMut = trpc.channels.resume.useMutation({
    onSuccess: (r) => { toast.success(r.message); utils.channels.get.invalidate({ id: channelId }); },
    onError: (e) => toast.error(e.message),
  });
  const updateChannelMut = trpc.channels.update.useMutation({
    onSuccess: () => { toast.success("Channel updated"); utils.channels.get.invalidate({ id: channelId }); },
  });
  const addEpMut = trpc.episodes.add.useMutation({
    onSuccess: () => { toast.success("Episode added"); refetchEps(); setNewFilename(""); setNewFilePath(""); },
  });
  const removeEpMut = trpc.episodes.remove.useMutation({
    onSuccess: () => { toast.success("Episode removed"); refetchEps(); },
  });
  const clearAllMut = trpc.episodes.clearAll.useMutation({
    onSuccess: () => { toast.success("All episodes cleared"); refetchEps(); },
  });
  const reorderMut = trpc.episodes.reorder.useMutation({
    onSuccess: () => refetchEps(),
  });
  const addBatchMut = trpc.episodes.addBatch.useMutation({
    onSuccess: () => { toast.success("Playlist replaced from folder"); refetchEps(); },
    onError: (e) => toast.error(e.message),
  });
  const importFromFolderMut = trpc.episodes.importFromFolder.useMutation({
    onSuccess: (r) => {
      if (r.added === 0 && r.total === 0) {
        toast.info("No video files found in folder");
      } else if (r.added === 0) {
        toast.info(`All ${r.total} files already in playlist — nothing new to add`);
      } else if (r.skipped > 0) {
        toast.success(`Added ${r.added} new episode${r.added > 1 ? "s" : ""} · ${r.skipped} already existed`);
      } else {
        toast.success(`Added ${r.added} episode${r.added > 1 ? "s" : ""} from folder`);
      }
      refetchEps();
    },
    onError: (e) => toast.error(e.message),
  });
  // Background playlist conversion: poll the job, report once it finishes
  const [converting, setConverting] = useState(false);
  const conversionReported = useRef(false);
  // Poll while a job runs; a job persisted by an earlier process shows up after a reload
  const { data: convStatus } = trpc.episodes.conversionStatus.useQuery(
    { channelId },
    { refetchInterval: converting ? 1500 : false }
  );
  useEffect(() => {
    if (convStatus?.running && !converting) setConverting(true);
  }, [convStatus?.running, converting]);
  // Per-episode conversion state so each row can show its own progress
  const convItems = new Map(
    (convStatus?.items ?? []).map((item) => [item.episodeId, item] as const)
  );
  const convertAllMut = trpc.episodes.convertAll.useMutation({
    onMutate: () => {
      conversionReported.current = false;
    },
    onSuccess: (r) => {
      if (!r.started) {
        toast.info("Playlist is empty — nothing to convert");
        return;
      }
      setConverting(true);
      toast.info(
        `Converting ${r.total} episode${r.total > 1 ? "s" : ""} in the background — progress is in the Logs`
      );
    },
    onError: (e) => toast.error(e.message),
  });
  useEffect(() => {
    if (!converting || !convStatus || convStatus.running) return;
    if (conversionReported.current) return;
    conversionReported.current = true;
    setConverting(false);
    refetchEps();
    const parts: string[] = [];
    if (convStatus.converted > 0) parts.push(`${convStatus.converted} converted to H.264`);
    if (convStatus.already > 0) parts.push(`${convStatus.already} already playable`);
    if (parts.length > 0) toast.success(parts.join(" · "));
    if (convStatus.failed > 0) {
      toast.error(`${convStatus.failed} episode${convStatus.failed > 1 ? "s" : ""} failed — check the logs`);
    }
    if (convStatus.converted > 0 && channel?.status === "active") {
      toast.info("Restart the channel to stream the converted files");
    }
  }, [converting, convStatus, channel?.status, refetchEps]);
  const { refetch: scanFolder } = trpc.folderScan.list.useQuery(
    { folderPath: scanPath },
    { enabled: false }
  );
  const updateConfigMut = trpc.streamConfig.update.useMutation({
    onSuccess: () => { toast.success("Stream config saved"); utils.streamConfig.get.invalidate({ channelId }); },
    onError: (error) => { toast.error(`Failed to save: ${error.message}`); },
  });

  const moveEpisode = (index: number, direction: "up" | "down") => {
    if (!eps) return;
    const newOrder = [...eps];
    const target = direction === "up" ? index - 1 : index + 1;
    if (target < 0 || target >= newOrder.length) return;
    [newOrder[index], newOrder[target]] = [newOrder[target]!, newOrder[index]!];
    reorderMut.mutate({ channelId, orderedIds: newOrder.map((e) => e.id) });
  };

  const uploadVideos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    let uploaded = 0;

    for (const file of list) {
      setUploading({ name: file.name, pct: 0, preparing: false });
      try {
        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open(
            "POST",
            `/api/upload?channelId=${channelId}&filename=${encodeURIComponent(file.name)}`
          );
          xhr.setRequestHeader("Content-Type", "application/octet-stream");
          xhr.upload.onprogress = (event) => {
            if (!event.lengthComputable) return;
            const pct = Math.round((event.loaded / event.total) * 100);
            // 100% transferred: the server is still converting the file
            setUploading({ name: file.name, pct, preparing: pct >= 100 });
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              resolve();
              return;
            }
            let message = `Upload failed (${xhr.status})`;
            try {
              const body = JSON.parse(xhr.responseText) as { error?: string };
              message = body.error ?? message;
            } catch {
              // keep default message
            }
            reject(new Error(message));
          };
          xhr.onerror = () => reject(new Error("Upload failed — is the server reachable?"));
          xhr.send(file);
        });
        uploaded += 1;
      } catch (error) {
        toast.error(`${file.name}: ${(error as Error).message}`);
      }
    }

    setUploading(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (uploaded > 0) {
      toast.success(
        uploaded === 1 ? "Video uploaded — ready to play" : `${uploaded} videos uploaded`
      );
      refetchEps();
    }
  };

  const progress =
    channel && channel.totalSeconds > 0
      ? Math.min(100, (channel.elapsedSeconds / channel.totalSeconds) * 100)
      : 0;

  const formatTime = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${sec.toString().padStart(2, "0")}`;
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!channel) {
    return (
      <div className="p-6 text-center text-muted-foreground">Channel not found</div>
    );
  }

  const isActive = channel.status === "active";
  const isIdle = channel.status === "idle" || channel.status === "error";
  // A stopped channel keeps its playlist position, so it can continue from it.
  const canResume = isIdle && channel.elapsedSeconds > 0 && channel.totalSeconds > 0;

  return (
    <div className="p-6 max-w-5xl">
      {/* Back + header */}
      <div className="flex items-center gap-3 mb-6">
        <Link href="/channels">
          <Button variant="ghost" size="sm" className="h-8 gap-1.5 text-muted-foreground hover:text-foreground">
            <ArrowLeft className="w-3.5 h-3.5" />
            Channels
          </Button>
        </Link>
        <span className="text-border">/</span>
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded bg-primary/15 border border-primary/30 flex items-center justify-center text-[10px] font-bold font-mono text-primary">
            {channel.channelNumber}
          </div>
          <span className="text-sm font-semibold">{channel.name}</span>
        </div>
      </div>

      {/* Status card */}
      <div className={cn(
        "rounded-xl border p-4 mb-6",
        isActive ? "border-[var(--status-active)]/30 bg-[var(--status-active)]/5" : "border-border bg-card"
      )}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div>
              <div className="text-xs text-muted-foreground mb-1">Status</div>
              <div className={cn(
                "text-sm font-semibold font-mono",
                isActive ? "text-[var(--status-active)]" : "text-muted-foreground"
              )}>
                {channel.status.toUpperCase()}
              </div>
            </div>
            {isActive && channel.currentEpisodeName && (
              <div>
                <div className="text-xs text-muted-foreground mb-1">Now Playing</div>
                <div className="text-sm font-medium text-foreground truncate max-w-xs">
                  {channel.currentEpisodeName}
                </div>
              </div>
            )}
            {isActive && channel.totalSeconds > 0 && (
              <div className="flex-1 min-w-48">
                <div className="flex justify-between text-xs text-muted-foreground mb-1">
                  <span>Progress</span>
                  <span className="font-mono">{formatTime(channel.elapsedSeconds)} / {formatTime(channel.totalSeconds)}</span>
                </div>
                <Progress value={progress} className="h-1.5 bg-muted" />
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {isIdle ? (
              <>
                {canResume && (
                  <Button size="sm" className="h-8 gap-1.5 bg-primary text-primary-foreground"
                    title={`Continue from ${formatTime(channel.elapsedSeconds)}`}
                    onClick={() => resumeMut.mutate({ id: channelId })} disabled={resumeMut.isPending}>
                    {resumeMut.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PlayCircle className="w-3.5 h-3.5" />}
                    Resume
                  </Button>
                )}
                <Button size="sm" variant={canResume ? "outline" : "default"}
                  className={cn("h-8 gap-1.5", !canResume && "bg-primary text-primary-foreground")}
                  title={canResume ? "Start from episode 1" : undefined}
                  onClick={() => startMut.mutate({ id: channelId })} disabled={startMut.isPending}>
                  {startMut.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                  {canResume ? "From start" : "Start"}
                </Button>
              </>
            ) : (
              <>
                <Button size="sm" variant="outline" className="h-8 gap-1.5"
                  title="Pause and keep the position — Resume continues here"
                  onClick={() => stopMut.mutate({ id: channelId })} disabled={stopMut.isPending}>
                  {stopMut.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Pause className="w-3.5 h-3.5" />}
                  Pause
                </Button>
                <Button size="sm" variant="outline" className="h-8 gap-1.5"
                  onClick={() => restartMut.mutate({ id: channelId })} disabled={restartMut.isPending}>
                  <RefreshCw className={cn("w-3.5 h-3.5", restartMut.isPending && "animate-spin")} />
                  Restart
                </Button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Live health — pacing and network backpressure */}
      {isActive && warnings.length > 0 && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 mb-6">
          <div className="flex items-center gap-1.5 mb-1 text-xs font-medium text-amber-700">
            <AlertCircle className="w-3.5 h-3.5" />
            Stream health
          </div>
          <ul className="space-y-0.5">
            {warnings.map((w) => (
              <li key={w} className="text-xs text-amber-700/90">
                {w}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Tabs */}
      <Tabs defaultValue="episodes">
        <TabsList className="bg-muted/50 border border-border mb-4">
          <TabsTrigger value="episodes" className="text-xs gap-1.5">
            <Film className="w-3.5 h-3.5" /> Episodes
          </TabsTrigger>
          <TabsTrigger value="stream" className="text-xs gap-1.5">
            <Settings className="w-3.5 h-3.5" /> Stream Config
          </TabsTrigger>
          <TabsTrigger value="ffmpeg" className="text-xs gap-1.5">
            <Code className="w-3.5 h-3.5" /> FFmpeg Command
          </TabsTrigger>
        </TabsList>

        {/* Episodes tab */}
        <TabsContent value="episodes">
          <div className="space-y-4">
            {/* Live stream URL */}
            <div className="bg-card border border-border rounded-xl p-4">
              <div className="flex items-center gap-2 mb-3">
                <Wifi className="w-4 h-4 text-primary/70" />
                <span className="text-sm font-medium">Live Stream Source</span>
              </div>
              <div className="flex gap-2">
                <Input
                  value={streamUrl}
                  onChange={(e) => setStreamUrl(e.target.value)}
                  placeholder="http://example.com/live/playlist.m3u8"
                  className="font-mono text-xs bg-muted border-border"
                />
                <Button
                  size="sm"
                  className="shrink-0 bg-primary text-primary-foreground"
                  disabled={updateChannelMut.isPending}
                  onClick={() => updateChannelMut.mutate({ id: channelId, streamUrl: streamUrl.trim() || null })}>
                  {updateChannelMut.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                  Save
                </Button>
              </div>
              <p className="text-[10px] text-muted-foreground mt-2">
                HLS / HTTP live URL. When set, this channel streams the live source and ignores the episode playlist.
              </p>
            </div>

            {/* Folder path */}
            <div className="bg-card border border-border rounded-xl p-4">
              <div className="flex items-center gap-2 mb-3">
                <FolderOpen className="w-4 h-4 text-primary/70" />
                <span className="text-sm font-medium">Folder Path</span>
              </div>
              <div className="flex gap-2">
                <Input
                  value={folderPath}
                  onChange={(e) => setFolderPath(e.target.value)}
                  placeholder="/srv/playout/channel1"
                  className="font-mono text-xs bg-muted border-border"
                />
                <Button size="sm" variant="outline" className="shrink-0"
                  onClick={() => updateChannelMut.mutate({ id: channelId, folderPath })}>
                  Save
                </Button>
                {/* Scan & Add — append new files, skip duplicates */}
                <Button size="sm"
                  className="shrink-0 gap-1.5 bg-primary/15 text-primary border border-primary/30 hover:bg-primary/25"
                  disabled={!folderPath || scanning || importFromFolderMut.isPending}
                  onClick={async () => {
                    setScanning(true);
                    try {
                      await updateChannelMut.mutateAsync({ id: channelId, folderPath });
                      await importFromFolderMut.mutateAsync({ channelId, folderPath });
                    } finally {
                      setScanning(false);
                    }
                  }}>
                  {(scanning || importFromFolderMut.isPending)
                    ? <Loader2 className="w-3 h-3 animate-spin" />
                    : <FolderOpen className="w-3 h-3" />}
                  Scan & Add
                </Button>
                {/* Replace Playlist — clears existing and imports fresh */}
                <Button size="sm" variant="outline"
                  className="shrink-0 gap-1.5 text-xs text-muted-foreground hover:text-[var(--status-error)] hover:border-[var(--status-error)]/40"
                  disabled={!folderPath || addBatchMut.isPending}
                  onClick={async () => {
                    setScanPath(folderPath);
                    await updateChannelMut.mutateAsync({ id: channelId, folderPath });
                    const result = await scanFolder();
                    if (result.data && result.data.length > 0) {
                      await addBatchMut.mutateAsync({ channelId, files: result.data });
                    } else {
                      toast.info("No video files found in folder");
                    }
                  }}>
                  {addBatchMut.isPending
                    ? <Loader2 className="w-3 h-3 animate-spin" />
                    : <RefreshCw className="w-3 h-3" />}
                  Replace
                </Button>
              </div>
              <div className="flex items-center gap-2 mt-3">
                <Switch
                  checked={channel.loopEnabled}
                  onCheckedChange={(v) => updateChannelMut.mutate({ id: channelId, loopEnabled: v })}
                />
                <Label className="text-xs text-muted-foreground">
                  Loop playlist when all episodes finish
                </Label>
              </div>
            </div>

            {/* Episode list */}
            <div className="bg-card border border-border rounded-xl overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3 border-b border-border">
                <span className="text-sm font-medium">Episodes ({eps?.length ?? 0})</span>
                {eps && eps.length > 0 && (
                  <div className="flex items-center gap-2">
                    {/* One-time cleanup: convert episodes imported before auto-conversion */}
                    <Button size="sm" variant="outline"
                      className="text-xs h-7 gap-1 text-muted-foreground hover:text-primary hover:border-primary/40"
                      title="Convert episodes that are not H.264/AAC into playout-safe copies"
                      disabled={convertAllMut.isPending || converting}
                      onClick={() => convertAllMut.mutate({ channelId })}>
                      {(convertAllMut.isPending || converting)
                        ? <Loader2 className="w-3 h-3 animate-spin" />
                        : <RefreshCw className="w-3 h-3" />}
                      {converting && convStatus?.total
                        ? `Converting ${convStatus.done}/${convStatus.total}`
                        : converting
                          ? "Converting…"
                          : "Make Playlist-Safe"}
                    </Button>
                    <Button size="sm" variant="outline"
                      className="text-xs h-7 text-muted-foreground hover:text-[var(--status-error)] hover:border-[var(--status-error)]/40"
                      disabled={clearAllMut.isPending}
                      onClick={() => {
                        if (confirm(`Delete all ${eps.length} episodes? This cannot be undone.`)) {
                          clearAllMut.mutate({ channelId });
                        }
                      }}>
                      {clearAllMut.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                      Clear All
                    </Button>
                  </div>
                )}
              </div>
              {convStatus?.interrupted && !convStatus.running && (
                <div className="px-4 py-2 border-b border-border text-[10px] text-[var(--status-error)] flex items-center gap-1.5">
                  <AlertCircle className="w-3 h-3 shrink-0" />
                  <span>
                    Last conversion was interrupted by a server restart
                    {convStatus.total > 0 ? ` (${convStatus.done}/${convStatus.total} finished)` : ""} — run
                    Make Playlist-Safe again to resume.
                  </span>
                </div>
              )}
              {eps && eps.length > 0 ? (
                <div className="divide-y divide-border">
                  {eps.map((ep, i) => (
                    <div key={ep.id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/30 group">
                      <div className="flex flex-col gap-0.5">
                        <button onClick={() => moveEpisode(i, "up")} disabled={i === 0}
                          className="text-muted-foreground hover:text-foreground disabled:opacity-20 transition-colors">
                          <ChevronUp className="w-3 h-3" />
                        </button>
                        <button onClick={() => moveEpisode(i, "down")} disabled={i === (eps.length - 1)}
                          className="text-muted-foreground hover:text-foreground disabled:opacity-20 transition-colors">
                          <ChevronDown className="w-3 h-3" />
                        </button>
                      </div>
                      <div className="w-6 h-6 rounded bg-muted flex items-center justify-center text-[10px] font-mono text-muted-foreground">
                        {i + 1}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <div className="text-xs font-medium text-foreground truncate">{ep.filename}</div>
                          {/* Episodes pointing at a .playout copy were converted for the concat playlist */}
                          {/\.playout[\\/]/.test(ep.filePath) && (
                            <Badge
                              variant="outline"
                              className="text-[9px] px-1 py-0 h-4 shrink-0 font-normal border-primary/40 text-primary/80"
                              title="Converted to H.264/AAC for the concat playlist">
                              Converted
                            </Badge>
                          )}
                          <Badge
                            variant="outline"
                            className={cn(
                              "text-[9px] px-1 py-0 h-4 shrink-0 font-normal",
                              ep.logoApplied
                                ? "border-[var(--status-active)]/50 text-[var(--status-active)]"
                                : "border-[var(--status-error)]/50 text-[var(--status-error)]"
                            )}
                            title={
                              ep.logoApplied
                                ? "EdenLink logo overlay is applied to this episode during stream playback"
                                : "EdenLink logo overlay is not available for this episode"
                            }>
                            {ep.logoApplied ? "Logo applied" : "No logo"}
                          </Badge>
                        </div>
                        <div className="text-[10px] text-muted-foreground font-mono truncate">{ep.filePath}</div>
                        {convItems.get(ep.id)?.state === "converting" && (
                          <div className="flex items-center gap-2 mt-1 max-w-sm">
                            <Progress
                              value={convStatus?.currentPercent ?? 0}
                              className="h-1 flex-1 bg-muted"
                            />
                            <span className="text-[9px] font-mono text-primary/80 shrink-0">
                              converting {convStatus?.currentPercent ?? 0}%
                            </span>
                          </div>
                        )}
                        {convItems.get(ep.id)?.state === "pending" && convStatus?.running && (
                          <div className="text-[9px] text-muted-foreground mt-0.5">queued</div>
                        )}
                        {convItems.get(ep.id)?.state === "failed" && (
                          <div className="text-[9px] text-[var(--status-error)] mt-0.5">
                            Conversion failed — see the logs
                          </div>
                        )}
                        {convItems.get(ep.id)?.state === "interrupted" && (
                          <div className="text-[9px] text-[var(--status-error)] mt-0.5">
                            Interrupted by restart — rerun Make Playlist-Safe
                          </div>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground font-mono shrink-0 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatTime(ep.durationSeconds)}
                      </div>
                      {isActive && channel.currentEpisodeIndex === i && (
                        <span className="text-[10px] text-[var(--status-active)] font-semibold shrink-0">PLAYING</span>
                      )}
                      <button onClick={() => removeEpMut.mutate({ id: ep.id })}
                        className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-[var(--status-error)] transition-all">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-8 text-center text-sm text-muted-foreground">
                  No episodes added yet
                </div>
              )}
            </div>

            {/* Add episode */}
            <div className="bg-card border border-border rounded-xl p-4">
              <div className="flex items-center gap-2 mb-3">
                <Plus className="w-4 h-4 text-primary/70" />
                <span className="text-sm font-medium">Add Episode</span>
              </div>

              {/* Direct video upload — any container FFmpeg can decode */}
              <div className="rounded-lg border border-dashed border-border bg-muted/20 p-4 mb-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/*,.mkv,.mxf,.m2ts,.mts,.ts,.mpg,.vob,.flv,.wmv,.avi,.divx"
                  multiple
                  className="hidden"
                  onChange={(e) => void uploadVideos(e.target.files)}
                />
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium">Upload videos</div>
                    <div className="text-[10px] text-muted-foreground">
                      MP4, MOV, MKV, AVI, MXF, TS and other formats — converted automatically for playout
                    </div>
                  </div>
                  <Button
                    size="sm"
                    className="gap-1.5 shrink-0"
                    disabled={!!uploading}
                    onClick={() => fileInputRef.current?.click()}>
                    {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                    Choose Files
                  </Button>
                </div>
                {uploading && (
                  <div className="mt-3">
                    <div className="flex justify-between gap-2 text-[10px] text-muted-foreground mb-1">
                      <span className="truncate">{uploading.name}</span>
                      <span className="font-mono shrink-0">
                        {uploading.preparing ? "converting…" : `${uploading.pct}%`}
                      </span>
                    </div>
                    <Progress
                      value={uploading.preparing ? 100 : uploading.pct}
                      className="h-1.5 bg-muted"
                    />
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 mb-2">
                <div>
                  <Label className="text-xs text-muted-foreground mb-1 block">Filename</Label>
                  <Input value={newFilename} onChange={(e) => setNewFilename(e.target.value)}
                    placeholder="episode01.mp4" className="text-xs font-mono bg-muted border-border" />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground mb-1 block">Duration (seconds)</Label>
                  <Input type="number" value={newDuration} onChange={(e) => setNewDuration(parseInt(e.target.value))}
                    className="text-xs font-mono bg-muted border-border" />
                </div>
              </div>
              <div className="mb-2">
                <Label className="text-xs text-muted-foreground mb-1 block">Full File Path</Label>
                <Input value={newFilePath} onChange={(e) => setNewFilePath(e.target.value)}
                  placeholder="/srv/playout/channel1/episode01.mp4" className="text-xs font-mono bg-muted border-border" />
              </div>
              <Button size="sm" className="gap-1.5 bg-primary text-primary-foreground"
                onClick={() => addEpMut.mutate({ channelId, filename: newFilename, filePath: newFilePath, durationSeconds: newDuration, sortOrder: eps?.length ?? 0 })}
                disabled={!newFilename || !newFilePath || addEpMut.isPending}>
                {addEpMut.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                Add Episode
              </Button>
            </div>
          </div>
        </TabsContent>

        {/* Stream config tab */}
        <TabsContent value="stream">
          {/* Output destination check: pick a reachable network and prove delivery */}
          {channel && (
            <div className="bg-card border border-border rounded-xl p-5 mb-4">
              <div className="flex items-center gap-2 mb-3">
                <Wifi className="w-4 h-4 text-primary/70" />
                <span className="text-sm font-medium">Output Destination</span>
              </div>
              <OutputDestinationRow
                channel={channel}
                config={config ?? undefined}
                targets={(nics ?? []).filter((nic) => !nic.internal && !nic.usb)}
                onSaved={() => utils.streamConfig.get.invalidate({ channelId })}
              />
              <p className="text-[10px] text-muted-foreground mt-2">
                Only destinations on a local interface's network can be saved — otherwise the stream
                leaves through another interface and never reaches the modulator.
              </p>
            </div>
          )}
          

          <div className="bg-card border border-border rounded-xl p-5">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label className="text-xs text-muted-foreground mb-1.5 block">Output IP Address</Label>
                <Input value={outputIp} onChange={(e) => setOutputIp(e.target.value)}
                  placeholder="169.254.95.118" className="font-mono text-sm bg-muted border-border" />
                <p className="text-[10px] text-muted-foreground mt-1">Each channel needs its own destination IP:port for the modulator input</p>
              </div>
              <div>
                <Label className="text-xs text-muted-foreground mb-1.5 block">Output Port</Label>
                <Input type="number" value={outputPort} onChange={(e) => setOutputPort(parseInt(e.target.value))}
                  className="font-mono text-sm bg-muted border-border" />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground mb-1.5 block">Bitrate (Mbps)</Label>
                <Input type="number" min={5} max={10} step={0.5} value={bitrate}
                  onChange={(e) => setBitrate(parseFloat(e.target.value))}
                  className="font-mono text-sm bg-muted border-border" />
                <p className="text-[10px] text-muted-foreground mt-1">Range: 5–10 Mbps recommended</p>
              </div>
              <div>
                <Label className="text-xs text-muted-foreground mb-1.5 block">Resolution</Label>
                <select value={resolution} onChange={(e) => setResolution(e.target.value as any)}
                  className="w-full h-9 px-3 rounded-md border border-border bg-muted text-sm font-mono text-foreground">
                  <option value="1080p">1080p (1920×1080)</option>
                  <option value="720p">720p (1280×720)</option>
                  <option value="SD">SD (720×576)</option>
                </select>
              </div>
              <div>
                <Label className="text-xs text-muted-foreground mb-1.5 block">Protocol</Label>
                <select value={protocol} onChange={(e) => setProtocol(e.target.value as any)}
                  className="w-full h-9 px-3 rounded-md border border-border bg-muted text-sm font-mono text-foreground">
                  <option value="udp">UDP (recommended)</option>
                  <option value="rtp">RTP</option>
                </select>
              </div>
              <div className="flex items-end">
                <div className="bg-muted/50 border border-border rounded-lg px-3 py-2 text-xs font-mono text-muted-foreground w-full">
                  Output: {protocol}://{outputIp}:{outputPort}
                </div>
              </div>
            </div>
            <div className="mt-4 pt-4 border-t border-border">
              <Button className="gap-1.5 bg-primary text-primary-foreground"
                onClick={() => updateConfigMut.mutate({ channelId, outputIp, outputPort, bitrateMbps: bitrate, resolution, protocol })}
                disabled={updateConfigMut.isPending}>
                {updateConfigMut.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Settings className="w-4 h-4" />}
                Save Stream Config
              </Button>
            </div>
          </div>
        </TabsContent>

        {/* FFmpeg command tab */}
        <TabsContent value="ffmpeg">
          <div className="bg-card border border-border rounded-xl p-4">
            <div className="flex items-center gap-2 mb-3">
              <Code className="w-4 h-4 text-primary/70" />
              <span className="text-sm font-medium">Generated FFmpeg Command</span>
            </div>
            <div className="bg-background border border-border rounded-lg p-4 font-mono text-xs text-[var(--status-active)] break-all leading-relaxed">
              {ffmpegCmd || "Configure stream settings to generate command"}
            </div>
            <p className="text-xs text-muted-foreground mt-3">
              Run this command on the playout server with FFmpeg installed; use the same absolute media paths configured above.
              The <code className="text-primary/80">-re</code> flag ensures real-time playback speed.
            </p>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
