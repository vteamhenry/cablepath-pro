import React, { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ENVIRONMENTS } from "@/lib/cabling";
import ConfirmDialog from "@/components/ConfirmDialog";

const DEVICE_TYPES = [
  { value: "switch", label: "Network Switch" },
  { value: "firewall", label: "Firewall" },
  { value: "server", label: "Server" },
  { value: "storage", label: "Storage" },
  { value: "router", label: "Router" },
  { value: "san_switch", label: "SAN Switch" },
  { value: "load_balancer", label: "Load Balancer" },
  { value: "modem", label: "Modem" },
];

// Parse an RU/U-position string ("40-42", "40,41", "40-42,45") into a Set of unit numbers.
const parseRu = (ru) => {
  const set = new Set();
  if (!ru) return set;
  String(ru).split(",").forEach((part) => {
    part = part.trim().replace(/^[Uu]\s*/i, "");
    const m = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      const a = +m[1], b = +m[2];
      const lo = Math.min(a, b), hi = Math.max(a, b);
      for (let i = lo; i <= hi; i++) set.add(i);
    } else if (/^\d+$/.test(part)) {
      set.add(+part);
    }
  });
  return set;
};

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
  const [pending, setPending] = useState(null);

  useEffect(() => {
    setForm(device ? { ...emptyForm(), ...device } : emptyForm());
  }, [device, open]);

  function emptyForm() {
    return { hostname: "", alt_hostname: "", device_type: "switch", environment: "PRD", rack_id: "", ru: "", brand: "", model: "", serial_number: "", cable_side: "front", port_prefix: "", notes: "" };
  }

  const onRackChange = (e) => {
    const rackId = e.target.value;
    const rack = (racks || []).find((r) => r.id === rackId);
    setForm((f) => ({ ...f, rack_id: rackId, environment: rack?.environment || f.environment }));
  };

  const onEnvChange = (e) => {
    const env = e.target.value;
    setForm((f) => {
      const stillValid = (racks || []).some((r) => r.id === f.rack_id && r.environment === env);
      return { ...f, environment: env, rack_id: stillValid ? f.rack_id : "" };
    });
  };

  const buildPayload = () => ({
    hostname: form.hostname.trim(),
    alt_hostname: form.alt_hostname.trim(),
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

  const computeOverlaps = (payload, data) => {
    const conflicts = [];
    if (!payload.rack_id) return conflicts;
    const ru = parseRu(payload.ru);
    if (ru.size === 0) return conflicts;
    const devices = data?.devices || [];
    const panels = data?.panels || [];
    for (const d of devices) {
      if (device && d.id === device.id) continue;
      if (d.rack_id !== payload.rack_id) continue;
      const dRu = parseRu(d.ru);
      for (const u of dRu) if (ru.has(u)) { conflicts.push({ kind: "device", name: d.hostname || "(unnamed)", ru: d.ru }); break; }
    }
    for (const p of panels) {
      if (p.rack_id !== payload.rack_id) continue;
      const pRu = parseRu(p.u_position);
      for (const u of pRu) if (ru.has(u)) { conflicts.push({ kind: "panel", name: p.panel_code || p.name, ru: p.u_position }); break; }
    }
    return conflicts;
  };

  const submit = async (e) => {
    e.preventDefault();
    const payload = buildPayload();
    // Fetch fresh device + panel data at submit time so the overlap check runs
    // against the latest assignments (avoids stale-cache misses like "test/test2").
    const [devices, panels] = await Promise.all([
      base44.entities.Device.list(null, 2000),
      base44.entities.Panel.list(null, 2000),
    ]);
    const conflicts = computeOverlaps(payload, { devices, panels });
    if (conflicts.length) {
      setPending({ conflicts, payload });
      return;
    }
    await onSaved(payload);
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
          <Field label="Alternative Hostname">
            <Input value={form.alt_hostname} onChange={(e) => setForm({ ...form, alt_hostname: e.target.value })} className="mono" placeholder="alias / secondary hostname" />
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
          <Field label="Environment *">
            <select value={form.environment} onChange={onEnvChange} className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono">
              {ENVIRONMENTS.map((env) => <option key={env} value={env}>{env}</option>)}
            </select>
          </Field>
          <Field label="Rack">
            <select value={form.rack_id || ""} onChange={onRackChange} className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono">
              <option value="">— Select rack —</option>
              {(racks || []).filter((r) => r.environment === form.environment).sort((a, b) => a.rack_code.localeCompare(b.rack_code)).map((r) => (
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
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(o) => !o && setPending(null)}
        title="Rack position overlap"
        description={pending ? `RU ${form.ru} in this rack is already used by: ${pending.conflicts.map((c) => `${c.kind} ${c.name} (${c.ru || "?"})`).join(", ")}. Assign anyway?` : ""}
        confirmLabel="Assign anyway"
        onConfirm={async () => { const p = pending; setPending(null); await onSaved(p.payload); }}
      />
    </Dialog>
  );
}