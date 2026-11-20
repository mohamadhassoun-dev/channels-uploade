import { trpc } from "@/lib/trpc";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Clock, CalendarDays, CalendarRange, Database, BarChart3 } from "lucide-react";

/** Compact binary byte formatting (the streams are measured in bytes, not bits). */
function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const decimals = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(decimals)} ${units[unit]}`;
}

function TotalCard({ label, value, sub, icon: Icon }: {
  label: string; value: string; sub: string; icon: any;
}) {
  return (
    <div className="bg-card border border-border rounded-xl p-4 flex items-start gap-3">
      <div className="w-9 h-9 rounded-lg bg-muted border border-border flex items-center justify-center shrink-0">
        <Icon className="w-4 h-4 text-primary" />
      </div>
      <div className="min-w-0">
        <div className="text-xl font-bold font-mono text-primary truncate">{value}</div>
        <div className="text-xs font-medium text-foreground mt-0.5">{label}</div>
        <div className="text-[10px] text-muted-foreground mt-0.5">{sub}</div>
      </div>
    </div>
  );
}

interface UsagePoint {
  key: string;
  label: string;
  bytes: number;
  perChannel: Array<{ channelId: number; bytes: number }>;
}

function UsageTable({ title, hint, points, channels }: {
  title: string;
  hint: string;
  points: UsagePoint[];
  channels: Array<{ id: number; name: string }>;
}) {
  return (
    <div className="bg-card border border-border rounded-xl overflow-hidden">
      <div className="flex items-center gap-2 px-5 py-3 border-b border-border">
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-[10px] text-muted-foreground font-mono ml-auto">{hint}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/30">
              <th className="text-left px-4 py-2 text-muted-foreground font-medium">Period</th>
              {channels.map((channel) => (
                <th key={channel.id} className="text-right px-4 py-2 text-muted-foreground font-medium">
                  {channel.name}
                </th>
              ))}
              <th className="text-right px-4 py-2 text-muted-foreground font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.key} className="border-b border-border/60 last:border-0">
                <td className="px-4 py-2 font-mono text-muted-foreground whitespace-nowrap">{point.label}</td>
                {channels.map((channel) => {
                  const bytes = point.perChannel.find((entry) => entry.channelId === channel.id)?.bytes ?? 0;
                  return (
                    <td key={channel.id} className="px-4 py-2 font-mono text-right text-foreground/80">
                      {formatBytes(bytes)}
                    </td>
                  );
                })}
                <td className="px-4 py-2 font-mono text-right text-foreground">{formatBytes(point.bytes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function UsagePage() {
  const { data, isLoading } = trpc.usage.summary.useQuery(undefined, { refetchInterval: 30_000 });

  const channels = data?.channels ?? [];
  const totals = data?.totals ?? { today: 0, week: 0, month: 0, allTime: 0 };
  const daily = data?.daily ?? [];
  const chartData = daily.map((point) => ({
    label: point.label,
    gb: Number((point.bytes / 1024 / 1024 / 1024).toFixed(2)),
  }));
  const nothingRecorded = (data?.totals.allTime ?? 0) === 0;

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-end gap-3">
        <div>
          <h1 className="text-lg font-semibold flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-primary" />
            Data Usage
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Payload volume per channel, measured from FFmpeg's muxed output size. Hourly buckets are kept in
            SQLite on this server; every longer range is summed from them.
          </p>
        </div>
        <span className="ml-auto text-[10px] font-mono text-muted-foreground">
          {isLoading
            ? "loading…"
            : data
              ? `updated ${new Date(data.generatedAt).toLocaleTimeString()} · refreshes every 30 s`
              : "no data"}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <TotalCard label="Today" value={formatBytes(totals.today)} sub="since local midnight" icon={Clock} />
        <TotalCard label="This week" value={formatBytes(totals.week)} sub="Monday to now" icon={CalendarDays} />
        <TotalCard label="This month" value={formatBytes(totals.month)} sub="calendar month to date" icon={CalendarRange} />
        <TotalCard label="All time" value={formatBytes(totals.allTime)} sub="every retained hourly bucket" icon={Database} />
      </div>

      {nothingRecorded && (
        <div className="bg-card border border-border rounded-xl px-5 py-4 text-xs text-muted-foreground">
          No usage recorded yet. Volume appears here within a minute of a channel going live — the meter reads
          FFmpeg's cumulative output size every second and flushes it into the current hour.
        </div>
      )}

      <div className="bg-card border border-border rounded-xl p-4">
        <div className="flex items-center gap-2 mb-3">
          <span className="text-sm font-semibold">Last 14 days</span>
          <span className="text-[10px] text-muted-foreground font-mono ml-auto">GB per day, all channels</span>
        </div>
        <div className="h-44">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 4, right: 8, bottom: 0, left: -18 }}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
              <Tooltip
                contentStyle={{
                  background: "var(--card)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  fontSize: 11,
                }}
                formatter={(value) => [`${value} GB`, "Volume"]}
              />
              <Bar dataKey="gb" fill="var(--primary)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <UsageTable title="Hourly" hint="last 24 hours" points={data?.hourly ?? []} channels={channels} />
        <UsageTable title="Daily" hint="last 14 days" points={data?.daily ?? []} channels={channels} />
        <UsageTable title="Weekly" hint="last 8 weeks, from Monday" points={data?.weekly ?? []} channels={channels} />
        <UsageTable title="Monthly" hint="last 12 months" points={data?.monthly ?? []} channels={channels} />
      </div>
    </div>
  );
}
