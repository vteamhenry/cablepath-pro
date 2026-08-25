import React, { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { PageHeader } from "@/pages/Dashboard";
import { EnvBadge } from "@/lib/cabling";
import { Plus, Cpu, Trash2, Pencil, Search, Shield, Server, HardDrive, Network, Download, Upload, History, Router, Cable, Scale, CircleDot, Wifi } from "lucide-react";
import DeviceFormDialog from "@/components/DeviceFormDialog";
import DevicePortDetailsDialog from "@/components/DevicePortDetailsDialog";
import ImportDevicesDialog from "@/components/ImportDevicesDialog";
import ConfirmDialog from "@/components/ConfirmDialog";
import VersionHistoryDialog from "@/components/VersionHistoryDialog";
import { recordVersion } from "@/lib/versioning";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/use-toast";

const DEVICE_TYPES = [
  { value: "switch", label: "Network Switch", icon: Network, color: "bg-sky-500/15 text-sky-300 border-sky-500/25" },
  { value: "firewall", label: "Firewall", icon: Shield, color: "bg-red-500/15 text-red-300 border-red-500/25" },
  { value: "server", label: "Server", icon: Server, color: "bg-violet-500/15 text-violet-300 border-violet-500/25" },
  { value: "storage", label: "Storage", icon: HardDrive, color: "bg-emerald-500/15 text-emerald-300 border-emerald-500/25" },
  { value: "router", label: "Router", icon: Router, color: "bg-blue-500/15 text-blue-300 border-blue-500/25" },
  { value: "san_switch", label: "SAN Switch", icon: Cable, color: "bg-cyan-500/15 text-cyan-300 border-cyan-500/25" },
  { value: "load_balancer", label: "Load Balancer", icon: Scale, color: "bg-teal-500/15 text-teal-300 border-teal-500/25" },
  { value: "modem", label: "Modem", icon: Wifi, color: "bg-amber-500/15 text-amber-300 border-amber-500/25" },
];

const ENV_FILTERS = ["all", "PRD", "UAT", "DR"];

function DeviceTypeBadge({ type }) {
  const t = DEVICE_TYPES.find((d) => d.value === type) || DEVICE_TYPES[0];
  const Icon = t.icon;
  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] mono uppercase tracking-wider border ${t.color}`}>
      <Icon className="w-3 h-3" />{t.label}
    </span>
  );
}

export default function Devices() {
  const qc = useQueryClient();
  const [envFilter, setEnvFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [toDelete, setToDelete] = useState(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [historyFor, setHistoryFor] = useState(null);
  const [portsFor, setPortsFor] = useState(null);

  const { data, isLoading } = useQuery({
    queryKey: ["devices-page"],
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
      const [devices, racks] = await Promise.all([
        fetchAll(base44.entities.Device),
        base44.entities.Rack.list(),
      ]);
      return { devices, racks };
    },
  });

  const rackById = useMemo(() => {
    const m = {}; (data?.racks || []).forEach((r) => (m[r.id] = r)); return m;
  }, [data?.racks]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.devices || []).filter((d) => {
      if (envFilter !== "all" && d.environment !== envFilter) return false;
      if (typeFilter !== "all" && d.device_type !== typeFilter) return false;
      if (q) {
        const hay = [d.hostname, d.alt_hostname, d.brand, d.model, d.serial_number, rackById[d.rack_id]?.rack_code, d.ru].filter(Boolean).join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => (a.hostname || "").localeCompare(b.hostname || ""));
  }, [data?.devices, envFilter, typeFilter, search, rackById]);

  const counts = useMemo(() => {
    const c = { all: (data?.devices || []).length, switch: 0, firewall: 0, server: 0, storage: 0 };
    (data?.devices || []).forEach((d) => (c[d.device_type] = (c[d.device_type] || 0) + 1));
    return c;
  }, [data?.devices]);

  const refresh = () => qc.invalidateQueries(["devices-page"]);

  const save = async (payload) => {
    setBusy(true);
    try {
      if (editing) {
        const updated = await base44.entities.Device.update(editing.id, payload);
        await recordVersion("Device", updated);
        toast({ title: "Device updated" });
      } else {
        const created = await base44.entities.Device.create(payload);
        await recordVersion("Device", created);
        toast({ title: "Device added" });
      }
      setFormOpen(false);
      setEditing(null);
      refresh();
    } catch (err) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!toDelete) return;
    setBusy(true);
    try {
      await base44.entities.Device.delete(toDelete.id);
      toast({ title: "Device deleted" });
      setToDelete(null);
      refresh();
    } catch (err) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const exportDevices = async () => {
    setExporting(true);
    try {
      const res = await base44.functions.invoke("exportDevices", {});
      const data = res.data || res;
      if (data?.error) throw new Error(data.error);
      const binary = atob(data.file);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = data.filename || "devices.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast({ title: "Export ready", description: `${data.count ?? 0} devices exported` });
    } catch (err) {
      toast({ title: "Export failed", description: err.message, variant: "destructive" });
    } finally {
      setExporting(false);
    }
  };

  if (isLoading) return <div className="h-8 w-48 bg-muted/40 rounded animate-pulse" />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Devices"
        subtitle="Equipment inventory — switches, firewalls, servers & storage"
        action={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={exportDevices} disabled={exporting}>
              <Download className="w-4 h-4 mr-1" /> Export
            </Button>
            <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>
              <Upload className="w-4 h-4 mr-1" /> Import
            </Button>
            <Button size="sm" className="bg-accent text-accent-foreground hover:bg-accent/90" onClick={() => { setEditing(null); setFormOpen(true); }}>
              <Plus className="w-4 h-4 mr-1" /> Add Device
            </Button>
          </div>
        }
      />

      {/* Type summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-3">
        <SummaryCard label="Total" value={counts.all} active={typeFilter === "all"} onClick={() => setTypeFilter("all")} />
        {DEVICE_TYPES.map((t) => (
          <SummaryCard key={t.value} label={t.label + "s"} value={counts[t.value] || 0} active={typeFilter === t.value} onClick={() => setTypeFilter(t.value)} icon={t.icon} />
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <span className="text-[11px] mono text-muted-foreground uppercase tracking-wider">Env</span>
          <div className="flex gap-1 bg-muted/30 rounded-lg p-1">
            {ENV_FILTERS.map((f) => (
              <button key={f} onClick={() => setEnvFilter(f)} className={`px-3 py-1.5 rounded-md text-xs mono uppercase tracking-wider transition-colors ${envFilter === f ? "bg-accent/15 text-accent" : "text-muted-foreground hover:text-foreground"}`}>{f}</button>
            ))}
          </div>
        </div>
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search hostname, S/N, brand, model, rack…" className="pl-9 mono" />
        </div>
      </div>

      {/* Table */}
      <div className="tech-card rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[11px] mono text-muted-foreground uppercase tracking-wider">
                <th className="px-4 py-3 font-medium">Hostname</th>
                <th className="px-4 py-3 font-medium">Alt Hostname</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Env</th>
                <th className="px-4 py-3 font-medium">Rack</th>
                <th className="px-4 py-3 font-medium">RU</th>
                <th className="px-4 py-3 font-medium">Brand</th>
                <th className="px-4 py-3 font-medium">Model</th>
                <th className="px-4 py-3 font-medium">S/N</th>
                <th className="px-4 py-3 font-medium">Cable Side</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length ? filtered.map((d) => (
                <tr key={d.id} className="border-b border-border/60 hover:bg-muted/20 transition-colors">
                  <td className="px-4 py-3 mono font-medium">{d.hostname || "—"}</td>
                  <td className="px-4 py-3 mono text-muted-foreground">{d.alt_hostname || "—"}</td>
                  <td className="px-4 py-3"><DeviceTypeBadge type={d.device_type} /></td>
                  <td className="px-4 py-3">{d.environment ? <EnvBadge environment={d.environment} /> : "—"}</td>
                  <td className="px-4 py-3 mono">{rackById[d.rack_id]?.rack_code || "—"}</td>
                  <td className="px-4 py-3 mono text-muted-foreground">{d.ru || "—"}</td>
                  <td className="px-4 py-3">{d.brand || "—"}</td>
                  <td className="px-4 py-3 text-muted-foreground">{d.model || "—"}</td>
                  <td className="px-4 py-3 mono text-muted-foreground">{d.serial_number || "—"}</td>
                  <td className="px-4 py-3">
                    <span className={`text-[10px] mono uppercase px-1.5 py-0.5 rounded border ${d.cable_side === "rear" ? "bg-violet-500/15 text-violet-300 border-violet-500/25" : "bg-sky-500/15 text-sky-300 border-sky-500/25"}`}>{d.cable_side || "front"}</span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <Button size="icon" variant="ghost" className="h-8 w-8 text-accent hover:bg-accent/15 hover:text-accent" onClick={() => setPortsFor(d)} title="View port details">
                        <CircleDot className="w-4 h-4" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setHistoryFor(d)} title="Version history">
                        <History className="w-3.5 h-3.5" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => { setEditing(d); setFormOpen(true); }}>
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-red-400" onClick={() => setToDelete(d)}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </td>
                </tr>
              )) : (
                <tr>
                  <td colSpan={11} className="px-4 py-12 text-center text-muted-foreground">
                    <Cpu className="w-10 h-10 mx-auto mb-3 opacity-40" />
                    <p className="text-sm">{search || envFilter !== "all" || typeFilter !== "all" ? "No devices match the current filters." : "No devices yet. Click \"Add Device\" to get started."}</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <DeviceFormDialog open={formOpen} onOpenChange={(o) => { setFormOpen(o); if (!o) setEditing(null); }} device={editing} racks={data?.racks || []} onSaved={save} />
      <ImportDevicesDialog open={importOpen} onOpenChange={setImportOpen} onSaved={refresh} />
      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} title="Delete device" description={toDelete ? `Remove ${toDelete.hostname} from the inventory?` : ""} busy={busy} onConfirm={remove} />
      <VersionHistoryDialog
        entityType="Device"
        recordId={historyFor?.id}
        current={historyFor}
        open={!!historyFor}
        onOpenChange={(o) => !o && setHistoryFor(null)}
        onRestored={refresh}
      />
      <DevicePortDetailsDialog device={portsFor} racks={data?.racks || []} onClose={() => setPortsFor(null)} />
    </div>
  );
}

function SummaryCard({ label, value, active, onClick, icon: Icon }) {
  return (
    <button onClick={onClick} className={`tech-card rounded-xl p-4 text-left transition-all ${active ? "border-accent/30 ring-1 ring-accent/20" : "hover:border-border"}`}>
      <div className="flex items-center gap-2 text-[11px] mono text-muted-foreground uppercase tracking-wider">
        {Icon && <Icon className="w-3.5 h-3.5" />}{label}
      </div>
      <div className="mt-1 text-2xl mono font-semibold">{value}</div>
    </button>
  );
}