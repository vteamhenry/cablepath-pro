import React, { useMemo } from "react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { CABLE_TYPES } from "@/lib/cabling";
import { Cable } from "lucide-react";

// Summarises the total patch cords across a set of selected connection requests,
// broken down by cable type. The patch-cord count per request equals the number
// of distinct racks (hubs) in its designed path — same rack = 1, 2 hubs = 2,
// 3 hubs = 3, etc. Every hop in a request shares that request's cable type.
export default function PatchCordCountDialog({ open, onOpenChange, requests, patchByReq }) {
  const { byType, total } = useMemo(() => {
    const byType = {};
    let total = 0;
    for (const r of requests || []) {
      const n = (patchByReq && patchByReq[r.id]) || 0;
      if (!n) continue;
      byType[r.cable_type] = (byType[r.cable_type] || 0) + n;
      total += n;
    }
    return { byType, total };
  }, [requests, patchByReq]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Cable className="w-4 h-4 text-accent" />Patch Cord Count</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-xs mono text-muted-foreground uppercase tracking-wider">{requests?.length || 0} requests selected</p>
          <div className="space-y-1.5">
            {CABLE_TYPES.map((c) => (
              <div key={c.value} className="flex items-center justify-between rounded-lg bg-muted/30 px-3 py-2">
                <span className="text-xs mono uppercase tracking-wider">{c.label}</span>
                <span className="mono font-semibold">{byType[c.value] || 0}</span>
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between rounded-lg bg-accent/15 border border-accent/25 px-3 py-2.5">
            <span className="text-xs mono uppercase tracking-wider text-accent">Total Patch Cords</span>
            <span className="mono font-bold text-lg">{total}</span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}