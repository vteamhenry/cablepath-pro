import React, { useState } from "react";
import { Outlet, NavLink } from "react-router-dom";
import {
  LayoutDashboard, Server, Cable, Gauge, Map as MapIcon,
  Network, ChevronRight, Menu, X, Cpu, Copy
} from "lucide-react";

const navItems = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/racks", label: "Racks Layout", icon: Server },
  { to: "/rack-map", label: "Rack Map", icon: MapIcon },
  { to: "/requests", label: "Connection Requests", icon: Cable },
  { to: "/capacity", label: "Capacity", icon: Gauge },
  { to: "/devices", label: "Devices", icon: Cpu },
  { to: "/duplicate-ports", label: "Duplicate Ports", icon: Copy },
];

export default function Layout() {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Mobile top bar */}
      <header className="lg:hidden sticky top-0 z-30 flex items-center justify-between px-4 h-14 border-b border-border bg-sidebar/70 backdrop-blur-xl">
        <div className="flex items-center gap-2.5">
          <div className="relative w-8 h-8 rounded-lg bg-accent/10 border border-accent/30 flex items-center justify-center">
            <Network className="w-4 h-4 text-accent" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight leading-none">CableTrace</div>
            <div className="text-[9px] mono text-muted-foreground tracking-widest mt-0.5">PRO / v1.0</div>
          </div>
        </div>
        <button
          onClick={() => setMobileOpen(true)}
          className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-border bg-muted/40 text-foreground"
          aria-label="Open navigation"
        >
          <Menu className="w-5 h-5" />
        </button>
      </header>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
          <aside className="absolute left-0 top-0 h-full w-72 max-w-[82vw] border-r border-border bg-sidebar/95 backdrop-blur-xl flex flex-col animate-in slide-in-from-left">
            <div className="flex items-center justify-between px-5 py-4 border-b border-border">
              <div className="flex items-center gap-3">
                <div className="relative w-9 h-9 rounded-lg bg-accent/10 border border-accent/30 flex items-center justify-center tech-card-glow">
                  <Network className="w-4 h-4 text-accent" />
                </div>
                <div>
                  <div className="text-sm font-semibold tracking-tight">CableTrace</div>
                  <div className="text-[10px] mono text-muted-foreground tracking-widest">PRO / v1.0</div>
                </div>
              </div>
              <button
                onClick={() => setMobileOpen(false)}
                className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-border bg-muted/40"
                aria-label="Close navigation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <SidebarContent onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}

      {/* Desktop layout */}
      <div className="lg:flex min-h-screen">
        <aside className="hidden lg:flex w-64 shrink-0 border-r border-border bg-sidebar/60 backdrop-blur-xl flex-col h-screen sticky top-0">
          <SidebarContent />
        </aside>

        {/* Main */}
        <main className="flex-1 min-w-0">
          <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 py-6 lg:py-8">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}

function SidebarContent({ onNavigate }) {
  return (
    <>
      <div className="px-6 py-6 border-b border-border hidden lg:block">
        <div className="flex items-center gap-3">
          <div className="relative w-10 h-10 rounded-lg bg-accent/10 border border-accent/30 flex items-center justify-center tech-card-glow">
            <Network className="w-5 h-5 text-accent" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight">CableTrace</div>
            <div className="text-[10px] mono text-muted-foreground tracking-widest">PRO / v1.0</div>
          </div>
        </div>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={onNavigate}
              className={({ isActive }) =>
                `group flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all ${
                  isActive
                    ? "bg-accent/10 text-accent border border-accent/20"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50 border border-transparent"
                }`
              }
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="flex-1">{item.label}</span>
              <ChevronRight className="w-3 h-3 opacity-0 group-hover:opacity-40 transition-opacity" />
            </NavLink>
          );
        })}
      </nav>

      <div className="px-4 py-4 border-t border-border">
        <div className="flex items-center gap-2 px-1 text-[10px] mono text-muted-foreground">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          SYSTEM ONLINE
        </div>
      </div>
    </>
  );
}