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
import { recordVersion } from "@/lib/versioning";
import LacpMemberFields from "@/components/LacpMemberFields";

const splitDesc = (d) => {
  const toks = String(d || "").trim().split(/\s+/);
  const host = toks[0] || "";
  const port = toks[1] && !/^[[(]/.test(toks[1]) ? toks[1] : "";
  return { host, port };
};

const EMPTY = {
  environment: "PRD",
  category: "network",
  purpose: "data",
  a_end_rack_id: "",
  b_end_rack_id: "",
  a_end_hostname: "",
  a_end_interface: "",
  members: [],
  b_end_hostname: "",
  b_end_interface: "",
  cable_type: "mm_fiber",
  port_speed: "",
  trunk_access: "na",
  vlan_id: "",
  lacp_required: false,
  lacp_count: 2,
  is_direct_patch: false,
  direct_cable_length: "",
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
      purpose: initial?.purpose || "data",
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
      is_direct_patch: !!initial?.is_direct_patch,
      direct_cable_length: initial?.direct_cable_length || "",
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

  const lacpActive = !isEdit && form.category === "network" && form.lacp_required && Number(form.lacp_count) > 1;

  const onRackChange = (end, rackId) => {
    const rack = racks.find((r) => r.id === rackId);
    const key = end === "a" ? "a_end_rack_id" : "b_end_rack_id";
    // Keep the request environment in sync with the chosen rack automatically.
    setForm((f) => ({ ...f, [key]: rackId, environment: rack?.environment || f.environment }));
  };

  // When a hostname is chosen, auto-fill that end's rack from the device record.
  // For switches with a port prefix, also seed the interface field with it.
  const pickHostname = (end, hostname) => {
    const dev = devices.find((d) => d.hostname === hostname);
    const hostKey = end === "a" ? "a_end_hostname" : "b_end_hostname";
    const rackKey = end === "a" ? "a_end_rack_id" : "b_end_rack_id";
    const ifaceKey = end === "a" ? "a_end_interface" : "b_end_interface";
    if (dev) {
      const rack = racks.find((r) => r.id === dev.rack_id);
      setForm((f) => ({
        ...f,
        [hostKey]: hostname,
        [rackKey]: dev.rack_id || "",
        environment: rack?.environment || f.environment,
        [ifaceKey]: dev.port_prefix ? dev.port_prefix : (f[ifaceKey] || ""),
      }));
    } else {
      setForm((f) => ({ ...f, [hostKey]: hostname }));
    }
  };

  const rackMap = useMemo(() => {
    const m = {};
    for (const r of (racks || [])) m[r.id] = r;
    return m;
  }, [racks]);

  // Cross-check: has this device + interface already been assigned in another request?
  const findInterfaceConflict = (hostname, iface) => {
    if (!hostname || !iface) return null;
    for (const req of existing || []) {
      if (req.status === "cancelled") continue;
      if (isEdit && req.id === initial?.id) continue;
      const a = splitDesc(req.a_end_description);
      const b = splitDesc(req.b_end_description);
      if (a.host === hostname && a.port === iface) {
        return { reqId: req.request_number, matchedEnd: "A-End", otherRackId: req.b_end_rack_id, otherDesc: req.b_end_description };
      }
      if (b.host === hostname && b.port === iface) {
        return { reqId: req.request_number, matchedEnd: "B-End", otherRackId: req.a_end_rack_id, otherDesc: req.a_end_description };
      }
    }
    return null;
  };
  const aConflict = useMemo(
    () => findInterfaceConflict(form.a_end_hostname, form.a_end_interface),
    [existing, form.a_end_hostname, form.a_end_interface, isEdit, initial]
  );
  const bConflict = useMemo(
    () => findInterfaceConflict(form.b_end_hostname, form.b_end_interface),
    [existing, form.b_end_hostname, form.b_end_interface, isEdit, initial]
  );

  const submit = async (e) => {
    e.preventDefault();
    const isSan = form.category === "san";
    if (form.is_direct_patch && !form.b_end_rack_id) {
      toast({ title: "Direct patch requires a B-end rack", variant: "destructive" });
      return;
    }
    if (form.is_direct_patch && (!form.direct_cable_length || Number(form.direct_cable_length) <= 0)) {
      toast({ title: "Enter the cable length in meters", variant: "destructive" });
      return;
    }
    const shared = {
      environment: form.environment || "PRD",
      category: form.category || "network",
      purpose: form.purpose || "data",
      cable_type: form.cable_type || "mm_fiber",
      port_speed: isSan ? "" : (form.port_speed || ""),
      trunk_access: isSan ? "na" : (form.trunk_access || "na"),
      vlan_id: isSan ? "" : (form.vlan_id || ""),
      is_direct_patch: !!form.is_direct_patch,
      direct_cable_length: form.is_direct_patch ? Number(form.direct_cable_length) || 0 : 0,
      notes: form.notes || "",
    };
    const buildEnd = (rackId, hostname, iface) => ({
      rack_id: rackId || "",
      description: [hostname, iface].filter(Boolean).join(" ").trim(),
    });
    try {
      if (isEdit) {
        const a = buildEnd(form.a_end_rack_id, form.a_end_hostname, form.a_end_interface);
        const b = buildEnd(form.b_end_rack_id, form.b_end_hostname, form.b_end_interface);
        const patch = {
          ...shared,
          a_end_rack_id: a.rack_id,
          a_end_description: a.description,
          b_end_rack_id: b.rack_id,
          b_end_description: b.description,
        };
        // A previously-waiting request advances to "new" once a B-end rack is assigned.
        if (initial?.status === "waiting_for_port" && b.rack_id) patch.status = "new";
        const updated = await base44.entities.CablingRequest.update(initial.id, patch);
        await recordVersion("CablingRequest", updated);
        toast({ title: "Request updated" });
      } else if (!isSan && form.lacp_required && Number(form.lacp_count) > 1) {
        const n = Math.min(Math.max(Number(form.lacp_count), 2), 50);
        const members = Array.from({ length: n }, (_, i) => (form.members || [])[i] || {});
        if (members.some((m) => !m.a_end_rack_id)) {
          toast({ title: "Enter the A-end rack for every LACP member", variant: "destructive" });
          return;
        }
        const numbers = nextRequestNumbers(existing || [], n);
        const payloads = numbers.map((num, i) => {
          const m = members[i];
          const a = buildEnd(m.a_end_rack_id, m.a_end_hostname, m.a_end_interface);
          const b = buildEnd(m.b_end_rack_id, m.b_end_hostname, m.b_end_interface);
          return {
            ...shared,
            request_number: num,
            status: b.rack_id ? "new" : "waiting_for_port",
            a_end_rack_id: a.rack_id,
            a_end_description: a.description,
            b_end_rack_id: b.rack_id,
            b_end_description: b.description,
          };
        });
        const created = await base44.entities.CablingRequest.bulkCreate(payloads);
        const ids = created.map((c) => c.id);
        await base44.entities.CablingRequest.bulkUpdate(created.map((c) => ({ id: c.id, lacp: ids })));
        for (const c of created) await recordVersion("CablingRequest", { ...c, lacp: ids });
        toast({ title: "LACP bundle created", description: `${n} requests · ${numbers[0]} … ${numbers[n - 1]}` });
      } else {
        if (!form.a_end_rack_id) { toast({ title: "Select an A-end rack", variant: "destructive" }); return; }
        const a = buildEnd(form.a_end_rack_id, form.a_end_hostname, form.a_end_interface);
        const b = buildEnd(form.b_end_rack_id, form.b_end_hostname, form.b_end_interface);
        const number = nextRequestNumber(existing || []);
        const created = await base44.entities.CablingRequest.create({
          ...shared,
          request_number: number,
          status: b.rack_id ? "new" : "waiting_for_port",
          a_end_rack_id: a.rack_id,
          a_end_description: a.description,
          b_end_rack_id: b.rack_id,
          b_end_description: b.description,
        });
        await recordVersion("CablingRequest", created);
        toast({ title: "Request created", description: b.rack_id ? number : `${number} · waiting for port assignment` });
      }
      onOpenChange(false);
      onSaved?.();
    } catch (err) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`bg-card border-border ${lacpActive ? "max-w-2xl" : "max-w-lg"}`}>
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
          <Field label="Purpose">
            <select
              value={form.purpose}
              onChange={(e) => {
                const p = e.target.value;
                setForm((f) => ({ ...f, purpose: p, category: p === "san" ? "san" : "network" }));
              }}
              className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono"
            >
              <option value="data">NETWORK · Data</option>
              <option value="hb">NETWORK · HB</option>
              <option value="backup">NETWORK · Backup</option>
              <option value="management">NETWORK · Management</option>
              <option value="san">SAN</option>
            </select>
          </Field>
          {!lacpActive ? (
            <>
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
                onChange={(v) => pickHostname("a", v)}
                placeholder="Search device hostname…"
              />
              <div className="grid grid-cols-2 gap-3">
                <Field label="A-End Interface"><Input value={form.a_end_interface} onChange={(e) => setForm({ ...form, a_end_interface: e.target.value })} className="mono" placeholder="10MGT#1" /></Field>
                <Field label="B-End Interface"><Input value={form.b_end_interface} onChange={(e) => setForm({ ...form, b_end_interface: e.target.value })} className="mono" placeholder="XGE1/0/17" /></Field>
              </div>
              {(aConflict || bConflict) && (
                <div className="space-y-1">
                  {aConflict && (
                    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] mono text-amber-300">
                      ⚠ {form.a_end_hostname} {form.a_end_interface} already used in {aConflict.reqId} ({aConflict.matchedEnd}) → other end: [{rackMap[aConflict.otherRackId]?.rack_code || "—"}] {aConflict.otherDesc || "—"}
                    </div>
                  )}
                  {bConflict && (
                    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] mono text-amber-300">
                      ⚠ {form.b_end_hostname} {form.b_end_interface} already used in {bConflict.reqId} ({bConflict.matchedEnd}) → other end: [{rackMap[bConflict.otherRackId]?.rack_code || "—"}] {bConflict.otherDesc || "—"}
                    </div>
                  )}
                </div>
              )}
              <HostnamePicker
                label="B-End Hostname"
                devices={bDevices}
                value={form.b_end_hostname}
                onChange={(v) => pickHostname("b", v)}
                placeholder="Search device hostname…"
              />
            </>
          ) : (
            <div className="space-y-3 max-h-[40vh] overflow-auto pr-1">
              {Array.from({ length: Math.min(Number(form.lacp_count), 50) }).map((_, i) => (
                <LacpMemberFields
                  key={i}
                  index={i}
                  member={(form.members || [])[i] || {}}
                  onChange={(m) => {
                    const arr = [...(form.members || [])];
                    arr[i] = m;
                    setForm({ ...form, members: arr });
                  }}
                  sortedRacks={sortedRacks}
                  devices={devices}
                  environment={form.environment}
                />
              ))}
            </div>
          )}
          <Field label="Cable Type">
            <select
              value={form.cable_type}
              onChange={(e) => setForm({ ...form, cable_type: e.target.value })}
              className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono"
            >
              {CABLE_TYPES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </Field>
          <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-3">
            <label className="flex items-center gap-2 text-xs mono uppercase tracking-wider cursor-pointer">
              <Checkbox checked={form.is_direct_patch} onCheckedChange={(v) => setForm({ ...form, is_direct_patch: !!v, lacp_required: false })} />
              Direct Patch (single A→B patch cord)
            </label>
            {form.is_direct_patch && (
              <Field label="Cable Length (m) *">
                <Input type="number" min="0.1" step="0.1" value={form.direct_cable_length} onChange={(e) => setForm({ ...form, direct_cable_length: e.target.value })} className="mono" placeholder="3" />
              </Field>
            )}
          </div>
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
              {!isEdit && !form.is_direct_patch && (
                <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-3">
                  <label className="flex items-center gap-2 text-xs mono uppercase tracking-wider cursor-pointer">
                    <Checkbox checked={form.lacp_required} onCheckedChange={(v) => {
                      const on = !!v;
                      const n = Math.min(Math.max(Number(form.lacp_count) || 2, 2), 50);
                      const prev = form.members || [];
                      const seed = {
                        a_end_rack_id: form.a_end_rack_id || "",
                        a_end_hostname: form.a_end_hostname || "",
                        a_end_interface: form.a_end_interface || "",
                        b_end_rack_id: form.b_end_rack_id || "",
                        b_end_hostname: form.b_end_hostname || "",
                        b_end_interface: form.b_end_interface || "",
                      };
                      const members = on
                        ? Array.from({ length: n }, (_, i) => (i === 0 ? (prev[0] && prev[0].a_end_rack_id ? prev[0] : seed) : prev[i] || {}))
                        : [];
                      setForm({ ...form, lacp_required: on, members });
                    }} />
                    Require LACP
                  </label>
                  {form.lacp_required && (
                    <Field label="Number of ports in LACP">
                      <Input type="number" min={2} max={50} value={form.lacp_count} onChange={(e) => {
                        const n = Math.min(Math.max(Number(e.target.value) || 2, 2), 50);
                        setForm({ ...form, lacp_count: n, members: Array.from({ length: n }, (_, i) => (form.members || [])[i] || {}) });
                      }} className="mono" />
                    </Field>
                  )}
                  {lacpActive && (
                    <p className="text-[11px] mono text-muted-foreground">Enter each member's A-end and B-end rack, device and interface above.</p>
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