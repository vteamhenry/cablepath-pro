import React from "react";
import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { StatusBadge, CableTypeBadge, EnvBadge } from "@/lib/cabling";
import { Cpu, Cable as CableIcon, ArrowRight, Loader2, Network, CircleDot } from "lucide-react";

// Parse "hostname interface" style description strings (same logic as
// RequestFormDialog) so we can show a clean interface label per request.
function splitDesc(d) {
  const toks = String(d || "").trim().split(/\s+/);
  const host = toks[0] || "";
  const port = toks[1] && !/^[[(]/.test(toks[1]) ? toks[1] : "";
  return { host, port };
}

function rackLabel(rackId, racks) {
  const r = racks.find((x) => x.id === rackId);
  return r ? `${r.rack_code}${r.cage ? " · " + r.cage : ""}` : "—";
}

export default function DevicePortDetailsDialog({ device, racks, onClose }) {
  const { data, isLoading } = useQuery({
    queryKey: ["device-port-details", device?.id],
    queryFn: async () => {
      const rackId = device.rack_id;
      // Pull only requests that terminate in this device's rack at either end,
      // then narrow to ones whose description hostname matches this device.
      const [aReqs, bReqs] = rackId
        ? await Promise.all([
            base44.entities.CablingRequest.filter({ a_end_rack_id: rackId }),
            base44.entities.CablingRequest.filter({ b_end_rack_id: rackId }),
          ])
        : [[], []];
      const seen = new Set();
      const matched = [];
      for (const req of [...aReqs, ...bReqs]) {
        if (seen.has(req.id)) continue;
        seen.add(req.id);
        const isA = req.a_end_rack_id === rackId && splitDesc(req.a_end_description).host === device.hostname;
        const isB = req.b_end_rack_id === rackId && splitDesc(req.b_end_description).host === device.hostname;
        if (!isA && !isB) continue;
        matched.push({ req, isAEnd: isA });
      }

      // Connections + ports + panels for each matched request.
      const reqIds = matched.map((m) => m.req.id).filter(Boolean);
      const connBatches = await Promise.all(
        reqIds.map((id) => base44.entities.Connection.filter({ request_id: id }).catch(() => []))
      );
      const connections = connBatches.flat();

      const portIds = [...new Set(connections.flatMap((c) => [c.from_port_id, c.to_port_id]).filter(Boolean))];
      const ports = await Promise.all(
        portIds.map((id) => base44.entities.Port.get(id).catch(() => null))
      );
      const validPorts = ports.filter(Boolean);

      const panelIds = [...new Set(validPorts.map((p) => p.panel_id).filter(Boolean))];
      const panels = await Promise.all(
        panelIds.map((id) => base44.entities.Panel.get(id).catch(() => null))
      );
      const validPanels = panels.filter(Boolean);

      return { matched, connections, ports: validPorts, panels: validPanels };
    },
    enabled: !!device,
  });

  if (!device) return null;

  const matched = data?.matched || [];
  const connections = data?.connections || [];
  const ports = data?.ports || [];
  const panels = data?.panels || [];
  const rack = racks.find((r) => r.id === device.rack_id);

  const portById = (id) => ports.find((p) => p.id === id);
  const panelById = (id) => panels.find((p) => p.id === id);

  const portRef = (port) => {
    if (!port) return "—";
    const panel = panelById(port.panel_id);
    const pr = panel ? racks.find((r) => r.id === panel.rack_id) : null;
    return [pr?.rack_code, panel?.panel_code, `#${port.port_number}`].filter(Boolean).join(" ");
  };

  return (
    <Dialog open={!!device} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="bg-card border-border max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="mono flex items-center gap-2">
            <Cpu className="w-4 h-4 text-accent" />
            Port Details — {device.hostname}
          </DialogTitle>
        </DialogHeader>

        {/* Device identity */}
        <div className="rounded-lg border border-border bg-muted/20 p-4 space-y-1">
          <div className="flex items-center justify-between">
            <div className="mono text-lg font-semibold">{device.hostname}</div>
            {device.environment && <EnvBadge environment={device.environment} />}
          </div>
          <div className="text-xs text-muted-foreground mono">
            {rack?.rack_code || "No rack"} · RU {device.ru || "—"} · {device.brand || "—"} {device.model || ""}
          </div>
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">
            <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Loading connectivity…
          </div>
        ) : matched.length === 0 ? (
          <div className="rounded-md border border-border bg-card/50 px-4 py-8 text-center text-sm text-muted-foreground">
            <Network className="w-8 h-8 mx-auto mb-2 opacity-40" />
            No cabling requests reference this device.
          </div>
        ) : (
          <div className="space-y-3">
            {matched.map(({ req, isAEnd }) => {
              const iface = splitDesc(isAEnd ? req.a_end_description : req.b_end_description).port;
              const farDesc = isAEnd ? req.b_end_description : req.a_end_description;
              const farRackId = isAEnd ? req.b_end_rack_id : req.a_end_rack_id;
              const reqConns = connections.filter(
                (c) => c.request_id === req.id && (c.from_port_id || c.to_port_id)
              );
              return (
                <div key={req.id} className="rounded-md border border-border bg-card/50 p-3 space-y-2">
                  {/* Interface line */}
                  <div className="flex flex-wrap items-center gap-2">
                    <CircleDot className="w-3.5 h-3.5 text-accent" />
                    <span className="mono text-sm text-foreground font-medium">{iface || "—"}</span>
                    <span className="mono text-[11px] px-1.5 py-0.5 rounded bg-muted/40 border border-border text-muted-foreground">
                      {req.request_number}
                    </span>
                    <StatusBadge status={req.status} />
                    <CableTypeBadge type={req.cable_type} />
                    <ArrowRight className="w-3 h-3 text-muted-foreground" />
                    <span className="mono text-xs text-muted-foreground">
                      {rackLabel(farRackId, racks)} · {farDesc || "—"}
                    </span>
                  </div>

                  {/* Panel ports this interface routes through */}
                  <div className="pl-6">
                    <div className="text-[11px] mono uppercase tracking-wider text-muted-foreground mb-1 flex items-center gap-1">
                      <CableIcon className="w-3 h-3" /> Panel ports
                    </div>
                    {reqConns.length ? (
                      <div className="space-y-1">
                        {reqConns.map((c) => {
                          const from = portById(c.from_port_id);
                          const to = portById(c.to_port_id);
                          return (
                            <div key={c.id} className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="mono text-accent">{from?.label || portRef(from)}</span>
                              {from && <StatusBadge status={from.status} />}
                              <ArrowRight className="w-3 h-3 text-muted-foreground" />
                              <span className="mono text-accent">{to?.label || portRef(to)}</span>
                              {to && <StatusBadge status={to.status} />}
                              {c.label && (
                                <span className="mono text-[10px] px-1.5 py-0.5 rounded bg-muted/40 border border-border text-muted-foreground">
                                  {c.label}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {req.is_direct_patch ? "Direct patch — no panel ports." : "Not yet designed / no panel ports assigned."}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}