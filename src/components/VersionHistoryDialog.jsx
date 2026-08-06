import React, { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { recordVersion } from "@/lib/versioning";
import { History, RotateCcw, Loader2 } from "lucide-react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/use-toast";

const ENTITY_SDK = {
  CablingRequest: "CablingRequest",
  Device: "Device",
  Panel: "Panel",
};

const BUILTINS = ["id", "created_date", "updated_date", "created_by_id"];

const fmt = (v) => {
  if (v === null || v === undefined || v === "") return "—";
  if (Array.isArray(v)) return v.length ? JSON.stringify(v) : "—";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
};

export default function VersionHistoryDialog({ entityType, recordId, current, open, onOpenChange, onRestored }) {
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState(null);
  const [restoringField, setRestoringField] = useState(null);

  const { data: versions, isLoading } = useQuery({
    queryKey: ["version-history", entityType, recordId],
    queryFn: async () =>
      base44.entities.VersionHistory.filter({ entity_type: entityType, record_id: recordId }, "-created_date", 50),
    enabled: open && !!recordId,
  });

  const list = versions || [];
  const selected = list.find((v) => v.id === selectedId) || list[0];

  const snapshot = useMemo(() => {
    try { return selected ? JSON.parse(selected.snapshot) : {}; } catch { return {}; }
  }, [selected]);

  const fields = useMemo(() => {
    if (!snapshot || !current) return [];
    const keys = Array.from(new Set([...Object.keys(snapshot), ...Object.keys(current)])).filter((k) => !BUILTINS.includes(k));
    return keys.sort();
  }, [snapshot, current]);

  const restoreField = async (field) => {
    setRestoringField(field);
    try {
      const value = snapshot[field];
      const entity = base44.entities[ENTITY_SDK[entityType]];
      const updated = await entity.update(recordId, { [field]: value });
      await recordVersion(entityType, updated);
      toast({ title: "Field restored", description: `${field} reverted to the saved value` });
      onRestored?.();
      qc.invalidateQueries(["version-history", entityType, recordId]);
    } catch (e) {
      toast({ title: "Restore failed", description: e.message, variant: "destructive" });
    } finally {
      setRestoringField(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="w-4 h-4" /> Version History
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-col md:flex-row gap-4 max-h-[70vh]">
          <div className="md:w-52 shrink-0 space-y-1 overflow-auto">
            {isLoading && <div className="text-sm text-muted-foreground px-3 py-2">Loading…</div>}
            {!isLoading && list.length === 0 && <div className="text-sm text-muted-foreground px-3 py-2">No saved versions yet.</div>}
            {list.map((v, i) => (
              <button
                key={v.id}
                onClick={() => setSelectedId(v.id)}
                className={`w-full text-left rounded-md px-3 py-2 border text-xs mono ${selected?.id === v.id ? "border-accent/40 bg-accent/10 text-accent" : "border-border hover:bg-muted/30"}`}
              >
                <div className="font-medium truncate">{v.label || "—"}</div>
                <div className="text-muted-foreground">{new Date(v.created_date).toLocaleString()}</div>
                <div className="text-muted-foreground">v{list.length - i}</div>
              </button>
            ))}
          </div>
          <div className="flex-1 overflow-auto">
            {!selected ? (
              <div className="text-sm text-muted-foreground">Select a version to view its fields.</div>
            ) : (
              <div className="space-y-1">
                <div className="text-[11px] mono text-muted-foreground uppercase tracking-wider mb-2">
                  {selected.label} · snapshot {new Date(selected.created_date).toLocaleString()}
                </div>
                {fields.map((f) => {
                  const cur = current?.[f];
                  const old = snapshot[f];
                  const changed = JSON.stringify(cur) !== JSON.stringify(old);
                  return (
                    <div key={f} className={`flex items-center gap-2 rounded-md border px-3 py-2 text-xs ${changed ? "border-amber-500/30 bg-amber-500/5" : "border-border"}`}>
                      <div className="w-36 shrink-0 mono text-muted-foreground uppercase tracking-wider truncate" title={f}>{f}</div>
                      <div className="flex-1 min-w-0 mono">
                        <span className="text-muted-foreground">now:</span> <span className="text-foreground break-all">{fmt(cur)}</span>
                        {changed && (
                          <div><span className="text-amber-300">old:</span> <span className="text-foreground/80 break-all">{fmt(old)}</span></div>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!changed || restoringField === f}
                        onClick={() => restoreField(f)}
                        className="shrink-0 h-7"
                      >
                        {restoringField === f ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
                        Restore
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}