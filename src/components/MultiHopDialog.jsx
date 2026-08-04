import React, { useMemo } from "react";
import { Route, ArrowRight, Cable, Loader2, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { suggestIntermediates } from "@/lib/cabling";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";

export default function MultiHopDialog({
  open, onOpenChange, request, panels, racks, ports, connections, selected, setSelected, onDesign, designing,
}) {
  const rackMap = useMemo(() => {
    const m = {}; (racks || []).forEach((r) => (m[r.id] = r)); return m;
  }, [racks]);

  // Candidate intermediates ranked by how well their rack bridges A and B
  // via the installed mapping (score 3 = links to both ends).
  const candidates = useMemo(() => {
    if (!panels || !ports || !request) return [];
    return suggestIntermediates({ request, panels, ports, connections }).map((s) => ({
      ...s.panel,
      available: s.available,
      rack: rackMap[s.rackId],
      score: s.score,
      linksA: s.linksA,
      linksB: s.linksB,
    }));
  }, [panels, ports, request, connections, rackMap]);

  const autoFind = () => {
    if (!candidates.length) return;
    setSelected([candidates[0].id]);
  };

  const toggle = (panelId) => {
    setSelected((prev) =>
      prev.includes(panelId) ? prev.filter((x) => x !== panelId) : [...prev, panelId]
    );
  };

  const moveUp = (idx) => {
    if (idx === 0) return;
    setSelected((prev) => {
      const next = [...prev];
      [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
      return next;
    });
  };
  const moveDown = (idx) => {
    setSelected((prev) => {
      if (idx >= prev.length - 1) return prev;
      const next = [...prev];
      [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
      return next;
    });
  };

  const selectedPanels = selected.map((id) => candidates.find((c) => c.id === id)).filter(Boolean);
  const aRack = rackMap[request.a_end_rack_id];
  const bRack = rackMap[request.b_end_rack_id];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Route className="w-4 h-4 text-accent" /> Multi-Hop Path Design
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Route the cable through intermediate patch panels. Each panel uses two available ports (in + out) with a jumper between them.
          </DialogDescription>
        </DialogHeader>

        {/* Route preview */}
        <div className="rounded-lg border border-border bg-muted/10 p-4">
          <div className="flex items-center gap-2 flex-wrap text-sm mono">
            <span className="px-2 py-1 rounded bg-accent/10 border border-accent/20 text-accent">{aRack?.rack_code || "A"}</span>
            {selectedPanels.map((p) => (
              <React.Fragment key={p.id}>
                <ArrowRight className="w-3.5 h-3.5 text-muted-foreground" />
                <span className="px-2 py-1 rounded bg-muted/40 border border-border">{p.panel_code}</span>
              </React.Fragment>
            ))}
            <ArrowRight className="w-3.5 h-3.5 text-muted-foreground" />
            <span className="px-2 py-1 rounded bg-accent/10 border border-accent/20 text-accent">{bRack?.rack_code || "B"}</span>
          </div>
          <div className="text-[11px] mono text-muted-foreground mt-2">
            {selectedPanels.length + 1} hop{selectedPanels.length !== 0 ? "s" : ""} · {selectedPanels.length * 2 + (selectedPanels.length > 0 ? 2 : 0) - selectedPanels.length} ports reserved · {selectedPanels.length * 2 + 1} connections
          </div>
        </div>

        {/* Selected (ordered) */}
        {selectedPanels.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] mono text-muted-foreground uppercase tracking-wider">Route Order (drag sequence)</div>
            {selectedPanels.map((p, idx) => (
              <div key={p.id} className="flex items-center gap-2 rounded-md border border-accent/20 bg-accent/5 px-3 py-2">
                <span className="mono text-xs text-accent w-6">{idx + 1}.</span>
                <span className="mono text-sm flex-1">{p.panel_code}</span>
                <span className="text-[11px] mono text-muted-foreground">{p.rack?.rack_code} · {p.available} free</span>
                <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => moveUp(idx)} disabled={idx === 0}>↑</Button>
                <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => moveDown(idx)} disabled={idx === selectedPanels.length - 1}>↓</Button>
                <Button size="icon" variant="ghost" className="h-6 w-6 text-red-400" onClick={() => toggle(p.id)}>✕</Button>
              </div>
            ))}
          </div>
        )}

        {/* Candidate list */}
        <div className="space-y-1.5 max-h-60 overflow-y-auto">
          <div className="flex items-center justify-between">
            <div className="text-[11px] mono text-muted-foreground uppercase tracking-wider">Available Intermediate Panels ({candidates.length})</div>
            <Button size="sm" variant="outline" onClick={autoFind} disabled={!candidates.length} className="h-6 text-[11px] gap-1">
              <Wand2 className="w-3 h-3" /> Auto-Find Best
            </Button>
          </div>
          {candidates.length ? candidates.map((p) => (
            <label key={p.id} className={`flex items-center gap-3 rounded-md border px-3 py-2 hover:bg-muted/20 cursor-pointer ${selected.includes(p.id) ? "border-accent/40 bg-accent/5" : "border-border bg-muted/10"}`}>
              <Checkbox checked={selected.includes(p.id)} onCheckedChange={() => toggle(p.id)} />
              <Cable className="w-3.5 h-3.5 text-muted-foreground" />
              <span className="mono text-sm flex-1">{p.panel_code}</span>
              {p.score === 3 && <span className="text-[10px] mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/20">A↔B</span>}
              {p.score === 2 && <span className="text-[10px] mono px-1.5 py-0.5 rounded bg-accent/15 text-accent border border-accent/20">{p.linksA ? "A-link" : "B-link"}</span>}
              <span className="text-[11px] mono text-emerald-400 w-16 text-right">{p.available} free</span>
            </label>
          )) : (
            <div className="text-center py-6 text-muted-foreground text-sm">
              No eligible intermediate panels (need matching type, different rack, ≥2 free ports).
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={onDesign} disabled={designing || selected.length === 0} className="bg-accent text-accent-foreground hover:bg-accent/90">
            {designing ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Route className="w-4 h-4 mr-1" />}
            Design {selected.length + 1}-Hop Path
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}