import React, { useState, useEffect } from "react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ENVIRONMENTS } from "@/lib/cabling";

const DEVICE_TYPES = [
  { value: "switch", label: "Switch" },
  { value: "firewall", label: "Firewall" },
  { value: "server", label: "Server" },
  { value: "storage", label: "Storage" },
];

function Field({ label, children }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-[11px] mono text-muted-foreground uppercase tracking-wider">{label}</Label>
      {children}
    </div>
  );
}

export default function DeviceFormDialog({ open, onOpenChange, device, racks, onSaved }) {
  const isEdit = !!device;
  const [form, setForm] = useState(emptyForm());

  useEffect(() => {
    setForm(device ? { ...emptyForm(), ...device } : emptyForm());
  }, [device, open]);

  function emptyForm() {
    return { hostname: "", device_type: "switch", environment: "PRD", rack_id: "", ru: "", brand: "", model: "", serial_number: "", cable_side: "front", port_prefix: "", notes: "" };
  }

  const onRackChange = (e) => {
    const rackId = e.target.value;
    const rack = (racks || []).find((r) => r.id === rackId);
    setForm((f) => ({ ...f, rack_id: rackId, environment: rack?.environment || f.environment }));
  };

  const submit = async (e) => {
    e.preventDefault();
    await onSaved({
      hostname: form.hostname.trim(),
      device_type: form.device_type,
      environment: form.environment,
      rack_id: form.rack_id || null,
      ru: form.ru.trim(),
      brand: form.brand.trim(),
      model: form.model.trim(),
      serial_number: form.serial_number.trim(),
      cable_side: form.cable_side,
      port_prefix: form.port_prefix.trim(),
      notes: form.notes.trim(),
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit Device" : "Add Device"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="Hostname *">
            <Input value={form.hostname} onChange={(e) => setForm({ ...form, hostname: e.target.value })} required className="mono" placeholder="sw-edge-01" />
          </Field>
          <Field label="Device Type *">
            <select value={form.device_type} onChange={(e) => setForm({ ...form, device_type: e.target.value })} className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono">
              {DEVICE_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </Field>
          {form.device_type === "switch" && (
            <Field label="Port Prefix">
              <Input value={form.port_prefix} onChange={(e) => setForm({ ...form, port_prefix: e.target.value })} className="mono" placeholder="25G1/0/" />
            </Field>
          )}
          <Field label="Rack">
            <select value={form.rack_id || ""} onChange={onRackChange} className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono">
              <option value="">— Select rack —</option>
              {(racks || []).sort((a, b) => a.rack_code.localeCompare(b.rack_code)).map((r) => (
                <option key={r.id} value={r.id}>{r.rack_code}</option>
              ))}
            </select>
          </Field>
          <Field label="Rack Unit (U)">
            <Input value={form.ru} onChange={(e) => setForm({ ...form, ru: e.target.value })} className="mono" placeholder="40-42" />
          </Field>
          <Field label="Brand">
            <Input value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} placeholder="Cisco" />
          </Field>
          <Field label="Model">
            <Input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="Nexus 9332" />
          </Field>
          <Field label="Serial Number">
            <Input value={form.serial_number} onChange={(e) => setForm({ ...form, serial_number: e.target.value })} className="mono" placeholder="S/N" />
          </Field>
          <Field label="Cable Side">
            <select value={form.cable_side} onChange={(e) => setForm({ ...form, cable_side: e.target.value })} className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono">
              <option value="front">front</option>
              <option value="rear">rear</option>
            </select>
          </Field>
          <Field label="Environment">
            <select value={form.environment} onChange={(e) => setForm({ ...form, environment: e.target.value })} className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono">
              {ENVIRONMENTS.map((env) => <option key={env} value={env}>{env}</option>)}
            </select>
          </Field>
          <div className="md:col-span-2">
            <Field label="Notes">
              <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Additional details" />
            </Field>
          </div>
          <DialogFooter className="md:col-span-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit">{isEdit ? "Save Changes" : "Add Device"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}