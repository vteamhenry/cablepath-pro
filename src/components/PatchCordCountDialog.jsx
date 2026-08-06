import React, { useMemo } from "react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { CABLE_TYPES, cableTypeLabel } from "@/lib/cabling";
import { Cable } from "lucide-react";

// Summarises the total patch cords across a set of selected connection requests,
// broken down by cable type. The patch-cord count per request equals the number
// of distinct racks (hubs) in its designed path — same rack = 1, 2 hubs = 2,
// 3 hubs = 3, etc. Every hop in a request shares that request's cable type.
export default function PatchCordCountDialog({ open, onOpenChange, requests, patchByReq }) {
  const { byType, total, directByLength, directTotal } = useMemo(() => {
    const byType = {};
    let total = 0;
    const directByLength = {};
    let directTotal = 0;
    for (const r of requests || []) {
      if (r.is_direct_patch) {
        const len = `${Number(r.direct_cable_length) || 0}m`;
        const key = `${cableTypeLabel(r.cable_type)} · ${len}`;
        directByLength[key] = (directByLength[key] || 0) + 1;
        directTotal += 1;
        continue;
      }
      const n = (patchByReq && patchByReq[r.id]) || 0;
      if (!n) continue;
      byType[r.cable_type] = (byType[r.cable_type] || 0) + n;
      total += n;
    }
    return { byType, total, directByLength, directTotal };
  }, [requests, patchByReq]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Cable className="w-4 h-4 text-accent" />Patch Cord Count</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-xs mono text-muted-foreground uppercase tracking-wider">{requests?.length || 0} requests selected</p>
          {total > 0 && (
            <>
              <div className="text-[10px] mono text-muted-foreground uppercase tracking-wider pt-1">Backbone Patch Cords</div>
              <div className="space-y-1.5">
                {CABLE_TYPES.map((c) => (
                  <div key={c.value} className="flex items-center justify-between rounded-lg bg-muted/30 px-3 py-2">
                    <span className="text-xs mono uppercase tracking-wider">{c.label}</span>
                    <span className="mono font-semibold">{byType[c.value] || 0}</span>
                  </div>
                ))}
              </div>
            </>
          )}
          {directTotal > 0 && (
            <>
              <div className="text-[10px] mono text-muted-foreground uppercase tracking-wider pt-2">Direct Patch Cords (specified length)</div>
              <div className="space-y-1.5">
                {Object.keys(directByLength).sort((a, b) => parseFloat(a) - parseFloat(b)).map((len) => (
                  <div key={len} className="flex items-center justify-between rounded-lg bg-muted/30 px-3 py-2">
                    <span className="text-xs mono uppercase tracking-wider">{len}</span>
                    <span className="mono font-semibold">{directByLength[len]}</span>
                  </div>
                ))}
              </div>
            </>
          )}
          {total === 0 && directTotal === 0 && (
            <p className="text-xs text-muted-foreground text-center py-4">No designed patch cords among the selected requests.</p>
          )}
          <div className="flex items-center justify-between rounded-lg bg-accent/15 border border-accent/25 px-3 py-2.5">
            <span className="text-xs mono uppercase tracking-wider text-accent">Total Patch Cords</span>
            <span className="mono font-bold text-lg">{total + directTotal}</span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}