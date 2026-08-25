import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { PageHeader } from "@/pages/Dashboard";
import { portUtilization, StatusBadge, EnvBadge, ENVIRONMENTS, CABLE_TYPES, CableTypeBadge, parseEndpoint } from "@/lib/cabling";
import { Plus, Server, ChevronDown, ChevronRight, Trash2, Cable, Cpu, Layers, FileSpreadsheet, Download } from "lucide-react";
import BulkPortStatusDialog from "@/components/BulkPortStatusDialog";
import ImportMappingDialog from "@/components/ImportMappingDialog";
import PortDetailDialog from "@/components/PortDetailDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";
import VersionHistoryDialog from "@/components/VersionHistoryDialog";
import { recordVersion } from "@/lib/versioning";
import { History } from "lucide-react";

// Numeric sort key for a U-position string (first number found). -1 if none.
const ruSortKey = (ru) => {
  const m = String(ru || "").match(/\d+/);
  return m ? parseInt(m[0], 10) : -1;
};

// Collect the interfaces assigned to a device hostname from connection requests.
const deviceIfaces = (requests, hostname) => {
  const out = [];
  for (const req of (requests || [])) {
    if (req.status === "cancelled") continue;
    const a = parseEndpoint(req.a_end_description);
    const b = parseEndpoint(req.b_end_description);
    if (a.host === hostname) out.push({ req, iface: a.iface, end: "A", other: b });
    if (b.host === hostname) out.push({ req, iface: b.iface, end: "B", other: a });
  }
  return out;
};

const REQ_STATUS_COLORS = {
  completed: "bg-emerald-500/15 border-emerald-500/30 text-emerald-300",
  in_progress: "bg-blue-500/15 border-blue-500/30 text-blue-300",
  approved: "bg-accent/15 border-accent/30 text-accent",
  designed: "bg-violet-500/15 border-violet-500/30 text-violet-300",
  new: "bg-amber-500/15 border-amber-500/30 text-amber-300",
  waiting_for_port: "bg-muted/40 border-border text-muted-foreground",
  cancelled: "bg-red-500/15 border-red-500/30 text-red-300",
};
const reqStatusColor = (s) => REQ_STATUS_COLORS[s] || "bg-muted/40 border-border text-muted-foreground";

// Brief inter-rack connection summary for a panel's ports, e.g. "P01-48: to X13".
const panelSummary = (panelPorts, portToRack) => {
  const conns = panelPorts
    .map((p) => ({ n: p.port_number, dest: portToRack[p.id] }))
    .filter((c) => c.dest)
    .sort((a, b) => a.n - b.n);
  if (!conns.length) return "";
  const runs = [];
  let cur = { start: conns[0].n, end: conns[0].n, dest: conns[0].dest };
  for (let i = 1; i < conns.length; i++) {
    const c = conns[i];
    if (c.dest === cur.dest && c.n === cur.end + 1) cur.end = c.n;
    else { runs.push(cur); cur = { start: c.n, end: c.n, dest: c.dest }; }
  }
  runs.push(cur);
  return runs.map((r) => `P${String(r.start).padStart(2, "0")}-${String(r.end).padStart(2, "0")}: to ${r.dest}`).join(" · ");
};

export default function Racks() {
  const [expanded, setExpanded] = useState(null);
  const [addRackOpen, setAddRackOpen] = useState(false);
  const [addPanelFor, setAddPanelFor] = useState(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [envFilter, setEnvFilter] = useState("all");
  const [selectedPort, setSelectedPort] = useState(null);
  const [selectedIface, setSelectedIface] = useState(null);
  const [historyFor, setHistoryFor] = useState(null);
  const qc = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ["racks-page"],
    queryFn: async () => {
      // Paginate every entity with a stable (no-sort) order AND client-side id
      // dedup. The previous Port.list(2000, 2000, skip) passed a number as the
      // sort argument and deduped nothing, so overlapping skip-pages injected the
      // same port record multiple times — which is why every port number
      // rendered twice in the grid (the DB itself had no duplicates).
      const fetchAllStable = async (entity, size = 2000) => {
        const out = [];
        const seen = new Set();
        let skip = 0;
        while (true) {
          const batch = await entity.list(null, size, skip);
          for (const it of batch) {
            if (!seen.has(it.id)) { seen.add(it.id); out.push(it); }
          }
          if (batch.length < size) break;
          skip += size;
          if (skip > 40000) break;
        }
        return out;
      };
      const [racks, panels, ports, devices, requests, connections] = await Promise.all([
        fetchAllStable(base44.entities.Rack, 1000),
        fetchAllStable(base44.entities.Panel, 1000),
        fetchAllStable(base44.entities.Port, 2000),
        fetchAllStable(base44.entities.Device, 2000),
        fetchAllStable(base44.entities.CablingRequest, 2000),
        fetchAllStable(base44.entities.Connection, 2000),
      ]);
      return { racks, panels, ports, devices, requests, connections };
    },
  });

  const refresh = () => qc.invalidateQueries(["racks-page"]);

  const exportMapping = async () => {
    setExporting(true);
    try {
      const res = await base44.functions.invoke("exportPortMapping", {});
      const data = res.data || res;
      if (data?.error) throw new Error(data.error);
      const binary = atob(data.file);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = data.filename || "port-mapping.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast({ title: "Export ready", description: `${data.count ?? 0} connections exported` });
    } catch (err) {
      toast({ title: "Export failed", description: err.message, variant: "destructive" });
    } finally {
      setExporting(false);
    }
  };

  const createRack = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const rack_code = fd.get("rack_code")?.trim();
    if (!rack_code) return;
    try {
      await base44.entities.Rack.create({
        rack_code,
        environment: fd.get("environment") || "PRD",
        data_center: fd.get("data_center") || "",
        data_hall: fd.get("data_hall") || "",
        cage: fd.get("cage") || "",
        row: fd.get("row") || "",
        position: fd.get("position") || "",
        location: fd.get("data_center") || "Floor 1",
        description: fd.get("description") || "",
      });
      toast({ title: "Rack created" });
      setAddRackOpen(false);
      refresh();
    } catch (err) { toast({ title: "Error", description: err.message, variant: "destructive" }); }
  };

  const createPanel = async (e, rackId) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const panel_code = fd.get("panel_code")?.trim();
    if (!panel_code) return;
    const port_count = Number(fd.get("port_count") || 24);
    try {
      const panel = await base44.entities.Panel.create({
        panel_code,
        rack_id: rackId,
        name: fd.get("name") || panel_code,
        type: fd.get("type") || "mm_fiber",
        side: fd.get("side") || "front",
        port_count,
        u_position: fd.get("u_position") || "",
      });
      await recordVersion("Panel", panel);
      // Auto-generate ports
      const ports = Array.from({ length: port_count }, (_, i) => ({
        panel_id: panel.id,
        port_number: i + 1,
        status: "available",
      }));
      await base44.entities.Port.bulkCreate(ports);
      toast({ title: "Panel created", description: `${port_count} ports initialized` });
      setAddPanelFor(null);
      refresh();
    } catch (err) { toast({ title: "Error", description: err.message, variant: "destructive" }); }
  };

  const deleteRack = async (rack) => {
    const rackPanels = (data?.panels || []).filter((p) => p.rack_id === rack.id);
    const panelIds = rackPanels.map((p) => p.id);
    const rackPorts = (data?.ports || []).filter((p) => panelIds.includes(p.panel_id));
    try {
      if (rackPorts.length) await base44.entities.Port.deleteMany({ panel_id: { $in: panelIds } });
      if (rackPanels.length) await base44.entities.Panel.deleteMany({ rack_id: rack.id });
      await base44.entities.Rack.delete(rack.id);
      toast({ title: "Rack deleted" });
      refresh();
    } catch (err) { toast({ title: "Error", description: err.message, variant: "destructive" }); }
  };

  const deletePanel = async (panel) => {
    try {
      await base44.entities.Port.deleteMany({ panel_id: panel.id });
      await base44.entities.Panel.delete(panel.id);
      toast({ title: "Panel deleted" });
      refresh();
    } catch (err) { toast({ title: "Error", description: err.message, variant: "destructive" }); }
  };

  const bulkUpdatePorts = async (portIds, newStatus) => {
    setBulkBusy(true);
    try {
      const updates = portIds.map((id) => ({ id, status: newStatus }));
      await base44.entities.Port.bulkUpdate(updates);
      toast({ title: "Ports updated", description: `${portIds.length} port(s) set to ${newStatus}` });
      refresh();
    } catch (err) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setBulkBusy(false);
    }
  };

  if (isLoading) return <div className="h-8 w-48 bg-muted/40 rounded animate-pulse" />;

  const { racks, panels, ports, devices, requests, connections } = data;

  // Port → destination rack_code map (inter-rack connections) for panel summaries.
  const portById = {}; ports.forEach((p) => { portById[p.id] = p; });
  const panelById = {}; panels.forEach((p) => { panelById[p.id] = p; });
  const rackById = {}; racks.forEach((r) => { rackById[r.id] = r; });
  const portToRack = {};
  (connections || []).forEach((c) => {
    const fp = portById[c.from_port_id], tp = portById[c.to_port_id];
    if (!fp || !tp) return;
    const fPanel = panelById[fp.panel_id], tPanel = panelById[tp.panel_id];
    const fRack = fPanel && rackById[fPanel.rack_id]?.rack_code;
    const tRack = tPanel && rackById[tPanel.rack_id]?.rack_code;
    if (fRack && tRack && fRack !== tRack) {
      portToRack[c.from_port_id] = tRack;
      portToRack[c.to_port_id] = fRack;
    }
  });
  const visibleRacks = (envFilter === "all" ? racks : racks.filter((r) => r.environment === envFilter))
    .slice().sort((a, b) => {
      const ea = a.environment || "";
      const eb = b.environment || "";
      if (ea !== eb) return ea.localeCompare(eb);
      return (a.rack_code || "").localeCompare(b.rack_code || "", undefined, { numeric: true, sensitivity: "base" });
    });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Racks Layout"
        subtitle="Physical infrastructure inventory"
        action={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>
              <FileSpreadsheet className="w-4 h-4 mr-1" /> Import Mapping
            </Button>
            <Button size="sm" variant="outline" onClick={exportMapping} disabled={exporting}>
              <Download className="w-4 h-4 mr-1" /> {exporting ? "Exporting…" : "Export Mapping"}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setBulkOpen(true)} disabled={bulkBusy}>
              <Layers className="w-4 h-4 mr-1" /> Bulk Edit Ports
            </Button>
            <Dialog open={addRackOpen} onOpenChange={setAddRackOpen}>
              <DialogTrigger asChild>
                <Button size="sm" className="bg-accent text-accent-foreground hover:bg-accent/90">
                  <Plus className="w-4 h-4 mr-1" /> Add Rack
                </Button>
              </DialogTrigger>
              <DialogContent className="bg-card border-border">
                <DialogHeader>
                  <DialogTitle>New Rack</DialogTitle>
                </DialogHeader>
                <form onSubmit={createRack} className="space-y-3">
                  <Field label="Rack Code *"><Input name="rack_code" placeholder="R-A01" className="mono" required /></Field>
                  <Field label="Environment *">
                    <select name="environment" className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono" defaultValue="PRD">
                      {ENVIRONMENTS.map((e) => <option key={e} value={e}>{e}</option>)}
                    </select>
                  </Field>
                  <Field label="Data Center"><Input name="data_center" placeholder="HKG1" className="mono" /></Field>
                  <Field label="Data Hall"><Input name="data_hall" placeholder="Hall-A" className="mono" /></Field>
                  <Field label="Cage"><Input name="cage" placeholder="Cage-1" className="mono" /></Field>
                  <Field label="Row"><Input name="row" placeholder="A" className="mono" /></Field>
                  <Field label="Position"><Input name="position" placeholder="01" className="mono" /></Field>
                  <Field label="Description"><Input name="description" placeholder="Edge switch row" /></Field>
                  <DialogFooter>
                    <Button type="submit">Create Rack</Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          </div>
        }
      />

      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[11px] mono text-muted-foreground uppercase tracking-wider">Environment</span>
        <div className="flex gap-1 bg-muted/30 rounded-lg p-1">
          {["all", ...ENVIRONMENTS].map((f) => (
            <button
              key={f}
              onClick={() => setEnvFilter(f)}
              className={`px-3 py-1.5 rounded-md text-xs mono uppercase tracking-wider transition-colors ${
                envFilter === f ? "bg-accent/15 text-accent" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        {visibleRacks.length ? visibleRacks.map((rack) => {
          const rackPanels = panels.filter((p) => p.rack_id === rack.id)
            .slice().sort((a, b) => ruSortKey(b.u_position) - ruSortKey(a.u_position));
          const rackDevices = (devices || []).filter((d) => d.rack_id === rack.id)
            .slice().sort((a, b) => ruSortKey(b.ru) - ruSortKey(a.ru));
          const rackPortIds = rackPanels.flatMap((p) => ports.filter((po) => po.panel_id === p.id).map((po) => po.id));
          const rackPorts = ports.filter((po) => rackPortIds.includes(po.id));
          const util = portUtilization(rackPorts);
          const isOpen = expanded === rack.id;
          // Mixed list of panels + devices, sorted by U descending.
          const rackItems = [
            ...rackPanels.map((p) => ({ kind: "panel", u: ruSortKey(p.u_position), data: p })),
            ...rackDevices.map((d) => ({ kind: "device", u: ruSortKey(d.ru), data: d })),
          ].sort((a, b) => b.u - a.u);
          return (
            <div key={rack.id} className="tech-card rounded-xl overflow-hidden">
              <button
                onClick={() => setExpanded(isOpen ? null : rack.id)}
                className="w-full flex items-center gap-4 px-5 py-4 hover:bg-muted/30 transition-colors text-left"
              >
                {isOpen ? <ChevronDown className="w-4 h-4 text-muted-foreground" /> : <ChevronRight className="w-4 h-4 text-muted-foreground" />}
                <div className="w-10 h-10 rounded-lg bg-accent/10 border border-accent/20 flex items-center justify-center">
                  <Server className="w-4 h-4 text-accent" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-3">
                    {rack.environment && <EnvBadge environment={rack.environment} />}
                    <span className="mono font-semibold">{rack.rack_code}</span>
                    <span className="text-muted-foreground text-sm">·</span>
                    <span className="text-sm text-muted-foreground">{rack.row}{rack.position ? `-${rack.position}` : ""}</span>
                  </div>
                  <div className="text-[11px] mono text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
                    <span>{rackPanels.length} panels · {rackDevices.length} devices · {rackPorts.length} ports</span>
                    <span className="text-border">·</span>
                    <span className="truncate">{rack.full_name || [rack.data_center, rack.data_hall, rack.cage].filter(Boolean).join(" / ") || rack.location}</span>
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  <UtilBar util={util} />
                  <span className="mono text-sm text-muted-foreground">{util.pct}%</span>
                </div>
              </button>

              {isOpen && (
                <div className="border-t border-border px-5 py-4 space-y-3 bg-muted/10">
                  {rackItems.length ? rackItems.map((item) => {
                    if (item.kind === "panel") {
                      const panel = item.data;
                      const panelPorts = ports.filter((p) => p.panel_id === panel.id).sort((a, b) => a.port_number - b.port_number);
                      const putil = portUtilization(panelPorts);
                      const summary = panelSummary(panelPorts, portToRack);
                      return (
                        <div key={panel.id} className="rounded-lg border border-border bg-card/50 overflow-hidden">
                          <div className="flex items-center gap-3 px-4 py-2.5 border-b border-border">
                            <Cable className="w-3.5 h-3.5 text-muted-foreground" />
                            <span className="mono text-sm font-medium">{panel.panel_code}</span>
                            {panel.u_position && <span className="text-[10px] mono uppercase px-1.5 py-0.5 rounded bg-muted/40 border border-border text-muted-foreground">U {panel.u_position}</span>}
                            <span className="text-xs text-muted-foreground">{panel.name}</span>
                            <CableTypeBadge type={panel.type} />
                            <span className={`text-[10px] mono uppercase px-1.5 py-0.5 rounded ${panel.side === "rear" ? "bg-violet-500/15 text-violet-300 border border-violet-500/25" : "bg-sky-500/15 text-sky-300 border border-sky-500/25"}`}>{panel.side || "front"}</span>
                            <div className="flex-1" />
                            <span className="text-[11px] mono text-muted-foreground">{putil.available}/{putil.total} free</span>
                            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setHistoryFor(panel)} title="Version history">
                              <History className="w-3.5 h-3.5" />
                            </Button>
                            <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground hover:text-red-400" onClick={() => deletePanel(panel)}>
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                          {summary && (
                            <div className="px-4 py-1.5 text-[11px] mono text-muted-foreground border-b border-border/50 bg-muted/10">
                              {summary}
                            </div>
                          )}
                          <PortGrid ports={panelPorts} onPortClick={setSelectedPort} />
                        </div>
                      );
                    }
                    const d = item.data;
                    const ifaces = deviceIfaces(requests, d.hostname);
                    return (
                      <div key={d.id} className="rounded-lg border border-border bg-card/50 overflow-hidden">
                        <div className="flex items-center gap-3 px-4 py-2.5 border-b border-border">
                          <Cpu className="w-3.5 h-3.5 text-muted-foreground" />
                          <span className="mono text-sm font-medium">{d.hostname}</span>
                          <span className="text-[10px] mono uppercase px-1.5 py-0.5 rounded bg-muted/40 border border-border text-muted-foreground">{d.device_type}</span>
                          {d.ru && <span className="text-[10px] mono uppercase px-1.5 py-0.5 rounded bg-muted/40 border border-border text-muted-foreground">U {d.ru}</span>}
                          <span className="text-xs text-muted-foreground truncate">{[d.brand, d.model].filter(Boolean).join(" ")}</span>
                          <div className="flex-1" />
                          <span className="text-[11px] mono text-muted-foreground">{ifaces.length} interface(s)</span>
                        </div>
                        <DeviceInterfaceGrid ifaces={ifaces} onPick={setSelectedIface} />
                      </div>
                    );
                  }) : (
                    <p className="text-sm text-muted-foreground px-4 py-3">No panels or devices in this rack.</p>
                  )}

                  <AddPanelForm rack={rack} onSubmit={(e) => createPanel(e, rack.id)} open={addPanelFor === rack.id} setOpen={(o) => setAddPanelFor(o ? rack.id : null)} />
                  <div className="flex justify-between">
                    <Button size="sm" variant="outline" onClick={() => setAddPanelFor(rack.id)}>
                      <Plus className="w-3.5 h-3.5 mr-1" /> Add Panel
                    </Button>
                    <Button size="sm" variant="ghost" className="text-red-400 hover:text-red-300" onClick={() => deleteRack(rack)}>
                      <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete Rack
                    </Button>
                  </div>
                </div>
              )}
            </div>
          );
        }) : (
          <div className="tech-card rounded-xl p-12 text-center text-muted-foreground">
            <Server className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="text-sm">No racks yet. Add your first rack to get started.</p>
          </div>
        )}
      </div>

      <ImportMappingDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onDone={(r) => {
          toast({ title: "Mapping imported", description: `${r?.connectionsCreated || 0} connections · ${r?.portsCreated || 0} ports · ${r?.racksCreated || 0} racks` });
          qc.invalidateQueries(["racks-page"]);
          qc.invalidateQueries(["capacity-page"]);
          qc.invalidateQueries(["dashboard"]);
        }}
      />

      <BulkPortStatusDialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        racks={racks}
        panels={panels}
        ports={ports}
        onApply={bulkUpdatePorts}
      />

      <VersionHistoryDialog
        entityType="Panel"
        recordId={historyFor?.id}
        current={historyFor}
        open={!!historyFor}
        onOpenChange={(o) => !o && setHistoryFor(null)}
        onRestored={refresh}
      />

      <PortDetailDialog
        port={selectedPort}
        panels={panels}
        racks={racks}
        ports={ports}
        onClose={() => setSelectedPort(null)}
      />

      <Dialog open={!!selectedIface} onOpenChange={(o) => !o && setSelectedIface(null)}>
        <DialogContent className="bg-card border-border">
          <DialogHeader>
            <DialogTitle>Device Interface</DialogTitle>
          </DialogHeader>
          {selectedIface && (
            <div className="space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Connection ID</span>
                <span className="mono">{selectedIface.req?.request_number || "—"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">End</span>
                <span className="mono">{selectedIface.end}-End</span>
              </div>
              <div className="rounded-lg border border-border bg-muted/20 p-3">
                <div className="text-[11px] mono text-muted-foreground uppercase tracking-wider mb-1">{selectedIface.end}-End Label</div>
                <pre className="mono text-xs whitespace-pre-wrap text-foreground">
                  {(selectedIface.end === "A" ? selectedIface.req?.a_end_label : selectedIface.req?.b_end_label) || "No label generated yet"}
                </pre>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PortGrid({ ports, onPortClick }) {
  return (
    <div className="p-3 grid gap-1" style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
      {ports.map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={() => onPortClick?.(p)}
          title={`Port ${p.port_number} — ${p.status} (click for details)`}
          className={`h-7 rounded text-[9px] mono flex items-center justify-center border cursor-pointer hover:ring-1 hover:ring-accent/60 transition ${
            p.status === "available" ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400" :
            p.status === "used" ? "bg-blue-500/15 border-blue-500/25 text-blue-400" :
            p.status === "reserved" ? "bg-amber-500/15 border-amber-500/25 text-amber-400" :
            "bg-red-500/15 border-red-500/25 text-red-400"
          }`}
        >
          {String(p.port_number).padStart(2, "0")}
        </button>
      ))}
    </div>
  );
}

function DeviceInterfaceGrid({ ifaces, onPick }) {
  if (!ifaces || !ifaces.length) {
    return <div className="px-4 py-3 text-sm text-muted-foreground">No interfaces assigned via connection requests.</div>;
  }
  const sorted = [...ifaces].sort((a, b) => {
    if (a.end !== b.end) return a.end === "A" ? -1 : 1;
    return (a.iface || "").localeCompare(b.iface || "", undefined, { numeric: true, sensitivity: "base" });
  });
  return (
    <div className="p-3 flex flex-wrap gap-1.5">
      {sorted.map((it, i) => (
        <button
          key={(it.req && it.req.id) || i}
          type="button"
          onClick={() => onPick(it)}
          title={`${it.req?.request_number || ""} (${it.end}-End) → ${it.other?.host || ""} ${it.other?.iface || ""} · ${it.req?.status || ""}`}
          className={`px-2 py-1 rounded text-[11px] mono border cursor-pointer hover:ring-1 hover:ring-accent/60 transition ${reqStatusColor(it.req?.status)}`}
        >
          {it.iface || "—"}
        </button>
      ))}
    </div>
  );
}

function UtilBar({ util }) {
  const segments = [
    { w: util.used, color: "bg-blue-500" },
    { w: util.reserved, color: "bg-amber-500" },
    { w: util.faulty, color: "bg-red-500" },
  ];
  return (
    <div className="w-28 h-2 rounded-full bg-muted/40 overflow-hidden flex">
      {segments.map((s, i) => s.w > 0 && (
        <div key={i} className={s.color} style={{ width: `${(s.w / util.total) * 100}%` }} />
      ))}
    </div>
  );
}

function AddPanelForm({ onSubmit, open, setOpen }) {
  if (!open) return null;
  return (
    <form onSubmit={onSubmit} className="rounded-lg border border-accent/20 bg-accent/5 p-4 space-y-3">
      <div className="text-xs mono text-accent uppercase tracking-wider">New Panel</div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Field label="Panel Code *"><Input name="panel_code" placeholder="PP-A01-01" className="mono" required /></Field>
        <Field label="Name"><Input name="name" placeholder="Fiber Patch Panel" /></Field>
        <Field label="Type">
          <select name="type" className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono" defaultValue="mm_fiber">
            {CABLE_TYPES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </Field>
        <Field label="Side">
          <select name="side" className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono" defaultValue="front">
            <option value="front">front</option>
            <option value="rear">rear</option>
          </select>
        </Field>
        <Field label="Port Count"><Input name="port_count" type="number" defaultValue="24" className="mono" /></Field>
        <Field label="U Position"><Input name="u_position" placeholder="20-22" className="mono" /></Field>
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm">Create Panel & Ports</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </form>
  );
}

function Field({ label, children }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-[11px] mono text-muted-foreground uppercase tracking-wider">{label}</Label>
      {children}
    </div>
  );
}