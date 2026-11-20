import { describe, expect, it } from "vitest";
import { hourBucket, summarizeUsage, type ChannelRef, type UsageRow } from "./usage";

const CHANNELS: ChannelRef[] = [
  { id: 1, name: "Channel 1", channelNumber: 1 },
  { id: 2, name: "Channel 2", channelNumber: 2 },
];

const row = (channelId: number, at: Date, bytes: number): UsageRow => ({
  channelId,
  hour: hourBucket(at),
  bytes,
});

describe("hourBucket", () => {
  it("zeroes minutes and seconds", () => {
    const key = hourBucket(new Date(2026, 10, 20, 12, 34, 56));
    expect(key.endsWith(":00:00.000Z")).toBe(true);
  });
});

describe("summarizeUsage", () => {
  const now = new Date(2026, 10, 20, 12, 30); // Fri 20 Nov 2026, local

  it("adds the current hour to hourly, daily and all ranges", () => {
    const summary = summarizeUsage(
      [row(1, new Date(2026, 10, 20, 12, 5), 900), row(2, new Date(2026, 10, 20, 12, 10), 600)],
      CHANNELS,
      now
    );

    const lastHour = summary.hourly[summary.hourly.length - 1];
    expect(lastHour?.label).toBe("12:00");
    expect(lastHour?.bytes).toBe(1500);
    expect(lastHour?.perChannel).toEqual([
      { channelId: 1, bytes: 900 },
      { channelId: 2, bytes: 600 },
    ]);

    expect(summary.totals).toEqual({ today: 1500, week: 1500, month: 1500, allTime: 1500 });
    expect(summary.daily[summary.daily.length - 1]?.bytes).toBe(1500);
    expect(summary.weekly[summary.weekly.length - 1]?.bytes).toBe(1500);
    expect(summary.monthly[summary.monthly.length - 1]?.bytes).toBe(1500);
  });

  it("keeps today apart from earlier days and months", () => {
    const summary = summarizeUsage(
      [
        row(1, new Date(2026, 10, 20, 9, 0), 1000),
        row(1, new Date(2026, 10, 19, 9, 0), 2000),
        row(1, new Date(2026, 9, 31, 23, 0), 500),
      ],
      CHANNELS,
      now
    );

    expect(summary.totals.today).toBe(1000);
    expect(summary.totals.allTime).toBe(3500);
    expect(summary.totals.month).toBe(3000); // October excluded
    expect(summary.monthly.find((point) => point.label === "Oct 2026")?.bytes).toBe(500);
  });

  it("groups a whole week under one weekly bucket", () => {
    const summary = summarizeUsage(
      [row(1, new Date(2026, 10, 16, 8, 0), 700), row(1, new Date(2026, 10, 20, 8, 0), 300)],
      CHANNELS,
      now
    );

    const thisWeek = summary.weekly[summary.weekly.length - 1];
    expect(thisWeek?.bytes).toBe(1000);
    expect(summary.weekly.filter((point) => point.bytes > 0)).toHaveLength(1);
  });

  it("ignores empty rows and reports zeroes when nothing was streamed", () => {
    const summary = summarizeUsage([], CHANNELS, now);
    expect(summary.totals).toEqual({ today: 0, week: 0, month: 0, allTime: 0 });
    expect(summary.hourly).toHaveLength(24);
    expect(summary.daily).toHaveLength(14);
    expect(summary.weekly).toHaveLength(8);
    expect(summary.monthly).toHaveLength(12);
  });
});
