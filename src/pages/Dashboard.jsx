import React from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { portUtilization, StatusBadge, EnvBadge, ENVIRONMENTS, cableTypeLabel } from "@/lib/cabling";
import { Server, Cable, ClipboardList, Boxes, ArrowUpRight, Gauge, Activity, Cpu } from "lucide-react";
import {
  PieChart, Pie, Cell, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
} from "recharts";

export default function Dashboard() {
  const { data, isLoading } = useQuery({
    queryKey: ["dashboard"],
    queryFn: async () => {
      const [racks, panels, ports, requests, workOrders, inventory] = await Promise.all([
        base44.entities.Rack.list(),
        base44.entities.Panel.list(),
        base44.entities.Port.list(500),
        base44.entities.CablingRequest.list("-created_date", 50),
        base44.entities.WorkOrder.list("-created_date", 50),
        base44.entities.InventoryItem.list(),
      ]);
      return { racks, panels, ports, requests, workOrders, inventory };
    },
  });

  if (isLoading) return <DashboardSkeleton />;

  const util = portUtilization(data?.ports || []);
  const pieData = [
    { name: "Available", value: util.available, color: "hsl(142 71% 45%)" },
    { name: "Used", value: util.used, color: "hsl(217 91% 60%)" },
    { name: "Reserved", value: util.reserved, color: "hsl(38 92% 50%)" },
    { name: "Faulty", value: util.faulty, color: "hsl(0 72% 51%)" },
  ].filter((d) => d.value > 0);

  const statusCounts = (data?.requests || []).reduce((acc, r) => {
    acc[r.status] = (acc[r.status] || 0) + 1; return acc;
  }, {});
  const statusBars = Object.entries(statusCounts).map(([status, count]) => ({ status, count }));

  const recentRequests = (data?.requests || []).slice(0, 6);
  const lowStock = (data?.inventory || []).filter((i) => i.quantity <= i.min_quantity);
  const activeWO = (data?.workOrders || []).filter((w) => w.status !== "completed");

  const envStats = ENVIRONMENTS.map((env) => {
    const envRackIds = new Set((data?.racks || []).filter((r) => r.environment === env).map((r) => r.id));
    const envPanelIds = new Set((data?.panels || []).filter((p) => envRackIds.has(p.rack_id)).map((p) => p.id));
    const envPorts = (data?.ports || []).filter((p) => envPanelIds.has(p.panel_id));
    const envUtil = portUtilization(envPorts);
    const envReqs = (data?.requests || []).filter((r) => r.environment === env);
    return { env, racks: envRackIds.size, util: envUtil, requests: envReqs.length };
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Operations Dashboard"
        subtitle="Multi-environment cabling overview"
      />

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard icon={Server} label="Racks" value={data?.racks.length} hint={`${data?.panels.length} panels`} accent="text-sky-400" />
        <KpiCard icon={Cable} label="Port Utilization" value={`${util.pct}%`} hint={`${util.available} of ${util.total} free`} accent="text-emerald-400" />
        <KpiCard icon={ClipboardList} label="Active Requests" value={statusCounts.new + statusCounts.designed + (statusCounts.approved || 0)} hint={`${statusCounts.completed || 0} completed`} accent="text-violet-400" />
        <KpiCard icon={Boxes} label="Work Orders" value={activeWO.length} hint={`${lowStock.length} low-stock items`} accent="text-amber-400" />
      </div>

      {/* Environment breakdown */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {envStats.map((s) => (
          <div key={s.env} className="tech-card rounded-xl p-5">
            <div className="flex items-center justify-between mb-3">
              <EnvBadge environment={s.env} />
              <span className="text-[10px] mono text-muted-foreground uppercase tracking-wider">{s.racks} racks · {s.requests} reqs</span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl mono font-bold">{s.util.pct}%</span>
              <span className="text-[11px] mono text-muted-foreground">{s.util.available}/{s.util.total} ports free</span>
            </div>
            <div className="mt-3 w-full h-1.5 rounded-full bg-muted/40 overflow-hidden">
              <div className="bg-accent h-full" style={{ width: `${s.util.pct}%` }} />
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Port utilization pie */}
        <div className="tech-card rounded-xl p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold">Port Status</h3>
            <Gauge className="w-4 h-4 text-muted-foreground" />
          </div>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={pieData} dataKey="value" nameKey="name" innerRadius={45} outerRadius={75} paddingAngle={3}>
                  {pieData.map((d, i) => <Cell key={i} fill={d.color} stroke="transparent" />)}
                </Pie>
                <Tooltip contentStyle={tooltipStyle} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="grid grid-cols-2 gap-2 mt-4">
            {pieData.map((d) => (
              <div key={d.name} className="flex items-center gap-2 text-xs">
                <span className="w-2.5 h-2.5 rounded-sm" style={{ background: d.color }} />
                <span className="text-muted-foreground flex-1">{d.name}</span>
                <span className="mono font-semibold">{d.value}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Request status bars */}
        <div className="tech-card rounded-xl p-6 lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold">Requests by Status</h3>
            <Activity className="w-4 h-4 text-muted-foreground" />
          </div>
          {statusBars.length ? (
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={statusBars}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(240 5% 16%)" vertical={false} />
                  <XAxis dataKey="status" tick={{ fill: "hsl(240 5% 65%)", fontSize: 11, fontFamily: "monospace" }} axisLine={{ stroke: "hsl(240 5% 16%)" }} tickLine={false} />
                  <YAxis tick={{ fill: "hsl(240 5% 65%)", fontSize: 11, fontFamily: "monospace" }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(240 4% 14% / 0.4)" }} />
                  <Bar dataKey="count" fill="hsl(217 91% 60%)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState icon={Cable} text="No requests yet" />
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recent requests */}
        <div className="tech-card rounded-xl p-6 lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold">Recent Connection Requests</h3>
            <Link to="/requests" className="text-xs mono text-accent hover:underline flex items-center gap-1">
              View all <ArrowUpRight className="w-3 h-3" />
            </Link>
          </div>
          <div className="space-y-2">
            {recentRequests.length ? recentRequests.map((r) => (
              <Link key={r.id} to={`/requests/${r.id}`} className="flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-muted/40 transition-colors group">
                <div className="mono text-xs text-muted-foreground w-24 sm:w-28 truncate shrink-0">{r.request_number}</div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm truncate">{r.request_number}</div>
                  <div className="text-[11px] mono text-muted-foreground uppercase">{cableTypeLabel(r.cable_type)} · {r.priority}</div>
                </div>
                <StatusBadge status={r.status} />
              </Link>
            )) : <EmptyState icon={Cable} text="No requests yet" />}
          </div>
        </div>

        {/* Low stock alerts */}
        <div className="tech-card rounded-xl p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold">Stock Alerts</h3>
            <Cpu className="w-4 h-4 text-muted-foreground" />
          </div>
          <div className="space-y-2">
            {lowStock.length ? lowStock.map((item) => (
              <div key={item.id} className="flex items-center justify-between px-3 py-2 rounded-lg bg-red-500/5 border border-red-500/15">
                <div className="min-w-0">
                  <div className="text-sm truncate">{item.name}</div>
                  <div className="text-[10px] mono text-muted-foreground">{item.sku}</div>
                </div>
                <div className="text-right shrink-0">
                  <div className="mono text-sm text-red-400">{item.quantity}</div>
                  <div className="text-[10px] mono text-muted-foreground">min {item.min_quantity}</div>
                </div>
              </div>
            )) : <EmptyState icon={Boxes} text="All stock levels healthy" />}
          </div>
        </div>
      </div>
    </div>
  );
}

const tooltipStyle = {
  backgroundColor: "hsl(240 6% 9%)",
  border: "1px solid hsl(240 5% 16%)",
  borderRadius: "8px",
  fontSize: "12px",
  fontFamily: "monospace",
  color: "hsl(240 5% 96%)",
};

function KpiCard({ icon: Icon, label, value, hint, accent }) {
  return (
    <div className="tech-card rounded-xl p-5 relative overflow-hidden">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-[10px] mono text-muted-foreground tracking-widest uppercase">{label}</div>
          <div className="text-2xl mono font-bold mt-1">{value}</div>
          <div className="text-[11px] text-muted-foreground mt-1">{hint}</div>
        </div>
        <div className={`w-9 h-9 rounded-lg bg-muted/40 flex items-center justify-center ${accent}`}>
          <Icon className="w-4 h-4" />
        </div>
      </div>
    </div>
  );
}

function EmptyState({ icon: Icon, text }) {
  return (
    <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
      <Icon className="w-8 h-8 mb-2 opacity-40" />
      <p className="text-xs">{text}</p>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <div className="h-8 w-64 bg-muted/40 rounded animate-pulse" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[...Array(4)].map((_, i) => <div key={i} className="h-28 tech-card rounded-xl animate-pulse" />)}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="h-64 tech-card rounded-xl animate-pulse" />
        <div className="h-64 tech-card rounded-xl animate-pulse lg:col-span-2" />
      </div>
    </div>
  );
}

export function PageHeader({ title, subtitle, action }) {
  return (
    <div className="flex items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="text-sm text-muted-foreground mt-1">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}