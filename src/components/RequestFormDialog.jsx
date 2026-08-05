import React from "react";
import { base44 } from "@/api/base44Client";
import { nextRequestNumber, ENVIRONMENTS, CABLE_TYPES } from "@/lib/cabling";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";

const splitDesc = (d) => {
  const toks = String(d || "").trim().split(/\s+/);
  const host = toks[0] || "";
  const port = toks[1] && !/^[[(]/.test(toks[1]) ? toks[1] : "";
  return { host, port };
};

export default function RequestFormDialog({ open, onOpenChange, racks, existing, initial, onSaved }) {
  const isEdit = !!initial;

  const submit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const a = fd.get("a_end_rack_id");
    const b = fd.get("b_end_rack_id");
    if (!a || !b) { toast({ title: "Select both racks", variant: "destructive" }); return; }
    try {
      const payload = {
        environment: fd.get("environment") || "PRD",
        a_end_rack_id: a,
        a_end_description: [fd.get("a_end_hostname"), fd.get("a_end_interface")].filter(Boolean).join(" ").trim(),
        b_end_rack_id: b,
        b_end_description: [fd.get("b_end_hostname"), fd.get("b_end_interface")].filter(Boolean).join(" ").trim(),
        cable_type: fd.get("cable_type") || "mm_fiber",
        priority: fd.get("priority") || "medium",
        notes: fd.get("notes") || "",
      };
      if (isEdit) {
        await base44.entities.CablingRequest.update(initial.id, payload);
        toast({ title: "Request updated" });
      } else {
        const number = nextRequestNumber(existing || []);
        await base44.entities.CablingRequest.create({ ...payload, request_number: number, status: "new" });
        toast({ title: "Request created", description: number });
      }
      onOpenChange(false);
      onSaved?.();
    } catch (err) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border max-w-lg">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit Connection Request" : "New Connection Request"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <Field label="Environment">
            <select name="environment" className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono" defaultValue={initial?.environment || "PRD"}>
              {ENVIRONMENTS.map((e) => <option key={e} value={e}>{e}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="A-End Rack *">
              <select name="a_end_rack_id" className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono" required defaultValue={initial?.a_end_rack_id}>
                <option value="">Select rack…</option>
                {racks.map((r) => <option key={r.id} value={r.id}>{r.rack_code}</option>)}
              </select>
            </Field>
            <Field label="B-End Rack *">
              <select name="b_end_rack_id" className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono" required defaultValue={initial?.b_end_rack_id}>
                <option value="">Select rack…</option>
                {racks.map((r) => <option key={r.id} value={r.id}>{r.rack_code}</option>)}
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="A-End Hostname"><Input name="a_end_hostname" defaultValue={splitDesc(initial?.a_end_description).host} placeholder="DMESXIFWH01" /></Field>
            <Field label="A-End Interface"><Input name="a_end_interface" defaultValue={splitDesc(initial?.a_end_description).port} placeholder="10MGT#1" /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="B-End Hostname"><Input name="b_end_hostname" defaultValue={splitDesc(initial?.b_end_description).host} placeholder="HKTKO02-UATMGT-ES07" /></Field>
            <Field label="B-End Interface"><Input name="b_end_interface" defaultValue={splitDesc(initial?.b_end_description).port} placeholder="XGE1/0/17" /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Cable Type">
              <select name="cable_type" className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono" defaultValue={initial?.cable_type || "mm_fiber"}>
                {CABLE_TYPES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </Field>
            <Field label="Priority">
              <select name="priority" className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono" defaultValue={initial?.priority || "medium"}>
                <option value="low">low</option>
                <option value="medium">medium</option>
                <option value="high">high</option>
                <option value="critical">critical</option>
              </select>
            </Field>
          </div>
          <Field label="Notes"><Input name="notes" defaultValue={initial?.notes} placeholder="Special requirements…" /></Field>
          <DialogFooter>
            <Button type="submit">{isEdit ? "Save Changes" : "Create Request"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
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