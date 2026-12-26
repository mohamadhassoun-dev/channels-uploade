import fs from "fs";
import path from "path";

export type DownloadQueueKey = "ar" | "en";

const QUEUE_CONFIG: Record<DownloadQueueKey, { dir: string; nasDir: string }> = {
  ar: {
    dir: process.env.DOWNLOAD_AR_QUEUE_DIR || process.env.DOWNLOAD_QUEUE_DIR || "/home/playout/Downloads/ch4-queue",
    nasDir: process.env.DOWNLOAD_AR_NAS_DIR || process.env.DOWNLOAD_NAS_DIR || "/home/playout/PlayoutUploads/channel-4",
  },
  en: {
    dir: process.env.DOWNLOAD_EN_QUEUE_DIR || "/home/playout/Downloads/ch5-queue",
    nasDir: process.env.DOWNLOAD_EN_NAS_DIR || "/home/playout/PlayoutUploads/channel-5",
  },
};

export type DownloadStatus = "done" | "downloading" | "remaining" | "error";

export interface DownloadQueueItem {
  index: number;
  streamId: string;
  name: string;
  year: number | null;
  ext: string;
  rating: string | null;
  category: number | null;
  filename: string;
  status: DownloadStatus;
  sizeBytes: number | null;
  downloadedBytes: number | null;
  percent: number;
  speedKBps: number | null;
  durationSeconds: number | null;
  error: string | null;
  icon: string | null;
}

export interface DownloadQueueStatus {
  total: number;
  done: number;
  downloading: number;
  remaining: number;
  failed: number;
  bytesDone: number;
  workerRunning: boolean;
  lastLogAt: string | null;
  active: DownloadQueueItem | null;
  items: DownloadQueueItem[];
  updatedAt: string;
}

interface QueueEntry {
  stream_id: number | string;
  name: string;
  ext?: string;
  rating?: string;
  added?: string;
  category?: number;
  icon?: string;
}

interface LogState {
  activeSid: string | null;
  doneByFilename: Map<string, { sizeBytes: number | null; durationSeconds: number | null }>;
  startedSids: Set<string>;
  skippedFilenames: Set<string>;
  errorBySid: Map<string, string>;
  progressBySid: Map<string, { downloadedBytes: number; sizeBytes: number; percent: number; speedKBps: number }>;
  lastLogAt: string | null;
}

/** Matches the Python worker's safe_name() so log filenames map back to queue entries. */
function safeName(name: string, index: number, ext: string): string {
  let clean = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").trim().replace(/^\.+|\.+$/g, "");
  const encoder = new TextEncoder();
  while (encoder.encode(clean).length > 160 && clean.length > 1) {
    clean = clean.slice(0, -1);
  }
  return `${String(index).padStart(3, "0")} - ${clean}.${ext}`;
}

function readQueue(queueDir: string): QueueEntry[] {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(queueDir, "movies.json"), "utf8"));
    return Array.isArray(parsed) ? (parsed as QueueEntry[]) : [];
  } catch {
    return [];
  }
}

function readDoneIds(queueDir: string): Set<string> {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(queueDir, "completed.json"), "utf8"));
    return new Set(Array.isArray(parsed) ? parsed.map((id) => String(id)) : []);
  } catch {
    return new Set();
  }
}

/** Read only the tail of the log so a long-running queue stays cheap to poll. */
function readLogTail(logFile: string, maxBytes = 512 * 1024): { text: string; mtime: Date | null } {
  try {
    const stat = fs.statSync(logFile);
    const size = stat.size;
    const start = Math.max(0, size - maxBytes);
    const length = size - start;
    const buffer = Buffer.alloc(length);
    const fd = fs.openSync(logFile, "r");
    try {
      fs.readSync(fd, buffer, 0, length, start);
    } finally {
      fs.closeSync(fd);
    }
    let text = buffer.toString("utf8");
    // Drop a possibly cut first line when the file is larger than the tail window.
    if (start > 0) {
      const nl = text.indexOf("\n");
      text = nl >= 0 ? text.slice(nl + 1) : "";
    }
    return { text, mtime: stat.mtime };
  } catch {
    return { text: "", mtime: null };
  }
}

function parseLog(logFile: string): LogState {
  const state: LogState = {
    activeSid: null,
    doneByFilename: new Map(),
    startedSids: new Set(),
    skippedFilenames: new Set(),
    errorBySid: new Map(),
    progressBySid: new Map(),
    lastLogAt: null,
  };

  const { text, mtime } = readLogTail(logFile);
  if (mtime) state.lastLogAt = mtime.toISOString();

  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const stamp = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/.exec(line);
    if (stamp) state.lastLogAt = stamp[1]!.replace(" ", "T");

    const start = /^\S+ \S+ \[\d+\/\d+\] START (\d+) /.exec(line);
    if (start) {
      const sid = start[1]!;
      state.activeSid = sid;
      state.startedSids.add(sid);
      state.errorBySid.delete(sid);
      state.progressBySid.delete(sid);
      continue;
    }

    const size = /^\S+ \S+ \[\d+\/\d+\] (\d+) size=([\d.]+)GB\b/.exec(line);
    if (size) {
      const sid = size[1]!;
      const existing = state.progressBySid.get(sid);
      const totalBytes = Math.round(parseFloat(size[2]!) * 1e9);
      if (existing) existing.sizeBytes = totalBytes;
      else state.progressBySid.set(sid, { downloadedBytes: 0, sizeBytes: totalBytes, percent: 0, speedKBps: 0 });
      continue;
    }

    const progress = /^\S+ \S+ \[\d+\/\d+\] (\d+) progress ([\d.]+)\/([\d.]+) MB \(([\d.]+)%\) (\d+) KB\/s/.exec(line);
    if (progress) {
      const sid = progress[1]!;
      state.activeSid = sid;
      state.progressBySid.set(sid, {
        downloadedBytes: Math.round(parseFloat(progress[2]!) * 1e6),
        sizeBytes: Math.round(parseFloat(progress[3]!) * 1e6),
        percent: parseFloat(progress[4]!),
        speedKBps: parseInt(progress[5]!, 10),
      });
      continue;
    }

    const done = /^\S+ \S+ \[\d+\/\d+\] DONE (.+?) size=(\d+) duration=(\d+)s added=/.exec(line);
    if (done) {
      state.doneByFilename.set(done[1]!, {
        sizeBytes: parseInt(done[2]!, 10),
        durationSeconds: parseInt(done[3]!, 10),
      });
      state.activeSid = null;
      continue;
    }

    const skipped = /^\S+ \S+ \[\d+\/\d+\] SKIP already complete: (.+)$/.exec(line);
    if (skipped) {
      state.skippedFilenames.add(skipped[1]!);
      state.activeSid = null;
      continue;
    }

    const error = /^\S+ \S+ \[\d+\/\d+\] ERROR (\d+): (.+)$/.exec(line);
    if (error) {
      const sid = error[1]!;
      state.errorBySid.set(sid, error[2]!);
      if (state.activeSid === sid) state.activeSid = null;
      continue;
    }

    if (/worker started:|worker finished:/.test(line)) {
      state.activeSid = null;
    }
  }

  return state;
}

function fileSizeIfExists(nasDir: string, filename: string): number | null {
  try {
    return fs.statSync(path.join(nasDir, filename)).size;
  } catch {
    return null;
  }
}

export function getDownloadQueueStatus(queueKey: DownloadQueueKey = "ar"): DownloadQueueStatus {
  const { dir: queueDir, nasDir } = QUEUE_CONFIG[queueKey];
  const queue = readQueue(queueDir);
  const completedIds = readDoneIds(queueDir);
  const logState = parseLog(path.join(queueDir, "downloader.log"));
  const now = Date.now();
  const lastLogMs = logState.lastLogAt ? new Date(logState.lastLogAt).getTime() : 0;
  // Progress is logged every 20 s; NAS copies can be quiet for a few minutes.
  const workerRunning = lastLogMs > 0 && now - lastLogMs < 5 * 60 * 1000;

  const items: DownloadQueueItem[] = queue.map((entry, i) => {
    const index = i + 1;
    const sid = String(entry.stream_id);
    const ext = entry.ext || "mp4";
    const filename = safeName(entry.name, index, ext);
    const yearMatch = /\((\d{4})\)\s*$/.exec(entry.name);

    const progress = logState.progressBySid.get(sid);
    const doneMeta = logState.doneByFilename.get(filename);
    const isDone =
      completedIds.has(sid) ||
      Boolean(doneMeta) ||
      logState.skippedFilenames.has(filename);
    const error = logState.errorBySid.get(sid) ?? null;
    const isActive = !isDone && logState.activeSid === sid && logState.startedSids.has(sid);

    let status: DownloadStatus = "remaining";
    if (isDone) status = "done";
    else if (isActive) status = "downloading";
    else if (error) status = "error";

    let sizeBytes: number | null = doneMeta?.sizeBytes ?? null;
    if (sizeBytes === null && isDone) sizeBytes = fileSizeIfExists(nasDir, filename);
    if (sizeBytes === null && progress) sizeBytes = progress.sizeBytes;

    let downloadedBytes: number | null = null;
    if (isDone && sizeBytes !== null) downloadedBytes = sizeBytes;
    else if (isActive && progress) downloadedBytes = progress.downloadedBytes;

    const percent = isDone ? 100 : isActive && progress ? Math.min(100, progress.percent) : 0;

    return {
      index,
      streamId: sid,
      name: entry.name,
      year: yearMatch ? parseInt(yearMatch[1]!, 10) : null,
      ext,
      rating: entry.rating ?? null,
      category: typeof entry.category === "number" ? entry.category : null,
      filename,
      status,
      sizeBytes,
      downloadedBytes,
      percent,
      speedKBps: isActive && progress ? progress.speedKBps : null,
      durationSeconds: doneMeta?.durationSeconds ?? null,
      error: status === "error" ? error : null,
      icon: entry.icon ?? null,
    };
  });

  const done = items.filter((item) => item.status === "done").length;
  const downloading = items.filter((item) => item.status === "downloading").length;
  const failed = items.filter((item) => item.status === "error").length;
  const remaining = items.length - done - downloading - failed;
  const bytesDone = items.reduce(
    (sum, item) => sum + (item.status === "done" ? item.sizeBytes ?? 0 : 0),
    0
  );
  const active = items.find((item) => item.status === "downloading") ?? null;

  return {
    total: items.length,
    done,
    downloading,
    remaining,
    failed,
    bytesDone,
    workerRunning,
    lastLogAt: logState.lastLogAt,
    active,
    items,
    updatedAt: new Date().toISOString(),
  };
}
