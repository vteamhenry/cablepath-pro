import React from "react";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";

export default function WorkOrderFormDialog({ open, onOpenChange, initial, onSaved }) {
  const isEdit = !!initial;

  const submit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const payload = {
        technician: fd.get("technician"),
        due_date: fd.get("due_date") || "",
        notes: fd.get("notes") || "",
      };
      if (isEdit) {
        await base44.entities.WorkOrder.update(initial.id, payload);
        toast({ title: "Work order updated" });
      }
      onOpenChange(false);
      onSaved?.();
    } catch (err) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border max-w-md">
        <DialogHeader>
          <DialogTitle>Edit Work Order</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-[11px] mono text-muted-foreground uppercase tracking-wider">Technician *</Label>
            <Input name="technician" defaultValue={initial?.technician} required placeholder="John Doe" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-[11px] mono text-muted-foreground uppercase tracking-wider">Due Date</Label>
            <Input name="due_date" type="date" defaultValue={initial?.due_date} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-[11px] mono text-muted-foreground uppercase tracking-wider">Notes</Label>
            <Input name="notes" defaultValue={initial?.notes} placeholder="Special instructions" />
          </div>
          <DialogFooter>
            <Button type="submit">Save Changes</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}