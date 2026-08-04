import React, { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { base44 } from "@/api/base44Client";
import { PageHeader } from "@/pages/Dashboard";
import { StatusBadge, nextOrderNumber } from "@/lib/cabling";
import { Calendar, User, ClipboardList, CheckCircle2, Pause, Play, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/use-toast";
import WorkOrderFormDialog from "@/components/WorkOrderFormDialog";
import ConfirmDialog from "@/components/ConfirmDialog";

export default function WorkOrders() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState("all");
  const [editTarget, setEditTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["work-orders-page"],
    queryFn: async () => {
      const [workOrders, requests, racks] = await Promise.all([
        base44.entities.WorkOrder.list("-created_date", 200),
        base44.entities.CablingRequest.list(),
        base44.entities.Rack.list(),
      ]);
      return { workOrders, requests, racks };
    },
  });

  const reqMap = useMemo(() => {
    const m = {}; (data?.requests || []).forEach((r) => (m[r.id] = r)); return m;
  }, [data?.requests]);
  const rackMap = useMemo(() => {
    const m = {}; (data?.racks || []).forEach((r) => (m[r.id] = r)); return m;
  }, [data?.racks]);

  const filtered = useMemo(() => {
    let list = data?.workOrders || [];
    if (filter !== "all") list = list.filter((w) => w.status === filter);
    return list;
  }, [data, filter]);

  const updateStatus = async (wo, status) => {
    await base44.entities.WorkOrder.update(wo.id, { status });
    toast({ title: `Work order ${status.replace("_", " ")}` });
    qc.invalidateQueries(["work-orders-page"]);
  };

  const deleteWorkOrder = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await base44.entities.WorkOrder.delete(deleteTarget.id);
      toast({ title: "Work order deleted", description: deleteTarget.order_number });
      setDeleteTarget(null);
      qc.invalidateQueries(["work-orders-page"]);
    } catch (err) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setDeleting(false);
    }
  };

  if (isLoading) return <div className="h-8 w-48 bg-muted/40 rounded animate-pulse" />;

  return (
    <div className="space-y-6">
      <PageHeader title="Work Orders" subtitle="Technician assignments and installation tracking" />

      <WorkOrderFormDialog
        open={!!editTarget}
        onOpenChange={(o) => { if (!o) setEditTarget(null); }}
        initial={editTarget}
        onSaved={() => qc.invalidateQueries(["work-orders-page"])}
      />
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}
        title="Delete work order?"
        description={deleteTarget ? `This will permanently delete ${deleteTarget.order_number}.` : ""}
        busy={deleting}
        onConfirm={deleteWorkOrder}
      />

      <div className="flex gap-1 bg-muted/30 rounded-lg p-1 w-fit">
        {["all", "assigned", "in_progress", "completed", "on_hold"].map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-3 py-1.5 rounded-md text-xs mono uppercase tracking-wider transition-colors ${
              filter === f ? "bg-accent/15 text-accent" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {f.replace("_", " ")}
          </button>
        ))}
      </div>

      <div className="space-y-2">
        {filtered.length ? filtered.map((wo) => {
          const req = reqMap[wo.request_id];
          return (
            <div key={wo.id} className="tech-card rounded-xl p-4">
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 rounded-lg bg-muted/40 flex items-center justify-center shrink-0">
                  <ClipboardList className="w-4 h-4 text-muted-foreground" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="mono font-medium text-sm">{wo.order_number}</span>
                    <StatusBadge status={wo.status} />
                  </div>
                  <div className="flex items-center gap-3 mt-1 text-[11px] mono text-muted-foreground">
                    <span className="flex items-center gap-1"><User className="w-3 h-3" /> {wo.technician}</span>
                    {wo.due_date && <span className="flex items-center gap-1"><Calendar className="w-3 h-3" /> {wo.due_date}</span>}
                    {req && <span>· {req.request_number}</span>}
                  </div>
                </div>
                <div className="flex gap-1">
                  {wo.status === "assigned" && (
                    <Button size="sm" variant="outline" onClick={() => updateStatus(wo, "in_progress")}>
                      <Play className="w-3.5 h-3.5 mr-1" /> Start
                    </Button>
                  )}
                  {wo.status === "in_progress" && (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => updateStatus(wo, "on_hold")}>
                        <Pause className="w-3.5 h-3.5 mr-1" /> Hold
                      </Button>
                      <Button size="sm" className="bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => updateStatus(wo, "completed")}>
                        <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Done
                      </Button>
                    </>
                  )}
                  {wo.status === "on_hold" && (
                    <Button size="sm" variant="outline" onClick={() => updateStatus(wo, "in_progress")}>
                      <Play className="w-3.5 h-3.5 mr-1" /> Resume
                    </Button>
                  )}
                  {req && (
                    <Link to={`/requests/${req.id}`}>
                      <Button size="sm" variant="ghost">View Request</Button>
                    </Link>
                  )}
                  <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setEditTarget(wo)}>
                    <Pencil className="w-3.5 h-3.5" />
                  </Button>
                  <Button size="icon" variant="ghost" className="h-8 w-8 hover:text-destructive" onClick={() => setDeleteTarget(wo)}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          );
        }) : (
          <div className="tech-card rounded-xl p-12 text-center text-muted-foreground">
            <ClipboardList className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="text-sm">No work orders yet. Create one from a connection request.</p>
          </div>
        )}
      </div>
    </div>
  );
}