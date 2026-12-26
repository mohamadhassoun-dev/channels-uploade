import { Link, useLocation } from "wouter";
import { cn } from "@/lib/utils";
import {
  Tv2,
  Settings,
  ScrollText,
  Activity,
  BarChart3,
  Download,
  Gauge,
  Radio,
  ChevronRight,
  Zap,
} from "lucide-react";
import { trpc } from "@/lib/trpc";

const navItems = [
  { href: "/channels", label: "Channels", icon: Tv2, description: "Manage playout channels" },
  { href: "/configuration", label: "Configuration", icon: Settings, description: "NIC & stream settings" },
  { href: "/outputs", label: "Outputs", icon: Radio, description: "Destination IP:port per channel" },
  { href: "/logs", label: "Logs", icon: ScrollText, description: "Stream & FFmpeg logs" },
  { href: "/usage", label: "Data Usage", icon: BarChart3, description: "Hourly to all-time volume" },
  { href: "/system", label: "System Status", icon: Activity, description: "Server health & stats" },
  { href: "/downloads/ar", label: "Downloads AR", icon: Download, description: "Channel 4 Arabic movie queue" },
  { href: "/downloads/en", label: "Downloads EN", icon: Download, description: "Channel 5 English movie queue" },
  { href: "/task-manager", label: "Task Manager", icon: Gauge, description: "CPU, memory & network by app" },
];

interface PlayoutLayoutProps {
  children: React.ReactNode;
}

export default function PlayoutLayout({ children }: PlayoutLayoutProps) {
  const [location] = useLocation();
  const { data: summary } = trpc.systemStatus.summary.useQuery(undefined, {
    refetchInterval: 5000,
  });

  const activeCount = summary?.active ?? 0;
  const errorCount = summary?.error ?? 0;
  const isNavActive = (href: string) =>
    location === href ||
    (href === "/channels" && (location === "/" || location.startsWith("/channels"))) ||
    (href === "/downloads/ar" && (location === "/downloads" || location === "/downloads/ar"));

  return (
    <div className="flex h-screen bg-background overflow-hidden">
      {/* Sidebar */}
      <aside className="w-64 flex flex-col border-r border-border bg-sidebar shrink-0">
        {/* Logo */}
        <div className="flex items-center gap-3 px-5 py-4 border-b border-sidebar-border">
          <img
            src="/edenlink-logo.png"
            alt="EdenLink"
            className="h-12 w-auto shrink-0 object-contain"
          />
          <div>
            <div className="text-sm font-semibold text-sidebar-foreground tracking-wide">
              PlayoutServer
            </div>
            <div className="text-xs text-muted-foreground font-mono">IPTV → DVB-C</div>
          </div>
        </div>

        {/* Status bar */}
        <div className="px-4 py-3 border-b border-sidebar-border">
          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  "w-2 h-2 rounded-full pulse-dot",
                  activeCount > 0 ? "bg-[var(--status-active)]" : "bg-[var(--status-idle)]"
                )}
              />
              <span className="text-muted-foreground">
                {activeCount > 0 ? `${activeCount} streaming` : "All idle"}
              </span>
            </div>
            {errorCount > 0 && (
              <span className="text-[var(--status-error)] font-medium">
                {errorCount} error{errorCount > 1 ? "s" : ""}
              </span>
            )}
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = isNavActive(item.href);

            return (
              <Link key={item.href} href={item.href}>
                <div
                  className={cn(
                    "group flex items-center gap-3 px-3 py-2.5 rounded-lg cursor-pointer transition-all duration-150",
                    isActive
                      ? "bg-primary/15 text-primary border border-primary/20"
                      : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground border border-transparent"
                  )}
                >
                  <Icon
                    className={cn(
                      "w-4 h-4 shrink-0",
                      isActive ? "text-primary" : "text-muted-foreground group-hover:text-foreground"
                    )}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium leading-none">{item.label}</div>
                    <div className="text-xs text-muted-foreground mt-0.5 truncate">
                      {item.description}
                    </div>
                  </div>
                  {isActive && (
                    <ChevronRight className="w-3 h-3 text-primary/60 shrink-0" />
                  )}
                </div>
              </Link>
            );
          })}
        </nav>

        {/* Footer — server version */}
        <div className="px-4 py-4 border-t border-sidebar-border">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Zap className="w-3.5 h-3.5 text-primary/60" />
            <span className="font-mono">PlayoutServer v1.0</span>
          </div>
          <div className="mt-1 text-xs text-muted-foreground font-mono">
            RTP/UDP → DEXIN (external)
          </div>
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 flex flex-col overflow-hidden">
        {/* Top bar */}
        <header className="h-14 flex items-center justify-between px-6 border-b border-border bg-card/50 shrink-0">
          <div className="flex items-center gap-3">
            {navItems.find((n) => isNavActive(n.href)) && (
              <>
                {(() => {
                  const item = navItems.find((n) => isNavActive(n.href));
                  const Icon = item?.icon ?? Tv2;
                  return (
                    <>
                      <Icon className="w-4 h-4 text-primary" />
                      <span className="text-sm font-semibold text-foreground">{item?.label}</span>
                    </>
                  );
                })()}
              </>
            )}
          </div>
          <div className="flex items-center gap-4 text-xs text-muted-foreground font-mono">
            <span>
              {activeCount}/{summary?.total ?? 2} active
            </span>
            <span className="text-border">|</span>
            <span>
              uptime{" "}
              {summary?.uptime
                ? `${Math.floor(summary.uptime / 3600)}h ${Math.floor((summary.uptime % 3600) / 60)}m`
                : "—"}
            </span>
          </div>
        </header>

        {/* Page content */}
        <div className="flex-1 overflow-y-auto">
          {children}
        </div>
      </main>
    </div>
  );
}
