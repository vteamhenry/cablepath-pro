import React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { StatusBadge, CableTypeBadge } from "@/lib/cabling";
import { ArrowRight, Cpu, Cable as CableIcon, Loader2, CheckCircle2 } from "lucide-react";
import { toast } from "@/components/ui/use-toast";

function portRef(port, panels, racks) {
  if (!port) return "—";
  const panel = panels.find((p) => p.id === port.panel_id);
  const rack = panel ? racks.find((r) => r.id === panel.rack_id) : null;
  return [rack?.rack_code, panel?.panel_code, `#${port.port_number}`].filter(Boolean).join(" ");
}

export default function PortDetailDialog({ port, panels, racks, ports, onClose }) {
  const qc = useQueryClient();

  const { data: connData, isLoading } = useQuery({
    queryKey: ["port-detail-context", port?.id],
    queryFn: async () => {
      // Fetch only the connections that touch this port (both directions),
      // plus any cabling requests those connections reference. Fetching the
      // whole Connection list would miss this port's link once the table grows.
      const [cFrom, cTo] = await Promise.all([
        base44.entities.Connection.filter({ from_port_id: port.id }),
        base44.entities.Connection.filter({ to_port_id: port.id }),
      ]);
      const connections = [...cFrom, ...cTo];
      const reqIds = [...new Set(connections.map((c) => c.request_id).filter(Boolean))];
      const reqs = await Promise.all(
        reqIds.map((id) => base44.entities.CablingRequest.get(id).catch(() => null))
      );
      return { connections, requests: reqs.filter(Boolean) };
    },
    enabled: !!port,
  });

  const [busy, setBusy] = React.useState(false);

  if (!port) return null;

  const panel = panels.find((p) => p.id === port.panel_id);
  const rack = panel ? racks.find((r) => r.id === panel.rack_id) : null;

  const connections = connData?.connections || [];
  const requests = connData?.requests || [];

  // Every connection (backbone + request) that passes through this port.
  const portConns = connections.filter(
    (c) => c.from_port_id === port.id || c.to_port_id === port.id
  );

  // The other end of each connection = the back-connected panel port.
  // A port pair typically has two directional connection records (X08-X13 and X13-X08).
  const backLinks = portConns.map((c) => {
    const otherId = c.from_port_id === port.id ? c.to_port_id : c.from_port_id;
    return { conn: c, backPort: (ports || []).find((p) => p.id === otherId) };
  });

  // Unique back ports by physical identity (panel + port number), not by
  // database record id — imports can create duplicate Port rows for the same
  // physical port, and the forward/reverse connection records may point at
  // different copies. Deduping by id would then render the same port twice.
  const backEntries = [];
  const seenBack = new Map();
  const backPortIds = [];
  for (const bl of backLinks) {
    if (!bl.backPort) continue;
    const key = `${bl.backPort.panel_id}|${bl.backPort.port_number}`;
    if (!seenBack.has(key)) {
      const entry = { backPort: bl.backPort, labels: new Set() };
      seenBack.set(key, entry);
      backEntries.push(entry);
    }
    if (bl.conn.label) seenBack.get(key).labels.add(bl.conn.label);
    if (bl.conn.alt_label) seenBack.get(key).labels.add(bl.conn.alt_label);
    if (!backPortIds.includes(bl.backPort.id)) backPortIds.push(bl.backPort.id);
  }

  // Connections assigned to a cabling request → connected device info.
  const deviceLinks = portConns
    .map((c) => {
      const req = c.request_id ? requests.find((r) => r.id === c.request_id) : null;
      if (!req) return null;
      const isAEnd = req.a_end_rack_id === rack?.id;
      const isBEnd = req.b_end_rack_id === rack?.id;
      const device = isAEnd ? req.a_end_description : isBEnd ? req.b_end_description : req.a_end_description;
      const farRackId = isAEnd ? req.b_end_rack_id : req.a_end_rack_id;
      const farRack = racks.find((r) => r.id === farRackId);
      return { conn: c, req, device, farRack };
    })
    .filter(Boolean);

  const markUsed = async () => {
    setBusy(true);
    try {
      const updates = [{ id: port.id, status: "used" }];
      for (const bpId of backPortIds) {
        updates.push({ id: bpId, status: "used" });
      }
      await base44.entities.Port.bulkUpdate(updates);
      toast({
        title: "Port marked used",
        description: backPortIds.length
          ? `${backPortIds.length} connected back port(s) also marked used`
          : "Port status updated",
      });
      qc.invalidateQueries(["racks-page"]);
      qc.invalidateQueries(["port-detail-context"]);
      onClose();
    } catch (err) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!port} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="bg-card border-border max-w-xl">
        <DialogHeader>
          <DialogTitle className="mono flex items-center gap-2">
            <CableIcon className="w-4 h-4 text-accent" />
            Port Details
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* Identity */}
          <div className="rounded-lg border border-border bg-muted/20 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <div className="mono text-lg font-semibold">
                  {port.label || `${rack?.rack_code || ""} · ${panel?.panel_code || ""} · #${port.port_number}`}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5 mono">
                  {rack?.rack_code} · {panel?.panel_code} · #{port.port_number}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  {panel?.name} · {panel && <CableTypeBadge type={panel.type} />} · <span className="mono uppercase">{panel?.side}</span>
                </div>
              </div>
              <StatusBadge status={port.status} />
            </div>
          </div>

          {/* Back-connected panel port (via backbone connections) */}
          <Section icon={<CableIcon className="w-3.5 h-3.5" />} title="Back-connected panel port (via backbone)">
            {isLoading ? (
              <Row><Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" /></Row>
            ) : backEntries.length ? (
              <div className="space-y-2">
                {backEntries.map(({ backPort: bp, labels }) => {
                  const labelArr = Array.from(labels);
                  return (
                    <div key={bp.id} className="rounded-md border border-border bg-card/50 p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="mono text-sm text-accent">{bp.label || portRef(bp, panels, racks)}</span>
                        <StatusBadge status={bp.status} />
                      </div>
                      <div className="text-[11px] mono text-muted-foreground">{portRef(bp, panels, racks)}</div>
                      {labelArr.length > 0 && (
                        <div>
                          <div className="text-[11px] mono text-muted-foreground mb-1">Connection name(s):</div>
                          <div className="flex flex-wrap gap-1.5">
                            {labelArr.map((lab, i) => (
                              <span key={i} className="mono text-[10px] px-2 py-0.5 rounded bg-muted/40 border border-border text-foreground">
                                {lab}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <Row><span className="text-xs text-muted-foreground">No backbone connection through this port.</span></Row>
            )}
          </Section>

          {/* Connected device (via cabling request) */}
          <Section icon={<Cpu className="w-3.5 h-3.5" />} title="Connected device">
            {isLoading ? (
              <Row><Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" /></Row>
            ) : deviceLinks.length ? (
              <div className="space-y-2">
                {deviceLinks.map((d) => (
                  <div key={d.conn.id} className="rounded-md border border-border bg-card/50 p-3">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="mono text-xs text-accent">{d.req.request_number}</span>
                      <StatusBadge status={d.req.status} />
                      <ArrowRight className="w-3 h-3 text-muted-foreground" />
                      <span className="mono text-xs text-muted-foreground">{d.farRack?.rack_code || "—"}</span>
                    </div>
                    <div className="text-xs text-foreground mono">{d.device || "—"}</div>
                  </div>
                ))}
              </div>
            ) : (
              <Row><span className="text-xs text-muted-foreground">No cabling request routed through this port.</span></Row>
            )}
          </Section>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Close</Button>
          <Button onClick={markUsed} disabled={busy || port.status === "used"}>
            {busy ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <CheckCircle2 className="w-4 h-4 mr-1" />}
            {port.status === "used" ? "Already used" : "Mark as Used"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Section({ icon, title, children }) {
  return (
    <div>
      <div className="flex items-center gap-1.5 mb-1.5 text-[11px] mono uppercase tracking-wider text-muted-foreground">
        {icon}{title}
      </div>
      {children}
    </div>
  );
}

function Row({ children }) {
  return <div className="rounded-md border border-border bg-card/50 px-3 py-2 flex items-center gap-2">{children}</div>;
}