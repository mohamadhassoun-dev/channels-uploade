/**
 * Data usage accounting.
 *
 * FFmpeg's stats line carries a cumulative `size=` for each channel. The stream
 * engine turns consecutive samples into byte deltas and hands them here, where
 * they are buffered and folded into one row per channel per hour. Daily, weekly,
 * monthly and all-time figures are all summed from those hourly buckets, so
 * there is exactly one source of truth for every range.
 */
import { getDb } from "./db";
import { channels as channelsTable, usageHourly } from "../drizzle/schema";
import { and, eq } from "drizzle-orm";

export interface UsageRow {
  channelId: number;
  /** UTC ISO timestamp of the hour bucket, e.g. 2026-11-20T05:00:00.000Z */
  hour: string;
  bytes: number;
}

export interface ChannelRef {
  id: number;
  name: string;
  channelNumber: number;
}

export interface UsagePoint {
  key: string;
  label: string;
  bytes: number;
  perChannel: Array<{ channelId: number; bytes: number }>;
}

export interface UsageSummary {
  generatedAt: number;
  channels: ChannelRef[];
  totals: { today: number; week: number; month: number; allTime: number };
  hourly: UsagePoint[];
  daily: UsagePoint[];
  weekly: UsagePoint[];
  monthly: UsagePoint[];
}

const pending = new Map<number, number>();

/** Start of the hour that `at` falls in, as a UTC ISO string. */
export function hourBucket(at: Date = new Date()): string {
  const bucket = new Date(at);
  bucket.setUTCMinutes(0, 0, 0);
  return bucket.toISOString();
}

/** Add measured bytes to the in-memory buffer (flushed on a timer). */
export function queueUsageBytes(channelId: number, bytes: number): void {
  if (!Number.isFinite(bytes) || bytes <= 0) return;
  pending.set(channelId, (pending.get(channelId) ?? 0) + Math.round(bytes));
}

export function pendingUsageBytes(channelId?: number): number {
  if (channelId === undefined) {
    return Array.from(pending.values()).reduce((sum, value) => sum + value, 0);
  }
  return pending.get(channelId) ?? 0;
}

/** Write buffered deltas into the hourly buckets. Safe to call concurrently. */
export async function flushUsage(): Promise<number> {
  const db = getDb();
  if (!db || pending.size === 0) return 0;

  const batch = new Map(pending);
  pending.clear();
  const hour = hourBucket();
  let written = 0;

  for (const channelId of Array.from(batch.keys())) {
    const bytes = batch.get(channelId) ?? 0;
    if (bytes <= 0) continue;
    try {
      const [existing] = await db
        .select({ id: usageHourly.id, bytes: usageHourly.bytes })
        .from(usageHourly)
        .where(and(eq(usageHourly.channelId, channelId), eq(usageHourly.hour, hour)))
        .limit(1);

      if (existing) {
        await db
          .update(usageHourly)
          .set({ bytes: existing.bytes + bytes })
          .where(eq(usageHourly.id, existing.id));
      } else {
        await db.insert(usageHourly).values({ channelId, hour, bytes });
      }
      written += bytes;
    } catch (error) {
      // Keep the bytes queued so the next flush can retry them.
      pending.set(channelId, (pending.get(channelId) ?? 0) + bytes);
      console.error("[Usage] Could not persist usage bytes:", (error as Error).message);
    }
  }

  return written;
}

const pad = (value: number) => String(value).padStart(2, "0");

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function localMonthKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

/** Monday 00:00 of the week that `date` falls in (local time). */
function startOfWeek(date: Date): Date {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const mondayOffset = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - mondayOffset);
  return start;
}

const shortDate = (date: Date) =>
  date.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
const shortWeekdayDate = (date: Date) =>
  date.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" });
const monthLabel = (date: Date) =>
  date.toLocaleDateString("en-GB", { month: "short", year: "numeric" });

function emptyPoint(key: string, label: string): UsagePoint {
  return { key, label, bytes: 0, perChannel: [] };
}

/**
 * Aggregate hourly rows into the ranges the Usage page shows. Pure so the
 * bucketing can be tested without a database.
 */
export function summarizeUsage(
  rows: UsageRow[],
  channels: ChannelRef[],
  now: Date = new Date()
): UsageSummary {
  const hourPoints: UsagePoint[] = [];
  const hourIndex = new Map<string, UsagePoint>();
  const hourBase = new Date(now);
  hourBase.setMinutes(0, 0, 0);
  for (let i = 23; i >= 0; i--) {
    const slot = new Date(hourBase);
    slot.setHours(hourBase.getHours() - i);
    const key = `${localDayKey(slot)}T${pad(slot.getHours())}`;
    const point = emptyPoint(key, `${pad(slot.getHours())}:00`);
    hourPoints.push(point);
    hourIndex.set(key, point);
  }

  const dayPoints: UsagePoint[] = [];
  const dayIndex = new Map<string, UsagePoint>();
  for (let i = 13; i >= 0; i--) {
    const slot = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = localDayKey(slot);
    const point = emptyPoint(key, shortDate(slot));
    dayPoints.push(point);
    dayIndex.set(key, point);
  }

  const weekPoints: UsagePoint[] = [];
  const weekIndex = new Map<string, UsagePoint>();
  const thisWeek = startOfWeek(now);
  for (let i = 7; i >= 0; i--) {
    const slot = new Date(thisWeek.getFullYear(), thisWeek.getMonth(), thisWeek.getDate() - i * 7);
    const key = localDayKey(slot);
    const point = emptyPoint(key, shortDate(slot));
    weekPoints.push(point);
    weekIndex.set(key, point);
  }

  const monthPoints: UsagePoint[] = [];
  const monthIndex = new Map<string, UsagePoint>();
  for (let i = 11; i >= 0; i--) {
    const slot = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = localMonthKey(slot);
    const point = emptyPoint(key, monthLabel(slot));
    monthPoints.push(point);
    monthIndex.set(key, point);
  }

  const addTo = (point: UsagePoint | undefined, channelId: number, bytes: number) => {
    if (!point || bytes <= 0) return;
    point.bytes += bytes;
    const entry = point.perChannel.find((item) => item.channelId === channelId);
    if (entry) entry.bytes += bytes;
    else point.perChannel.push({ channelId, bytes });
  };

  const todayKey = localDayKey(now);
  const weekKey = localDayKey(thisWeek);
  const monthKey = localMonthKey(now);
  let today = 0;
  let week = 0;
  let month = 0;
  let allTime = 0;

  for (const row of rows) {
    if (!row || !Number.isFinite(row.bytes) || row.bytes <= 0) continue;
    const at = new Date(row.hour);
    if (Number.isNaN(at.getTime())) continue;

    allTime += row.bytes;
    if (localDayKey(at) === todayKey) today += row.bytes;
    if (localDayKey(startOfWeek(at)) === weekKey) week += row.bytes;
    if (localMonthKey(at) === monthKey) month += row.bytes;

    addTo(hourIndex.get(`${localDayKey(at)}T${pad(at.getHours())}`), row.channelId, row.bytes);
    addTo(dayIndex.get(localDayKey(at)), row.channelId, row.bytes);
    addTo(weekIndex.get(localDayKey(startOfWeek(at))), row.channelId, row.bytes);
    addTo(monthIndex.get(localMonthKey(at)), row.channelId, row.bytes);
  }

  // Keep a stable channel order inside every point so tables line up.
  for (const point of [...hourPoints, ...dayPoints, ...weekPoints, ...monthPoints]) {
    point.perChannel.sort((a, b) => a.channelId - b.channelId);
  }

  return {
    generatedAt: now.getTime(),
    channels,
    totals: { today, week, month, allTime },
    hourly: hourPoints,
    daily: dayPoints,
    weekly: weekPoints,
    monthly: monthPoints,
  };
}

/** Flush anything still buffered, then report every range in one payload. */
export async function usageSummary(now: Date = new Date()): Promise<UsageSummary> {
  await flushUsage();

  const db = getDb();
  if (!db) return summarizeUsage([], [], now);

  const [rows, channelRows] = await Promise.all([
    db
      .select({
        channelId: usageHourly.channelId,
        hour: usageHourly.hour,
        bytes: usageHourly.bytes,
      })
      .from(usageHourly),
    db.select().from(channelsTable),
  ]);

  const channels: ChannelRef[] = channelRows
    .map((row) => ({ id: row.id, name: row.name, channelNumber: row.channelNumber }))
    .sort((a, b) => a.channelNumber - b.channelNumber);

  return summarizeUsage(rows, channels, now);
}
