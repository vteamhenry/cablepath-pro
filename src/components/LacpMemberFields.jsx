import React, { useMemo } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import HostnamePicker from "@/components/HostnamePicker";

// One row of the LACP bundle — collects the A-end and B-end rack, device
// (hostname) and interface for a single member connection request.
export default function LacpMemberFields({ index, member, onChange, sortedRacks, devices, environment }) {
  const aDevices = useMemo(() => {
    if (member.a_end_rack_id) return devices.filter((d) => d.rack_id === member.a_end_rack_id);
    if (environment) return devices.filter((d) => d.environment === environment);
    return devices;
  }, [devices, member.a_end_rack_id, environment]);
  const bDevices = useMemo(() => {
    if (member.b_end_rack_id) return devices.filter((d) => d.rack_id === member.b_end_rack_id);
    if (environment) return devices.filter((d) => d.environment === environment);
    return devices;
  }, [devices, member.b_end_rack_id, environment]);

  const set = (key, val) => onChange({ ...member, [key]: val });

  // When a hostname is chosen, auto-fill that end's rack from the device record.
  const pickHost = (side, hostname) => {
    const hostKey = side === "a" ? "a_end_hostname" : "b_end_hostname";
    const rackKey = side === "a" ? "a_end_rack_id" : "b_end_rack_id";
    const dev = devices.find((d) => d.hostname === hostname);
    if (dev) {
      onChange({ ...member, [hostKey]: hostname, [rackKey]: dev.rack_id || "" });
    } else {
      onChange({ ...member, [hostKey]: hostname });
    }
  };

  return (
    <div className="rounded-lg border border-border bg-muted/10 p-3 space-y-3">
      <div className="text-[11px] mono text-muted-foreground uppercase tracking-wider">LACP Member {index + 1}</div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="space-y-2">
          <div className="space-y-1.5">
            <Label className="text-[10px] mono text-muted-foreground uppercase">A-End Rack</Label>
            <select value={member.a_end_rack_id || ""} onChange={(e) => set("a_end_rack_id", e.target.value)} className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono">
              <option value="">Select rack…</option>
              {sortedRacks.map((r) => <option key={r.id} value={r.id}>[{r.environment}] {r.rack_code}</option>)}
            </select>
          </div>
          <HostnamePicker label="A-End Hostname" devices={aDevices} value={member.a_end_hostname || ""} onChange={(v) => pickHost("a", v)} placeholder="Search device…" />
          <div className="space-y-1.5">
            <Label className="text-[10px] mono text-muted-foreground uppercase">A-End Interface</Label>
            <Input value={member.a_end_interface || ""} onChange={(e) => set("a_end_interface", e.target.value)} className="mono" placeholder="10MGT#1" />
          </div>
        </div>
        <div className="space-y-2">
          <div className="space-y-1.5">
            <Label className="text-[10px] mono text-muted-foreground uppercase">B-End Rack</Label>
            <select value={member.b_end_rack_id || ""} onChange={(e) => set("b_end_rack_id", e.target.value)} className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono">
              <option value="">Not assigned yet</option>
              {sortedRacks.map((r) => <option key={r.id} value={r.id}>[{r.environment}] {r.rack_code}</option>)}
            </select>
          </div>
          <HostnamePicker label="B-End Hostname" devices={bDevices} value={member.b_end_hostname || ""} onChange={(v) => pickHost("b", v)} placeholder="Search device…" />
          <div className="space-y-1.5">
            <Label className="text-[10px] mono text-muted-foreground uppercase">B-End Interface</Label>
            <Input value={member.b_end_interface || ""} onChange={(e) => set("b_end_interface", e.target.value)} className="mono" placeholder="XGE1/0/17" />
          </div>
        </div>
      </div>
    </div>
  );
}