import React, { useState, useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { nextRequestNumber, nextRequestNumbers, ENVIRONMENTS, CABLE_TYPES } from "@/lib/cabling";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";
import HostnamePicker from "@/components/HostnamePicker";

const splitDesc = (d) => {
  const toks = String(d || "").trim().split(/\s+/);
  const host = toks[0] || "";
  const port = toks[1] && !/^[[(]/.test(toks[1]) ? toks[1] : "";
  return { host, port };
};

const EMPTY = {
  environment: "PRD",
  category: "network",
  a_end_rack_id: "",
  b_end_rack_id: "",
  a_end_hostname: "",
  a_end_interface: "",
  a_end_interfaces: [],
  b_end_hostname: "",
  b_end_interface: "",
  cable_type: "mm_fiber",
  port_speed: "",
  trunk_access: "na",
  vlan_id: "",
  lacp_required: false,
  lacp_count: 2,
  notes: "",
};

export default function RequestFormDialog({ open, onOpenChange, racks, existing, initial, onSaved }) {
  const isEdit = !!initial;
  const [form, setForm] = useState(EMPTY);

  useEffect(() => {
    setForm({
      ...EMPTY,
      environment: initial?.environment || "PRD",
      category: initial?.category || "network",
      a_end_rack_id: initial?.a_end_rack_id || "",
      b_end_rack_id: initial?.b_end_rack_id || "",
      a_end_hostname: splitDesc(initial?.a_end_description).host,
      a_end_interface: splitDesc(initial?.a_end_description).port,
      b_end_hostname: splitDesc(initial?.b_end_description).host,
      b_end_interface: splitDesc(initial?.b_end_description).port,
      cable_type: initial?.cable_type || "mm_fiber",
      port_speed: initial?.port_speed || "",
      trunk_access: initial?.trunk_access || "na",
      vlan_id: initial?.vlan_id || "",
      lacp_required: false,
      lacp_count: 2,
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

  const sortedRacks = useMemo(() => {
    return [...(racks || [])].sort((a, b) => {
      const ea = a.environment || "";
      const eb = b.environment || "";
      if (ea !== eb) return ea < eb ? -1 : 1;
      return (a.rack_code || "") < (b.rack_code || "") ? -1 : 1;
    });
  }, [racks]);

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
    if (!form.a_end_rack_id) { toast({ title: "Select an A-end rack", variant: "destructive" }); return; }
    try {
      const isSan = form.category === "san";
      const aDesc = (iface) => [form.a_end_hostname, iface].filter(Boolean).join(" ").trim();
      const bDesc = [form.b_end_hostname, form.b_end_interface].filter(Boolean).join(" ").trim();
      const base = {
        environment: form.environment || "PRD",
        category: form.category || "network",
        a_end_rack_id: form.a_end_rack_id,
        b_end_rack_id: form.b_end_rack_id || "",
        b_end_description: bDesc,
        cable_type: form.cable_type || "mm_fiber",
        port_speed: isSan ? "" : (form.port_speed || ""),
        trunk_access: isSan ? "na" : (form.trunk_access || "na"),
        vlan_id: isSan ? "" : (form.vlan_id || ""),
        notes: form.notes || "",
      };
      const hasB = !!form.b_end_rack_id;
      const initialStatus = hasB ? "new" : "waiting_for_port";
      if (isEdit) {
        const patch = { ...base, a_end_description: aDesc(form.a_end_interface) };
        // A previously-waiting request advances to "new" once a B-end rack is assigned.
        if (initial?.status === "waiting_for_port" && hasB) patch.status = "new";
        await base44.entities.CablingRequest.update(initial.id, patch);
        toast({ title: "Request updated" });
      } else if (!isSan && form.lacp_required && Number(form.lacp_count) > 1 && hasB) {
        const n = Math.min(Math.max(Number(form.lacp_count), 2), 50);
        const ifaces = Array.from({ length: n }, (_, i) => (form.a_end_interfaces || [])[i] || "");
        const numbers = nextRequestNumbers(existing || [], n);
        const created = await base44.entities.CablingRequest.bulkCreate(
          numbers.map((num, i) => ({ ...base, request_number: num, status: initialStatus, a_end_description: aDesc(ifaces[i]) }))
        );
        const ids = created.map((c) => c.id);
        await base44.entities.CablingRequest.bulkUpdate(created.map((c) => ({ id: c.id, lacp: ids })));
        toast({ title: "LACP bundle created", description: `${n} requests · ${numbers[0]} … ${numbers[n - 1]}` });
      } else {
        const number = nextRequestNumber(existing || []);
        await base44.entities.CablingRequest.create({ ...base, request_number: number, status: initialStatus, a_end_description: aDesc(form.a_end_interface) });
        toast({ title: "Request created", description: hasB ? number : `${number} · waiting for port assignment` });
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
          <Field label="Connection Type">
            <select
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono"
            >
              <option value="network">NETWORK</option>
              <option value="san">SAN</option>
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
                {sortedRacks.map((r) => <option key={r.id} value={r.id}>[{r.environment}] {r.rack_code}</option>)}
              </select>
            </Field>
            <Field label="B-End Rack (optional)">
              <select
                value={form.b_end_rack_id}
                onChange={(e) => onRackChange("b", e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono"
              >
                <option value="">Not assigned yet</option>
                {sortedRacks.map((r) => <option key={r.id} value={r.id}>[{r.environment}] {r.rack_code}</option>)}
              </select>
            </Field>
          </div>
          <HostnamePicker
            label="A-End Hostname"
            devices={aDevices}
            value={form.a_end_hostname}
            onChange={(v) => setForm({ ...form, a_end_hostname: v })}
            placeholder="Search device hostname…"
          />
          <div className="grid grid-cols-2 gap-3">
            <Field label="A-End Interface"><Input value={form.a_end_interface} onChange={(e) => setForm({ ...form, a_end_interface: e.target.value })} className="mono" placeholder="10MGT#1" /></Field>
            <Field label="B-End Interface"><Input value={form.b_end_interface} onChange={(e) => setForm({ ...form, b_end_interface: e.target.value })} className="mono" placeholder="XGE1/0/17" /></Field>
          </div>
          <HostnamePicker
            label="B-End Hostname"
            devices={bDevices}
            value={form.b_end_hostname}
            onChange={(v) => setForm({ ...form, b_end_hostname: v })}
            placeholder="Search device hostname…"
          />
          <Field label="Cable Type">
            <select
              value={form.cable_type}
              onChange={(e) => setForm({ ...form, cable_type: e.target.value })}
              className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono"
            >
              {CABLE_TYPES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </Field>
          {form.category === "network" && (
            <>
              <div className="grid grid-cols-3 gap-3">
                <Field label="Port Speed"><Input value={form.port_speed} onChange={(e) => setForm({ ...form, port_speed: e.target.value })} className="mono" placeholder="10G" /></Field>
                <Field label="Trunk / Access">
                  <select value={form.trunk_access} onChange={(e) => setForm({ ...form, trunk_access: e.target.value })} className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono">
                    <option value="na">N/A</option>
                    <option value="trunk">Trunk</option>
                    <option value="access">Access</option>
                  </select>
                </Field>
                <Field label="VLAN ID"><Input value={form.vlan_id} onChange={(e) => setForm({ ...form, vlan_id: e.target.value })} className="mono" placeholder="100" /></Field>
              </div>
              {!isEdit && (
                <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-3">
                  <label className="flex items-center gap-2 text-xs mono uppercase tracking-wider cursor-pointer">
                    <Checkbox checked={form.lacp_required} onCheckedChange={(v) => {
                      const on = !!v;
                      const n = Math.min(Math.max(Number(form.lacp_count) || 2, 2), 50);
                      setForm({ ...form, lacp_required: on, a_end_interfaces: on ? Array.from({ length: n }, (_, i) => (form.a_end_interfaces || [])[i] || "") : [] });
                    }} />
                    Require LACP
                  </label>
                  {form.lacp_required && (
                    <Field label="Number of ports in LACP">
                      <Input type="number" min={2} max={50} value={form.lacp_count} onChange={(e) => {
                        const n = Math.min(Math.max(Number(e.target.value) || 2, 2), 50);
                        setForm({ ...form, lacp_count: n, a_end_interfaces: Array.from({ length: n }, (_, i) => (form.a_end_interfaces || [])[i] || "") });
                      }} className="mono" />
                    </Field>
                  )}
                  {form.lacp_required && Number(form.lacp_count) > 1 && (
                    <div className="space-y-2 pt-2 border-t border-border">
                      <div className="text-[11px] mono text-muted-foreground uppercase tracking-wider">A-End Interfaces ({Number(form.lacp_count)} members)</div>
                      {Array.from({ length: Math.min(Number(form.lacp_count), 50) }).map((_, i) => (
                        <Field key={i} label={`A-End Interface ${i + 1}`}>
                          <Input
                            value={(form.a_end_interfaces || [])[i] || ""}
                            onChange={(e) => {
                              const arr = [...(form.a_end_interfaces || [])];
                              arr[i] = e.target.value;
                              setForm({ ...form, a_end_interfaces: arr });
                            }}
                            className="mono"
                            placeholder={`10MGT#${i + 1}`}
                          />
                        </Field>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
          <Field label="Notes"><Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Special requirements…" /></Field>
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