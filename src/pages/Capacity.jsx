import React, { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { PageHeader } from "@/pages/Dashboard";
import { portUtilization, cableTypeLabel } from "@/lib/cabling";
import { Gauge, Server, Cable, TrendingUp, AlertTriangle } from "lucide-react";

export default function Capacity() {
  const { data, isLoading } = useQuery({
    queryKey: ["capacity-page"],
    queryFn: async () => {
      const [racks, panels, ports] = await Promise.all([
        base44.entities.Rack.list(),
        base44.entities.Panel.list(),
        base44.entities.Port.list(1000),
      ]);
      return { racks, panels, ports };
    },
  });

  const rackStats = useMemo(() => {
    if (!data) return [];
    return data.racks.map((rack) => {
      const rackPanels = data.panels.filter((p) => p.rack_id === rack.id);
      const panelIds = rackPanels.map((p) => p.id);
      const rackPorts = data.ports.filter((p) => panelIds.includes(p.panel_id));
      const util = portUtilization(rackPorts);
      return { rack, panels: rackPanels, ports: rackPorts, util };
    }).sort((a, b) => b.util.pct - a.util.pct);
  }, [data]);

  const panelStats = useMemo(() => {
    if (!data) return [];
    return data.panels.map((panel) => {
      const panelPorts = data.ports.filter((p) => p.panel_id === panel.id);
      return { panel, util: portUtilization(panelPorts) };
    }).sort((a, b) => b.util.pct - a.util.pct);
  }, [data]);

  const overall = useMemo(() => portUtilization(data?.ports || []), [data]);

  if (isLoading) return <div className="h-8 w-48 bg-muted/40 rounded animate-pulse" />;

  return (
    <div className="space-y-6">
      <PageHeader title="Capacity Planning" subtitle="Port utilization and available capacity across the floor" />

      {/* Overall gauge */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="tech-card-glow rounded-xl p-6">
          <div className="flex items-center gap-2 text-[11px] mono text-accent uppercase tracking-widest mb-3">
            <Gauge className="w-4 h-4" /> Overall Utilization
          </div>
          <div className="text-4xl mono font-bold">{overall.pct}%</div>
          <div className="text-sm text-muted-foreground mt-1">{overall.used + overall.reserved} of {overall.total} ports in use</div>
          <Bar util={overall} className="mt-4" />
        </div>
        <StatCard icon={Server} label="Total Racks" value={data?.racks.length} />
        <StatCard icon={Cable} label="Total Panels" value={data?.panels.length} />
        <StatCard icon={TrendingUp} label="Available Ports" value={overall.available} accent="text-emerald-400" />
      </div>

      {/* Rack utilization */}
      <div className="tech-card rounded-xl p-6">
        <h3 className="text-sm font-semibold mb-4">Rack Utilization</h3>
        <div className="space-y-3">
          {rackStats.length ? rackStats.map(({ rack, util, panels }) => (
            <div key={rack.id} className="flex items-center gap-4">
              <div className="mono text-sm font-medium w-24 shrink-0">{rack.rack_code}</div>
              <div className="text-xs text-muted-foreground w-24 shrink-0">{panels.length} panels</div>
              <Bar util={util} className="flex-1" />
              <div className="mono text-sm w-24 text-right shrink-0">
                <span className={util.pct >= 85 ? "text-red-400" : util.pct >= 60 ? "text-amber-400" : "text-emerald-400"}>
                  {util.pct}%
                </span>
                <span className="text-muted-foreground text-[11px]"> · {util.available} free</span>
              </div>
            </div>
          )) : <p className="text-sm text-muted-foreground">No racks configured.</p>}
        </div>
      </div>

      {/* Panel breakdown */}
      <div className="tech-card rounded-xl p-6">
        <h3 className="text-sm font-semibold mb-4">Panel Capacity Breakdown</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {panelStats.length ? panelStats.map(({ panel, util }) => (
            <div key={panel.id} className="rounded-lg border border-border bg-muted/10 p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="mono text-xs font-medium">{panel.panel_code}</span>
                <span className="text-[10px] mono text-muted-foreground uppercase">{cableTypeLabel(panel.type)}</span>
              </div>
              <Bar util={util} />
              <div className="flex items-center justify-between mt-2 text-[11px] mono">
                <span className="text-muted-foreground">{util.available}/{util.total} free</span>
                {util.available < 4 && util.total > 0 && (
                  <span className="flex items-center gap-1 text-amber-400">
                    <AlertTriangle className="w-3 h-3" /> Low
                  </span>
                )}
              </div>
            </div>
          )) : <p className="text-sm text-muted-foreground col-span-full">No panels configured.</p>}
        </div>
      </div>
    </div>
  );
}

function Bar({ util, className }) {
  const total = util.total || 1;
  const used = (util.used / total) * 100;
  const reserved = (util.reserved / total) * 100;
  const faulty = (util.faulty / total) * 100;
  return (
    <div className={`h-2.5 rounded-full bg-muted/40 overflow-hidden flex ${className || ""}`}>
      <div className="bg-blue-500" style={{ width: `${used}%` }} />
      <div className="bg-amber-500" style={{ width: `${reserved}%` }} />
      <div className="bg-red-500" style={{ width: `${faulty}%` }} />
    </div>
  );
}

function StatCard({ icon: Icon, label, value, accent = "text-accent" }) {
  return (
    <div className="tech-card rounded-xl p-5">
      <div className={`w-9 h-9 rounded-lg bg-muted/40 flex items-center justify-center mb-3 ${accent}`}>
        <Icon className="w-4 h-4" />
      </div>
      <div className="text-2xl mono font-bold">{value}</div>
      <div className="text-[11px] mono text-muted-foreground uppercase tracking-wider mt-1">{label}</div>
    </div>
  );
}