import React, { useState, useMemo } from "react";
import { Layers, Loader2, CheckSquare, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";

const PORT_STATUSES = ["available", "reserved", "used", "faulty"];
const STATUS_STYLES = {
  available: "bg-emerald-500/10 border-emerald-500/20 text-emerald-400",
  used: "bg-blue-500/15 border-blue-500/25 text-blue-400",
  reserved: "bg-amber-500/15 border-amber-500/25 text-amber-400",
  faulty: "bg-red-500/15 border-red-500/25 text-red-400",
};

export default function BulkPortStatusDialog({
  open, onOpenChange, racks, panels, ports, onApply,
}) {
  const [rackFilter, setRackFilter] = useState("all");
  const [panelFilter, setPanelFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selected, setSelected] = useState([]);
  const [newStatus, setNewStatus] = useState("available");
  const [applying, setApplying] = useState(false);

  const panelMap = useMemo(() => {
    const m = {}; (panels || []).forEach((p) => (m[p.id] = p)); return m;
  }, [panels]);

  const filteredPanels = useMemo(() => {
    if (!panels) return [];
    return panels.filter((p) => {
      if (rackFilter !== "all" && p.rack_id !== rackFilter) return false;
      return true;
    });
  }, [panels, rackFilter]);

  const filteredPorts = useMemo(() => {
    if (!ports) return [];
    const panelIds = new Set(filteredPanels.map((p) => p.id));
    return ports
      .filter((p) => panelIds.has(p.panel_id))
      .filter((p) => statusFilter === "all" || p.status === statusFilter)
      .sort((a, b) => {
        const pa = panelMap[a.panel_id]?.panel_code || "";
        const pb = panelMap[b.panel_id]?.panel_code || "";
        return pa.localeCompare(pb) || a.port_number - b.port_number;
      });
  }, [ports, filteredPanels, statusFilter, panelMap]);

  const selectedSet = new Set(selected);

  const toggle = (id) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const selectAll = () => setSelected(filteredPorts.map((p) => p.id));
  const selectNone = () => setSelected([]);
  const invert = () =>
    setSelected(filteredPorts.filter((p) => !selectedSet.has(p.id)).map((p) => p.id));

  const reset = () => { setSelected([]); setRackFilter("all"); setPanelFilter("all"); setStatusFilter("all"); setNewStatus("available"); };

  const apply = async () => {
    if (!selected.length) return;
    setApplying(true);
    try {
      await onApply(selected, newStatus);
      reset();
      onOpenChange(false);
    } finally {
      setApplying(false);
    }
  };

  const grouped = useMemo(() => {
    const g = {};
    filteredPorts.forEach((p) => {
      const code = panelMap[p.panel_id]?.panel_code || "?";
      (g[code] ||= []).push(p);
    });
    return g;
  }, [filteredPorts, panelMap]);

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset(); }}>
      <DialogContent className="bg-card border-border max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-accent" /> Bulk Port Status Update
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Select ports across panels and update their status in one operation.
          </DialogDescription>
        </DialogHeader>

        {/* Filters */}
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="text-[11px] mono text-muted-foreground uppercase tracking-wider block mb-1">Rack</label>
            <select value={rackFilter} onChange={(e) => { setRackFilter(e.target.value); setPanelFilter("all"); }} className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono">
              <option value="all">All Racks</option>
              {(racks || []).map((r) => <option key={r.id} value={r.id}>{r.rack_code}</option>)}
            </select>
          </div>
          <div>
            <label className="text-[11px] mono text-muted-foreground uppercase tracking-wider block mb-1">Panel</label>
            <select value={panelFilter} onChange={(e) => setPanelFilter(e.target.value)} className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono">
              <option value="all">All Panels</option>
              {filteredPanels.map((p) => <option key={p.id} value={p.id}>{p.panel_code}</option>)}
            </select>
          </div>
          <div>
            <label className="text-[11px] mono text-muted-foreground uppercase tracking-wider block mb-1">Current Status</label>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono">
              <option value="all">Any</option>
              {PORT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        </div>

        {/* Selection controls */}
        <div className="flex items-center gap-2 text-xs flex-wrap">
          <Button size="sm" variant="outline" onClick={selectAll}><CheckSquare className="w-3 h-3 mr-1" /> All</Button>
          <Button size="sm" variant="outline" onClick={selectNone}><Square className="w-3 h-3 mr-1" /> None</Button>
          <Button size="sm" variant="outline" onClick={invert}>Invert</Button>
          <span className="mono text-muted-foreground ml-auto">{selected.length} / {filteredPorts.length} selected</span>
        </div>

        {/* Port grid */}
        <div className="max-h-72 overflow-y-auto space-y-3 rounded-lg border border-border p-3 bg-muted/5">
          {Object.keys(grouped).length ? Object.entries(grouped).map(([code, panelPorts]) => {
            const panelAllSelected = panelPorts.every((p) => selectedSet.has(p.id));
            return (
              <div key={code}>
                <label className="flex items-center gap-2 mb-1.5 cursor-pointer">
                  <input type="checkbox" checked={panelAllSelected} onChange={() => panelPorts.forEach((p) => { if (panelAllSelected) toggle(p.id); else if (!selectedSet.has(p.id)) toggle(p.id); })} className="accent-accent" />
                  <span className="mono text-xs text-muted-foreground uppercase tracking-wider">{code} · {panelPorts.length}</span>
                </label>
                <div className="grid grid-cols-12 sm:grid-cols-16 md:grid-cols-20 gap-1 pl-5">
                  {panelPorts.map((p) => {
                    const on = selectedSet.has(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => toggle(p.id)}
                        title={`Port ${p.port_number} — ${p.status}`}
                        className={`aspect-square rounded text-[9px] mono flex items-center justify-center border transition-all ${STATUS_STYLES[p.status]} ${on ? "ring-2 ring-accent ring-offset-1 ring-offset-card scale-95" : "opacity-70 hover:opacity-100"}`}
                      >
                        {String(p.port_number).padStart(2, "0")}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          }) : (
            <div className="text-center py-8 text-muted-foreground text-sm">No ports match these filters.</div>
          )}
        </div>

        {/* New status + apply */}
        <div className="flex items-center gap-3 pt-2">
          <div>
            <label className="text-[11px] mono text-muted-foreground uppercase tracking-wider block mb-1">Set Status To</label>
            <select value={newStatus} onChange={(e) => setNewStatus(e.target.value)} className="flex h-9 rounded-md border border-input bg-card px-3 text-sm mono">
              {PORT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={apply} disabled={applying || selected.length === 0} className="bg-accent text-accent-foreground hover:bg-accent/90">
            {applying ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Layers className="w-4 h-4 mr-1" />}
            Update {selected.length || ""} Port{selected.length === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}