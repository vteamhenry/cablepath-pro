import React, { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { base44 } from "@/api/base44Client";
import { PageHeader } from "@/pages/Dashboard";
import { StatusBadge, EnvBadge, ENVIRONMENTS, cableTypeLabel, parseEndpoint, STATUS_LABELS } from "@/lib/cabling";
import { Plus, Search, ArrowRight, Cable, Pencil, Trash2, Upload, Download, Tag, Wand2, Loader2, CheckCircle2, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/components/ui/use-toast";
import RequestFormDialog from "@/components/RequestFormDialog";
import ImportRequestsDialog from "@/components/ImportRequestsDialog";
import PatchCordCountDialog from "@/components/PatchCordCountDialog";
import ConfirmDialog from "@/components/ConfirmDialog";
import VersionHistoryDialog from "@/components/VersionHistoryDialog";
import { recordVersion } from "@/lib/versioning";

const descLabel = (desc) => {
  const toks = String(desc || "").trim().split(/\s+/);
  if (!toks.length || !toks[0]) return "";
  const host = toks[0];
  const port = toks[1] && !/^[[(]/.test(toks[1]) ? toks[1] : "";
  return port ? `${host} ${port}` : host;
};

export default function Requests() {
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editTarget, setEditTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [envFilter, setEnvFilter] = useState("all");
  const [exporting, setExporting] = useState(false);
  const [exportingLabels, setExportingLabels] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [assigning, setAssigning] = useState(false);
  const [approving, setApproving] = useState(false);
  const [countOpen, setCountOpen] = useState(false);
  const [historyFor, setHistoryFor] = useState(null);
  const [bulkStatusBusy, setBulkStatusBusy] = useState(false);
  const qc = useQueryClient();

  const exportRequests = async () => {
    setExporting(true);
    try {
      const res = await base44.functions.invoke("exportConnectionRequests", { request_ids: filtered.map((r) => r.id) });
      const data = res.data || res;
      if (data?.error) throw new Error(data.error);
      const binary = atob(data.file);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = data.filename || "connection-requests.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast({ title: "Export ready", description: `${data.count ?? 0} requests exported` });
    } catch (err) {
      toast({ title: "Export failed", description: err.message, variant: "destructive" });
    } finally {
      setExporting(false);
    }
  };

  const exportLabels = async () => {
    setExportingLabels(true);
    try {
      const res = await base44.functions.invoke("exportConnectionLabels", { request_ids: filtered.map((r) => r.id) });
      const data = res.data || res;
      if (data?.error) throw new Error(data.error);
      const binary = atob(data.file);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = data.filename || "cable-labels.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast({ title: "Labels exported", description: `${data.count ?? 0} end labels · ${data.interconnects ?? 0} interconnects` });
    } catch (err) {
      toast({ title: "Export failed", description: err.message, variant: "destructive" });
    } finally {
      setExportingLabels(false);
    }
  };

  const bulkAutoAssign = async () => {
    const ids = [...selected];
    if (!ids.length) return;
    setAssigning(true);
    try {
      const res = await base44.functions.invoke("bulkAutoAssign", { request_ids: ids });
      const data = res.data || res;
      if (data?.error) throw new Error(data.error);
      toast({ title: "Bulk auto-assign complete", description: `${data.designed ?? 0} designed · ${data.failed ?? 0} failed · ${data.skipped ?? 0} skipped` });
      setSelected(new Set());
      refresh();
    } catch (err) {
      toast({ title: "Auto-assign failed", description: err.message, variant: "destructive" });
    } finally {
      setAssigning(false);
    }
  };

  const bulkApprove = async () => {
    const ids = [...selected];
    if (!ids.length) return;
    const approvable = filtered.filter((r) => selected.has(r.id) && r.status === "designed");
    if (!approvable.length) {
      toast({ title: "Nothing to approve", description: "Select requests in 'designed' status.", variant: "destructive" });
      return;
    }
    setApproving(true);
    try {
      const updated = await Promise.all(approvable.map((r) => base44.entities.CablingRequest.update(r.id, { status: "approved" })));
      for (const r of updated) await recordVersion("CablingRequest", r);
      toast({ title: "Bulk approve complete", description: `${approvable.length} approved` });
      setSelected(new Set());
      refresh();
    } catch (err) {
      toast({ title: "Approve failed", description: err.message, variant: "destructive" });
    } finally {
      setApproving(false);
    }
  };

  const bulkSetStatus = async (status) => {
    const ids = [...selected];
    if (!ids.length) return;
    setBulkStatusBusy(true);
    try {
      const targets = filtered.filter((r) => selected.has(r.id));
      const updated = await Promise.all(targets.map((r) => base44.entities.CablingRequest.update(r.id, { status })));
      for (const r of updated) await recordVersion("CablingRequest", r);
      toast({ title: "Bulk status update", description: `${targets.length} request${targets.length > 1 ? "s" : ""} → ${STATUS_LABELS[status] || status}` });
      setSelected(new Set());
      refresh();
    } catch (err) {
      toast({ title: "Update failed", description: err.message, variant: "destructive" });
    } finally {
      setBulkStatusBusy(false);
    }
  };

  const { data, isLoading } = useQuery({
    queryKey: ["requests-page"],
    queryFn: async () => {
      const racks = await base44.entities.Rack.list();
      const requests = [];
      const seen = new Set();
      let skip = 0;
      while (true) {
        const batch = await base44.entities.CablingRequest.list("-created_date", 200, skip);
        for (const r of batch) if (!seen.has(r.id)) { seen.add(r.id); requests.push(r); }
        if (batch.length < 200) break;
        skip += 200;
        if (skip > 6000) break;
      }
      const conns = [];
      const cseen = new Set();
      let cskip = 0;
      while (true) {
        const batch = await base44.entities.Connection.list(null, 2000, cskip);
        for (const c of batch) if (!cseen.has(c.id)) { cseen.add(c.id); conns.push(c); }
        if (batch.length < 2000) break;
        cskip += 2000;
        if (cskip > 20000) break;
      }
      const connsByReq = {};
      conns.forEach((c) => { if (c.request_id) (connsByReq[c.request_id] = connsByReq[c.request_id] || []).push(c); });

      // Patch-cord count per request = number of distinct racks (hubs) in its
      // designed path: same rack = 1, 2 hubs = 2, 3 hubs = 3, etc. Each rack in
      // the path needs one front-rear jumper patch cord.
      const panels = await base44.entities.Panel.list();
      const ports = [];
      const pseen = new Set();
      let pskip = 0;
      while (true) {
        const batch = await base44.entities.Port.list(null, 2000, pskip);
        for (const p of batch) if (!pseen.has(p.id)) { pseen.add(p.id); ports.push(p); }
        if (batch.length < 2000) break;
        pskip += 2000;
        if (pskip > 20000) break;
      }
      const panelRack = {};
      panels.forEach((p) => { panelRack[p.id] = p.rack_id; });
      const portRack = {};
      ports.forEach((p) => { portRack[p.id] = panelRack[p.panel_id]; });
      const reqById = {};
      requests.forEach((r) => { reqById[r.id] = r; });
      const patchByReq = {};
      Object.entries(connsByReq).forEach(([rid, list]) => {
        if (reqById[rid]?.is_direct_patch) { patchByReq[rid] = 1; return; }
        const racks = new Set();
        for (const c of list) {
          if (c.from_port_id && portRack[c.from_port_id]) racks.add(portRack[c.from_port_id]);
          if (c.to_port_id && portRack[c.to_port_id]) racks.add(portRack[c.to_port_id]);
        }
        patchByReq[rid] = racks.size;
      });

      return { requests, racks, patchByReq };
    },
  });

  const rackMap = useMemo(() => {
    const m = {}; (data?.racks || []).forEach((r) => (m[r.id] = r)); return m;
  }, [data?.racks]);

  const duplicateReqIds = useMemo(() => {
    const map = new Map();
    for (const r of (data?.requests || [])) {
      if (r.status === "cancelled") continue;
      for (const end of ["a", "b"]) {
        const ep = parseEndpoint(end === "a" ? r.a_end_description : r.b_end_description);
        if (!ep?.host || !ep?.iface) continue;
        const key = `${ep.host}||${ep.iface}`;
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(r.id);
      }
    }
    const dupIds = new Set();
    for (const [, ids] of map) if (ids.length > 1) ids.forEach((id) => dupIds.add(id));
    return dupIds;
  }, [data?.requests]);

  const patchByReq = data?.patchByReq || {};
  const patchCount = (r) => patchByReq[r.id] || 0;

  const filtered = useMemo(() => {
    let list = data?.requests || [];
    if (filter !== "all") list = list.filter((r) => r.status === filter);
    if (envFilter !== "all") list = list.filter((r) => {
      const env = r.environment || rackMap[r.a_end_rack_id]?.environment || rackMap[r.b_end_rack_id]?.environment;
      return env === envFilter;
    });
    if (search) {
      const s = search.toLowerCase();
      list = list.filter((r) =>
        r.request_number?.toLowerCase().includes(s) ||
        r.id?.toLowerCase().includes(s) ||
        r.request_date?.toLowerCase().includes(s) ||
        rackMap[r.a_end_rack_id]?.rack_code?.toLowerCase().includes(s) ||
        rackMap[r.b_end_rack_id]?.rack_code?.toLowerCase().includes(s) ||
        r.a_end_description?.toLowerCase().includes(s) ||
        r.b_end_description?.toLowerCase().includes(s)
      );
    }
    list = [...list].sort((a, b) => {
      const da = a.request_date || "";
      const db = b.request_date || "";
      if (da !== db) return da > db ? -1 : 1;
      return (a.id || "") < (b.id || "") ? -1 : 1;
    });
    return list;
  }, [data, filter, envFilter, search]);

  const refresh = () => {
    qc.invalidateQueries(["requests-page"]);
    qc.invalidateQueries(["racks-page"]);
    qc.invalidateQueries(["work-orders-page"]);
  };

  const deleteRequest = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const conns = await base44.entities.Connection.filter({ request_id: deleteTarget.id });
      const imported = conns.filter((c) => c.origin === "imported");
      const created = conns.filter((c) => c.origin !== "imported");
      // Unassign installed backbone cables — keep the cables and their port status intact
      if (imported.length) {
        await base44.entities.Connection.updateMany(
          { request_id: deleteTarget.id, origin: "imported" },
          { $unset: { request_id: "" } }
        );
      }
      // Release ports and remove request-created connections
      for (const c of created) {
        if (c.from_port_id) await base44.entities.Port.update(c.from_port_id, { status: "available", label: "", connected_port_id: "" });
        if (c.to_port_id) await base44.entities.Port.update(c.to_port_id, { status: "available", label: "", connected_port_id: "" });
      }
      if (created.length) await base44.entities.Connection.deleteMany({ request_id: deleteTarget.id, origin: "request" });
      await base44.entities.CablingRequest.delete(deleteTarget.id);
      toast({ title: "Request deleted", description: deleteTarget.request_number });
      setDeleteTarget(null);
      refresh();
    } catch (err) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setDeleting(false);
    }
  };

  if (isLoading) return <div className="h-8 w-48 bg-muted/40 rounded animate-pulse" />;

  const racks = data?.racks || [];
  const designedSelected = filtered.filter((r) => selected.has(r.id) && r.status === "designed").length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Connection Requests"
        subtitle="Customer requirements from A-end to B-end"
        action={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={exportRequests} disabled={exporting}>
              <Download className="w-4 h-4 mr-1" /> Export
            </Button>
            <Button size="sm" variant="outline" onClick={exportLabels} disabled={exportingLabels}>
              <Tag className="w-4 h-4 mr-1" /> Labels
            </Button>
            <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>
              <Upload className="w-4 h-4 mr-1" /> Import
            </Button>
            <Button size="sm" className="bg-accent text-accent-foreground hover:bg-accent/90" onClick={() => setAddOpen(true)}>
              <Plus className="w-4 h-4 mr-1" /> New Request
            </Button>
          </div>
        }
      />

      <RequestFormDialog
        open={addOpen || !!editTarget}
        onOpenChange={(o) => { if (!o) { setAddOpen(false); setEditTarget(null); } }}
        racks={racks}
        existing={data?.requests || []}
        initial={editTarget}
        onSaved={refresh}
      />
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}
        title="Delete connection request?"
        description={deleteTarget ? `This will permanently delete ${deleteTarget.request_number} and release its assigned cables/ports.` : ""}
        busy={deleting}
        onConfirm={deleteRequest}
      />
      <ImportRequestsDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onSaved={refresh}
      />
      <PatchCordCountDialog
        open={countOpen}
        onOpenChange={setCountOpen}
        requests={(data?.requests || []).filter((r) => selected.has(r.id))}
        patchByReq={patchByReq}
      />
      <VersionHistoryDialog
        entityType="CablingRequest"
        recordId={historyFor?.id}
        current={historyFor}
        open={!!historyFor}
        onOpenChange={(o) => !o && setHistoryFor(null)}
        onRestored={refresh}
      />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search request, rack or device…"
            className="mono pl-9"
          />
        </div>
        <div className="flex gap-1 bg-muted/30 rounded-lg p-1 flex-wrap">
          {["all", "waiting_for_port", "new", "designed", "approved", "in_progress", "completed", "investigating", "cancelled"].map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-3 py-1.5 rounded-md text-xs mono uppercase tracking-wider transition-colors ${
                filter === f ? "bg-accent/15 text-accent" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {f === "all" ? "All" : (STATUS_LABELS[f] || f)}
            </button>
          ))}
        </div>
        <div className="flex gap-1 bg-muted/30 rounded-lg p-1">
          {["all", ...ENVIRONMENTS].map((f) => (
            <button
              key={f}
              onClick={() => setEnvFilter(f)}
              className={`px-3 py-1.5 rounded-md text-xs mono uppercase tracking-wider transition-colors ${
                envFilter === f ? "bg-accent/15 text-accent" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {f}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 ml-auto">
          <label className="flex items-center gap-2 text-xs mono uppercase tracking-wider text-muted-foreground cursor-pointer select-none">
            <Checkbox
              checked={filtered.length > 0 && filtered.every((r) => selected.has(r.id))}
              onCheckedChange={(v) => {
                const next = new Set(selected);
                if (v) filtered.forEach((r) => next.add(r.id));
                else filtered.forEach((r) => next.delete(r.id));
                setSelected(next);
              }}
            />
            Select all
          </label>
          {selected.size > 0 && (
            <>
              <Button size="sm" variant="outline" onClick={() => setCountOpen(true)}>
                <Cable className="w-4 h-4 mr-1" /> Count ({selected.size})
              </Button>
              <Button size="sm" className="bg-accent text-accent-foreground hover:bg-accent/90" onClick={bulkAutoAssign} disabled={assigning}>
                {assigning ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Wand2 className="w-4 h-4 mr-1" />}
                Auto-Assign ({selected.size})
              </Button>
              {designedSelected > 0 && (
                <Button size="sm" variant="outline" onClick={bulkApprove} disabled={approving}>
                  {approving ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <CheckCircle2 className="w-4 h-4 mr-1" />}
                  Approve ({designedSelected})
                </Button>
              )}
              <select
                value=""
                disabled={bulkStatusBusy}
                onChange={(e) => { const v = e.target.value; if (v) bulkSetStatus(v); }}
                className="h-8 rounded-md border border-input bg-card px-2 text-xs mono disabled:opacity-50"
                title="Set status for selected requests"
              >
                <option value="">Set status…</option>
                {["new", "designed", "approved", "in_progress", "completed", "investigating", "cancelled"].map((s) => (
                  <option key={s} value={s}>{STATUS_LABELS[s] || s}</option>
                ))}
              </select>
            </>
          )}
        </div>
      </div>

      {/* List */}
      <div className="space-y-2">
        {filtered.length ? filtered.map((r) => (
          <Link key={r.id} to={`/requests/${r.id}`} className="block">
            <div className="tech-card rounded-xl p-4 hover:border-accent/30 transition-colors group">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
                <div onClick={(e) => { e.preventDefault(); e.stopPropagation(); }} className="shrink-0">
                  <Checkbox
                    checked={selected.has(r.id)}
                    onCheckedChange={(v) => {
                      const next = new Set(selected);
                      if (v) next.add(r.id); else next.delete(r.id);
                      setSelected(next);
                    }}
                  />
                </div>
                <div className="mono text-xs text-muted-foreground w-28 hidden sm:block shrink-0">{r.request_number}</div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 sm:hidden">
                    <span className="mono text-xs text-muted-foreground">{r.request_number}</span>
                    <StatusBadge status={r.status} />
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium mono">{rackMap[r.a_end_rack_id]?.rack_code || "—"}</span>
                    <ArrowRight className="w-3 h-3 text-muted-foreground" />
                    <span className="font-medium mono">{rackMap[r.b_end_rack_id]?.rack_code || "—"}</span>
                    {r.environment && <EnvBadge environment={r.environment} />}
                    <span className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] mono uppercase border border-border bg-muted/30 text-foreground/80"><Cable className="w-3 h-3" />{patchCount(r)} PC</span>
                    {r.is_direct_patch && <span className="px-1.5 py-0.5 rounded text-[10px] mono uppercase border border-accent/30 bg-accent/10 text-accent">Direct · {r.direct_cable_length || 0}m</span>}
                    {duplicateReqIds.has(r.id) && <span className="px-1.5 py-0.5 rounded text-[10px] mono uppercase border border-amber-500/30 bg-amber-500/10 text-amber-300">Duplicate Port</span>}
                    {r.lacp?.length > 1 && <span className="px-1.5 py-0.5 rounded text-[10px] mono uppercase border border-violet-500/30 bg-violet-500/10 text-violet-400">LACP·{r.lacp.length}</span>}
                  </div>
                  <div className="flex items-center gap-2 mt-1 text-[11px] mono text-muted-foreground">
                    <span className="uppercase">{cableTypeLabel(r.cable_type)}</span>
                    {r.request_date && (<><span className="text-border">·</span><span>{r.request_date}</span></>)}
                  </div>
                  <div className="flex items-center gap-2 mt-0.5 text-[11px] mono text-foreground/75 min-w-0">
                    <span className="truncate">{descLabel(r.a_end_description) || "—"}</span>
                    <ArrowRight className="w-3 h-3 text-muted-foreground shrink-0" />
                    <span className="truncate">{descLabel(r.b_end_description) || "—"}</span>
                  </div>
                </div>
                <div className="hidden sm:flex items-center gap-3 shrink-0">
                  <StatusBadge status={r.status} />
                  <div className="flex gap-1 ml-1" onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}>
                    <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setHistoryFor(r)} title="Version history">
                      <History className="w-3.5 h-3.5" />
                    </Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setEditTarget(r)}>
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8 hover:text-destructive" onClick={() => setDeleteTarget(r)}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-1 sm:hidden" onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}>
                  <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setHistoryFor(r)} title="Version history">
                    <History className="w-3.5 h-3.5" />
                  </Button>
                  <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setEditTarget(r)}>
                    <Pencil className="w-3.5 h-3.5" />
                  </Button>
                  <Button size="icon" variant="ghost" className="h-8 w-8 hover:text-destructive" onClick={() => setDeleteTarget(r)}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          </Link>
        )) : (
          <div className="tech-card rounded-xl p-12 text-center text-muted-foreground">
            <Cable className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="text-sm">No requests found.</p>
          </div>
        )}
      </div>
    </div>
  );
}