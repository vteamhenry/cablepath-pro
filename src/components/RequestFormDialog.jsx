import React, { useState, useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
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

const EMPTY = {
  environment: "PRD",
  a_end_rack_id: "",
  b_end_rack_id: "",
  a_end_hostname: "",
  a_end_interface: "",
  b_end_hostname: "",
  b_end_interface: "",
  cable_type: "mm_fiber",
  priority: "medium",
  notes: "",
};

export default function RequestFormDialog({ open, onOpenChange, racks, existing, initial, onSaved }) {
  const isEdit = !!initial;
  const [form, setForm] = useState(EMPTY);

  useEffect(() => {
    setForm({
      ...EMPTY,
      environment: initial?.environment || "PRD",
      a_end_rack_id: initial?.a_end_rack_id || "",
      b_end_rack_id: initial?.b_end_rack_id || "",
      a_end_hostname: splitDesc(initial?.a_end_description).host,
      a_end_interface: splitDesc(initial?.a_end_description).port,
      b_end_hostname: splitDesc(initial?.b_end_description).host,
      b_end_interface: splitDesc(initial?.b_end_description).port,
      cable_type: initial?.cable_type || "mm_fiber",
      priority: initial?.priority || "medium",
      notes: initial?.notes || "",
    });
  }, [initial, open]);

  const { data: devicesData } = useQuery({
    queryKey: ["devices-for-request-form"],
    queryFn: async () => {
      const fetchAll = async (entity, size = 2000) => {
        const out = []; const seen = new Set(); let skip = 0;
        while (true) {
          const batch = await entity.list(null, size, skip);
          for (const it of batch) if (!seen.has(it.id)) { seen.add(it.id); out.push(it); }
          if (batch.length < size) break;
          skip += size; if (skip > 20000) break;
        }
        return out;
      };
      return fetchAll(base44.entities.Device);
    },
  });

  const devices = devicesData || [];

  // Filter the device list automatically by environment AND rack: when a rack
  // is selected, narrow to that rack (which already implies its environment);
  // otherwise fall back to the selected environment.
  const filterBy = (rackId) => {
    if (rackId) return devices.filter((d) => d.rack_id === rackId);
    if (form.environment) return devices.filter((d) => d.environment === form.environment);
    return devices;
  };
  const aDevices = useMemo(() => filterBy(form.a_end_rack_id), [devices, form.a_end_rack_id, form.environment]);
  const bDevices = useMemo(() => filterBy(form.b_end_rack_id), [devices, form.b_end_rack_id, form.environment]);

  const onRackChange = (end, rackId) => {
    const rack = racks.find((r) => r.id === rackId);
    const key = end === "a" ? "a_end_rack_id" : "b_end_rack_id";
    // Keep the request environment in sync with the chosen rack automatically.
    setForm((f) => ({ ...f, [key]: rackId, environment: rack?.environment || f.environment }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!form.a_end_rack_id || !form.b_end_rack_id) { toast({ title: "Select both racks", variant: "destructive" }); return; }
    try {
      const payload = {
        environment: form.environment || "PRD",
        a_end_rack_id: form.a_end_rack_id,
        a_end_description: [form.a_end_hostname, form.a_end_interface].filter(Boolean).join(" ").trim(),
        b_end_rack_id: form.b_end_rack_id,
        b_end_description: [form.b_end_hostname, form.b_end_interface].filter(Boolean).join(" ").trim(),
        cable_type: form.cable_type || "mm_fiber",
        priority: form.priority || "medium",
        notes: form.notes || "",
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
            <select
              value={form.environment}
              onChange={(e) => setForm({ ...form, environment: e.target.value })}
              className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono"
            >
              {ENVIRONMENTS.map((e) => <option key={e} value={e}>{e}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="A-End Rack *">
              <select
                value={form.a_end_rack_id}
                onChange={(e) => onRackChange("a", e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono"
                required
              >
                <option value="">Select rack…</option>
                {racks.map((r) => <option key={r.id} value={r.id}>{r.rack_code}</option>)}
              </select>
            </Field>
            <Field label="B-End Rack *">
              <select
                value={form.b_end_rack_id}
                onChange={(e) => onRackChange("b", e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono"
                required
              >
                <option value="">Select rack…</option>
                {racks.map((r) => <option key={r.id} value={r.id}>{r.rack_code}</option>)}
              </select>
            </Field>
          </div>
          <DeviceField
            label="A-End Hostname"
            listId="a-end-devices"
            devices={aDevices}
            value={form.a_end_hostname}
            onChange={(v) => setForm({ ...form, a_end_hostname: v })}
            placeholder="Search device hostname…"
          />
          <div className="grid grid-cols-2 gap-3">
            <Field label="A-End Interface"><Input value={form.a_end_interface} onChange={(e) => setForm({ ...form, a_end_interface: e.target.value })} className="mono" placeholder="10MGT#1" /></Field>
            <Field label="B-End Interface"><Input value={form.b_end_interface} onChange={(e) => setForm({ ...form, b_end_interface: e.target.value })} className="mono" placeholder="XGE1/0/17" /></Field>
          </div>
          <DeviceField
            label="B-End Hostname"
            listId="b-end-devices"
            devices={bDevices}
            value={form.b_end_hostname}
            onChange={(v) => setForm({ ...form, b_end_hostname: v })}
            placeholder="Search device hostname…"
          />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Cable Type">
              <select
                value={form.cable_type}
                onChange={(e) => setForm({ ...form, cable_type: e.target.value })}
                className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono"
              >
                {CABLE_TYPES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </Field>
            <Field label="Priority">
              <select
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value })}
                className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono"
              >
                <option value="low">low</option>
                <option value="medium">medium</option>
                <option value="high">high</option>
                <option value="critical">critical</option>
              </select>
            </Field>
          </div>
          <Field label="Notes"><Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Special requirements…" /></Field>
          <DialogFooter>
            <Button type="submit">{isEdit ? "Save Changes" : "Create Request"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Hostname picker that searches the device list (filtered upstream by env + rack).
// Uses a native datalist for autocomplete; the Interface stays a separate input.
function DeviceField({ label, listId, devices, value, onChange, placeholder }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-[11px] mono text-muted-foreground uppercase tracking-wider">{label}</Label>
      <Input
        list={listId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mono"
        placeholder={placeholder}
        autoComplete="off"
      />
      <datalist id={listId}>
        {devices.map((d) => (
          <option key={d.id} value={d.hostname} label={[d.brand, d.model, d.ru && `U${d.ru}`].filter(Boolean).join(" ")}>
          </option>
        ))}
      </datalist>
    </div>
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