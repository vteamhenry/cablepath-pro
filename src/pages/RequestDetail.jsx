import React, { useState, useMemo } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { StatusBadge, designCablingPath, designDirectPatch, buildPatchLabels, nextOrderNumber, EnvBadge, cableTypeLabel, parseEndpoint } from "@/lib/cabling";
import { ArrowLeft, ArrowRight, Wand2, CheckCircle2, User, Calendar, Trash2, Loader2, Route, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";
import MultiHopDialog from "@/components/MultiHopDialog";
import VersionHistoryDialog from "@/components/VersionHistoryDialog";
import { recordVersion } from "@/lib/versioning";
import FloorPlanView from "@/components/FloorPlanView";
import { Map as MapIcon } from "lucide-react";

export default function RequestDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [designing, setDesigning] = useState(false);
  const [woOpen, setWoOpen] = useState(false);
  const [multiHopOpen, setMultiHopOpen] = useState(false);
  const [selectedIntermediates, setSelectedIntermediates] = useState([]);
  const [directPrompt, setDirectPrompt] = useState(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["request-detail", id],
    queryFn: async () => {
      const fetchAll = async (entity, size = 2000) => {
        const out = []; let skip = 0;
        const seen = new Set();
        while (true) {
          const batch = await entity.list("-created_date", size, skip);
          for (const item of batch) {
            if (!seen.has(item.id)) { seen.add(item.id); out.push(item); }
          }
          if (batch.length < size) break;
          skip += size; if (skip > 20000) break;
        }
        return out;
      };
      const [request, racks, panels, ports, allConnections, workOrders, allRequests, allWO] = await Promise.all([
        base44.entities.CablingRequest.get(id),
        base44.entities.Rack.list(),
        base44.entities.Panel.list(),
        fetchAll(base44.entities.Port),
        fetchAll(base44.entities.Connection),
        base44.entities.WorkOrder.filter({ request_id: id }),
        base44.entities.CablingRequest.list(),
        base44.entities.WorkOrder.list(),
      ]);
      return { request, racks, panels, ports, allConnections, workOrders, allRequests, allWO };
    },
  });

  const rackMap = useMemo(() => {
    const m = {}; (data?.racks || []).forEach((r) => (m[r.id] = r)); return m;
  }, [data?.racks]);
  const portMap = useMemo(() => {
    const m = {}; (data?.ports || []).forEach((p) => (m[p.id] = p)); return m;
  }, [data?.ports]);
  const panelMap = useMemo(() => {
    const m = {}; (data?.panels || []).forEach((p) => (m[p.id] = p)); return m;
  }, [data?.panels]);
  const reqMap = useMemo(() => {
    const m = {}; (data?.allRequests || []).forEach((x) => (m[x.id] = x)); return m;
  }, [data?.allRequests]);

  if (isLoading) return <div className="h-8 w-48 bg-muted/40 rounded animate-pulse" />;

  const r = data?.request;
  if (!r) return <div className="text-muted-foreground">Request not found.</div>;

  const aRack = rackMap[r.a_end_rack_id];
  const bRack = rackMap[r.b_end_rack_id];
  const connections = (data?.allConnections || []).filter((c) => c.request_id === id);
  const sortedConns = [...connections].sort((a, b) => a.sequence - b.sequence);
  const computedLabels = (!r.a_end_label && !r.b_end_label && sortedConns.length)
    ? buildPatchLabels({ conns: sortedConns, portById: portMap, panelById: panelMap, aEndRackId: r.a_end_rack_id, aEndDescription: r.a_end_description, bEndDescription: r.b_end_description })
    : { a: "", b: "" };
  const aEndLabel = r.a_end_label || computedLabels.a;
  const bEndLabel = r.b_end_label || computedLabels.b;

  const designPath = async (intermediatePanelIds = []) => {
    setDesigning(true);
    try {
      const intermediatePanels = intermediatePanelIds
        .map((pid) => data.panels.find((p) => p.id === pid))
        .filter(Boolean);
      const result = await designCablingPath({ request: r, panels: data.panels, ports: data.ports, connections: data.allConnections, intermediatePanels });
      if (result.error) { setDirectPrompt(result.error); return; }
      // Assign existing installed cables to this request; create new records only for
      // same-rack direct / manual multi-hop segments (which have no connection_id).
      for (const c of result.connections) {
        if (c.connection_id) {
          await base44.entities.Connection.update(c.connection_id, {
            request_id: r.id,
            sequence: c.sequence,
          });
        } else {
          await base44.entities.Connection.create({
            request_id: r.id,
            from_port_id: c.from_port.id,
            to_port_id: c.to_port.id,
            sequence: c.sequence,
            connection_type: c.connection_type,
            status: "planned",
            label: c.label,
            origin: "request",
          });
        }
      }
      // Reserve ports only for newly created (non-installed) segments
      for (const p of result.portsToReserve) {
        await base44.entities.Port.update(p.id, { status: "reserved", label: p.label, connected_port_id: p.connected_port_id });
      }
      // Update request status
      const designedReq = await base44.entities.CablingRequest.update(r.id, { status: "designed" });
      await recordVersion("CablingRequest", designedReq);
      const hopCount = result.connections.length;
      toast({ title: "Path designed", description: `${hopCount} hop${hopCount > 1 ? "s" : ""} routed via installed mapping` });
      setMultiHopOpen(false);
      setSelectedIntermediates([]);
      qc.invalidateQueries(["request-detail", id]);
      qc.invalidateQueries(["requests-page"]);
      qc.invalidateQueries(["racks-page"]);
    } catch (err) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setDesigning(false);
    }
  };

  const applyDirectPatch = async () => {
    setDirectPrompt(null);
    setDesigning(true);
    try {
      const result = designDirectPatch({ request: r, panels: data.panels, ports: data.ports });
      if (result.error) { toast({ title: "Cannot apply direct patch", description: result.error, variant: "destructive" }); return; }
      for (const c of result.connections) {
        await base44.entities.Connection.create({
          request_id: r.id,
          from_port_id: c.from_port.id,
          to_port_id: c.to_port.id,
          sequence: c.sequence,
          connection_type: c.connection_type,
          status: "planned",
          label: c.label,
          origin: "request",
        });
      }
      for (const p of result.portsToReserve) {
        await base44.entities.Port.update(p.id, { status: "reserved", label: p.label, connected_port_id: p.connected_port_id });
      }
      // Direct patch labels show only the A-end and B-end device info.
      const { host: hostA, iface: ifA } = parseEndpoint(r.a_end_description);
      const { host: hostB, iface: ifB } = parseEndpoint(r.b_end_description);
      const aEndLabel = `${hostA} ${ifA}`.trim() + (hostB ? ` → ${hostB} ${ifB}`.trim() : "");
      const bEndLabel = `${hostB} ${ifB}`.trim() + (hostA ? ` → ${hostA} ${ifA}`.trim() : "");
      const designedReq = await base44.entities.CablingRequest.update(r.id, { status: "designed", a_end_label: aEndLabel, b_end_label: bEndLabel });
      await recordVersion("CablingRequest", designedReq);
      toast({ title: "Direct patch applied", description: "1 hop · A→B direct" });
      qc.invalidateQueries(["request-detail", id]);
      qc.invalidateQueries(["requests-page"]);
      qc.invalidateQueries(["racks-page"]);
    } catch (err) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setDesigning(false);
    }
  };

  const approve = async () => {
    const updatedReq = await base44.entities.CablingRequest.update(r.id, { status: "approved" });
    await recordVersion("CablingRequest", updatedReq);
    toast({ title: "Request approved" });
    qc.invalidateQueries(["request-detail", id]);
    qc.invalidateQueries(["requests-page"]);
  };

  const markInProgress = async () => {
    const updatedReq = await base44.entities.CablingRequest.update(r.id, { status: "in_progress" });
    await recordVersion("CablingRequest", updatedReq);
    // Mark connections installed
    for (const c of connections) {
      await base44.entities.Connection.update(c.id, { status: "installed" });
    }
    // Mark ports used
    for (const c of connections) {
      await base44.entities.Port.update(c.from_port_id, { status: "used" });
      await base44.entities.Port.update(c.to_port_id, { status: "used" });
    }
    toast({ title: "Installation started" });
    qc.invalidateQueries(["request-detail", id]);
    qc.invalidateQueries(["requests-page"]);
    qc.invalidateQueries(["racks-page"]);
  };

  const complete = async () => {
    const updatedReq = await base44.entities.CablingRequest.update(r.id, { status: "completed" });
    await recordVersion("CablingRequest", updatedReq);
    for (const c of connections) {
      await base44.entities.Connection.update(c.id, { status: "verified" });
    }
    toast({ title: "Request completed" });
    qc.invalidateQueries(["request-detail", id]);
    qc.invalidateQueries(["requests-page"]);
  };

  const createWorkOrder = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const number = nextOrderNumber(data?.allWO || []);
      await base44.entities.WorkOrder.create({
        order_number: number,
        request_id: r.id,
        technician: fd.get("technician"),
        status: "assigned",
        due_date: fd.get("due_date") || "",
        notes: fd.get("notes") || "",
      });
      toast({ title: "Work order created", description: number });
      setWoOpen(false);
      qc.invalidateQueries(["request-detail", id]);
      qc.invalidateQueries(["work-orders-page"]);
    } catch (err) { toast({ title: "Error", description: err.message, variant: "destructive" }); }
  };

  return (
    <div className="space-y-6">
      <Link to="/requests" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors">
        <ArrowLeft className="w-4 h-4" /> Back to requests
      </Link>

      {/* Header */}
      <div className="tech-card rounded-xl p-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-xl font-semibold mono">{r.request_number}</h1>
              {r.environment && <EnvBadge environment={r.environment} />}
              <StatusBadge status={r.status} />
            </div>
            <p className="text-sm text-muted-foreground mt-1 mono">{rackMap[r.a_end_rack_id]?.rack_code || "—"} → {rackMap[r.b_end_rack_id]?.rack_code || "—"}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setHistoryOpen(true)} variant="ghost" title="Version history">
              <History className="w-4 h-4 mr-1" /> History
            </Button>
            {r.status === "new" && !r.is_direct_patch && (
              <>
                <Button onClick={() => designPath()} disabled={designing} variant="outline">
                  {designing ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Wand2 className="w-4 h-4 mr-1" />}
                  Auto-Design
                </Button>
                <Button onClick={() => setMultiHopOpen(true)} disabled={designing} className="bg-accent text-accent-foreground hover:bg-accent/90">
                  <Route className="w-4 h-4 mr-1" /> Multi-Hop Design
                </Button>
              </>
            )}
            {r.status === "new" && r.is_direct_patch && (
              <Button onClick={applyDirectPatch} disabled={designing} className="bg-accent text-accent-foreground hover:bg-accent/90">
                {designing ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Wand2 className="w-4 h-4 mr-1" />}
                Apply Direct Patch
              </Button>
            )}
            {r.status === "designed" && (
              <Button onClick={approve} variant="outline">
                <CheckCircle2 className="w-4 h-4 mr-1" /> Approve
              </Button>
            )}
            {(r.status === "approved" || r.status === "in_progress") && !woOpen && (
              <Button onClick={() => setWoOpen(true)} variant="outline">
                <User className="w-4 h-4 mr-1" /> Assign Work Order
              </Button>
            )}
            {r.status === "approved" && (
              <Button onClick={markInProgress} className="bg-accent text-accent-foreground hover:bg-accent/90">
                Start Installation
              </Button>
            )}
            {r.status === "in_progress" && (
              <Button onClick={complete} className="bg-emerald-600 text-white hover:bg-emerald-700">
                <CheckCircle2 className="w-4 h-4 mr-1" /> Complete
              </Button>
            )}
          </div>
        </div>

        {woOpen && (
          <form onSubmit={createWorkOrder} className="mt-4 rounded-lg border border-accent/20 bg-accent/5 p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label className="text-[11px] mono text-muted-foreground uppercase tracking-wider">Technician *</Label>
              <Input name="technician" required placeholder="John Doe" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-[11px] mono text-muted-foreground uppercase tracking-wider">Due Date</Label>
              <Input name="due_date" type="date" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-[11px] mono text-muted-foreground uppercase tracking-wider">Notes</Label>
              <Input name="notes" placeholder="Special instructions" />
            </div>
            <div className="md:col-span-3 flex gap-2">
              <Button type="submit" size="sm">Create Work Order</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setWoOpen(false)}>Cancel</Button>
            </div>
          </form>
        )}
      </div>

      {/* Multi-hop design dialog */}
      <MultiHopDialog
        open={multiHopOpen}
        onOpenChange={(o) => { setMultiHopOpen(o); if (!o) setSelectedIntermediates([]); }}
        request={r}
        panels={data.panels}
        racks={data.racks}
        ports={data.ports}
        connections={data.allConnections}
        selected={selectedIntermediates}
        setSelected={setSelectedIntermediates}
        onDesign={() => designPath(selectedIntermediates)}
        designing={designing}
      />

      {/* Direct-patch fallback prompt — shown when auto / multi-hop design finds no route */}
      <Dialog open={!!directPrompt} onOpenChange={(o) => !o && setDirectPrompt(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Apply Direct Patch?</DialogTitle>
          </DialogHeader>
          <div className="text-sm text-muted-foreground space-y-2">
            <p>No connection path could be determined for this request:</p>
            <p className="mono text-xs text-foreground/80">{directPrompt}</p>
            <p>Apply a direct patch cord between an available A-end panel port and an available B-end panel port?</p>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDirectPrompt(null)}>Cancel</Button>
            <Button onClick={applyDirectPatch} disabled={designing} className="bg-accent text-accent-foreground hover:bg-accent/90">
              {designing ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : null}
              Apply Direct Patch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <VersionHistoryDialog
        entityType="CablingRequest"
        recordId={r.id}
        current={r}
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        onRestored={() => qc.invalidateQueries(["request-detail", id])}
      />

      {/* Endpoints */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <EndpointCard title="A-End" rack={aRack} description={r.a_end_description} type={r.cable_type} />
        <EndpointCard title="B-End" rack={bRack} description={r.b_end_description} type={r.cable_type} />
      </div>

      {/* Floor plan visualization */}
      <div className="tech-card rounded-xl p-6">
        <h3 className="text-sm font-semibold mb-4 flex items-center gap-2">
          <MapIcon className="w-4 h-4 text-accent" /> Floor Plan — Route Overview
        </h3>
        <FloorPlanView
          racks={data.racks}
          connections={connections}
          portMap={portMap}
          panelMap={panelMap}
          aRackId={r.a_end_rack_id}
          bRackId={r.b_end_rack_id}
        />
      </div>

      {/* Path visualization */}
      <div className="tech-card rounded-xl p-6">
        <h3 className="text-sm font-semibold mb-4 flex items-center gap-2">
          <Wand2 className="w-4 h-4 text-accent" /> Designed Connection Path
        </h3>
        {connections.length ? (
          <div className="space-y-3">
            {connections.sort((a, b) => a.sequence - b.sequence).map((c) => {
              const fromPort = portMap[c.from_port_id];
              const toPort = portMap[c.to_port_id];
              const fromPanel = fromPort ? panelMap[fromPort.panel_id] : null;
              const toPanel = toPort ? panelMap[toPort.panel_id] : null;
              return (
                <div key={c.id} className="rounded-lg border border-border bg-muted/10 p-4">
                  <div className="flex items-center justify-between gap-4 flex-wrap">
                    <div className="flex items-center gap-4 flex-1 min-w-0">
                      <PortChip panel={fromPanel} port={fromPort} />
                      <div className="flex flex-col items-center text-muted-foreground shrink-0">
                        <ArrowRight className="w-4 h-4" />
                        <span className="text-[10px] mono uppercase mt-0.5">{c.connection_type}</span>
                      </div>
                      <PortChip panel={toPanel} port={toPort} />
                    </div>
                    <StatusBadge status={c.status} />
                  </div>
                  <div className="mt-3 mono text-xs text-accent bg-accent/5 border border-accent/15 rounded px-3 py-2">
                    {c.label}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-center py-10 text-muted-foreground">
            <Wand2 className="w-8 h-8 mx-auto mb-2 opacity-40" />
            <p className="text-sm">No path designed yet. Click "Auto-Design Path" to calculate connections.</p>
          </div>
        )}
      </div>

      {/* Patch-cord labels */}
      {(aEndLabel || bEndLabel) && (
        <div className="tech-card rounded-xl p-6">
          <h3 className="text-sm font-semibold mb-4">Patch-Cord Labels</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <LabelBlock title="A-End Label" text={aEndLabel} />
            <LabelBlock title="B-End Label" text={bEndLabel} />
          </div>
        </div>
      )}

      {/* Work orders for this request */}
      {(data?.workOrders || []).length > 0 && (
        <div className="tech-card rounded-xl p-6">
          <h3 className="text-sm font-semibold mb-4">Work Orders</h3>
          <div className="space-y-2">
            {data.workOrders.map((wo) => (
              <Link key={wo.id} to="/work-orders" className="flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-muted/40 transition-colors">
                <div className="mono text-xs text-muted-foreground">{wo.order_number}</div>
                <div className="flex-1">{wo.technician}</div>
                {wo.due_date && <div className="text-[11px] mono text-muted-foreground flex items-center gap-1"><Calendar className="w-3 h-3" /> {wo.due_date}</div>}
                <StatusBadge status={wo.status} />
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Meta */}
      <div className="tech-card rounded-xl p-6">
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
          <Meta label="Cable Type"><span className="mono uppercase">{cableTypeLabel(r.cable_type)}</span></Meta>
          {r.is_direct_patch && <Meta label="Direct Patch"><span className="mono">{r.direct_cable_length || 0} m</span></Meta>}
          <Meta label="Port Speed"><span className="mono uppercase">{r.port_speed || "—"}</span></Meta>
          <Meta label="Trunk / Access"><span className="mono uppercase">{r.trunk_access || "—"}</span></Meta>
          <Meta label="VLAN ID"><span className="mono">{r.vlan_id || "—"}</span></Meta>
          <Meta label="Created"><span className="mono">{new Date(r.created_date).toLocaleDateString()}</span></Meta>
          <Meta label="Status"><StatusBadge status={r.status} /></Meta>
        </div>
        {r.lacp && r.lacp.length > 1 && (
          <div className="mt-4 pt-4 border-t border-border">
            <div className="text-[10px] mono text-muted-foreground uppercase tracking-wider mb-2">LACP Group · {r.lacp.length} ports</div>
            <div className="flex flex-wrap gap-2">
              {r.lacp.map((lid) => (
                <span key={lid} className={`px-2 py-0.5 rounded text-[10px] mono uppercase border ${lid === r.id ? "border-accent/40 bg-accent/10 text-accent" : "border-border bg-muted/30 text-muted-foreground"}`}>{(reqMap[lid] && reqMap[lid].request_number) || lid.slice(0, 8)}</span>
              ))}
            </div>
          </div>
        )}
        {r.notes && <div className="mt-4 pt-4 border-t border-border text-sm text-muted-foreground">{r.notes}</div>}
      </div>
    </div>
  );
}

function EndpointCard({ title, rack, description, type }) {
  return (
    <div className="tech-card rounded-xl p-5">
      <div className="flex items-center justify-between mb-3">
        <h4 className="text-[11px] mono text-muted-foreground uppercase tracking-widest">{title}</h4>
        <span className="text-[10px] mono px-1.5 py-0.5 rounded bg-muted/40 text-muted-foreground uppercase">{cableTypeLabel(type)}</span>
      </div>
      <div className="mono text-lg font-semibold">{rack?.rack_code || "—"}</div>
      <div className="text-xs text-muted-foreground mt-1">{rack?.row}{rack?.position ? `-${rack.position}` : ""} · {[rack?.data_center, rack?.data_hall, rack?.cage].filter(Boolean).join(" / ") || rack?.location}</div>
      {description && <div className="text-sm text-muted-foreground mt-2 pt-2 border-t border-border">{description}</div>}
    </div>
  );
}

function PortChip({ panel, port }) {
  return (
    <div className="flex-1 min-w-0">
      <div className="mono text-sm font-medium truncate">{panel?.panel_code || "—"}</div>
      <div className="text-[11px] mono text-muted-foreground truncate">
        {port?.label || `Port ${String(port?.port_number || 0).padStart(2, "0")}`}
      </div>
    </div>
  );
}

function LabelBlock({ title, text }) {
  if (!text) return null;
  return (
    <div className="rounded-lg border border-border bg-muted/10 p-4">
      <div className="text-[10px] mono text-muted-foreground uppercase tracking-wider mb-2">{title}</div>
      <pre className="mono text-xs whitespace-pre-wrap break-all text-foreground leading-relaxed">{text}</pre>
    </div>
  );
}

function Meta({ label, children }) {
  return (
    <div>
      <div className="text-[10px] mono text-muted-foreground uppercase tracking-wider mb-1">{label}</div>
      {children}
    </div>
  );
}