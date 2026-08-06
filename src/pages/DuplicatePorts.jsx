import React, { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/use-toast";
import { PageHeader } from "@/pages/Dashboard";
import { StatusBadge, parseEndpoint } from "@/lib/cabling";
import { Copy, ArrowRight, AlertTriangle, Flag, Loader2 } from "lucide-react";

export default function DuplicatePorts() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["duplicate-ports"],
    queryFn: async () => {
      const out = []; const seen = new Set(); let skip = 0;
      while (true) {
        const batch = await base44.entities.CablingRequest.list("-created_date", 200, skip);
        for (const r of batch) if (!seen.has(r.id)) { seen.add(r.id); out.push(r); }
        if (batch.length < 200) break;
        skip += 200; if (skip > 6000) break;
      }
      return out;
    },
  });

  const groups = useMemo(() => {
    const map = new Map();
    for (const r of data || []) {
      if (r.status === "cancelled") continue;
      for (const end of ["a", "b"]) {
        const ep = parseEndpoint(end === "a" ? r.a_end_description : r.b_end_description);
        if (!ep?.host || !ep?.iface) continue;
        const key = `${ep.host}||${ep.iface}`;
        if (!map.has(key)) map.set(key, []);
        const other = parseEndpoint(end === "a" ? r.b_end_description : r.a_end_description);
        map.get(key).push({ req: r, end, other });
      }
    }
    const dups = [...map.entries()]
      .filter(([, list]) => list.length > 1)
      .map(([key, list]) => {
        const [host, iface] = key.split("||");
        return { host, iface, list };
      });
    // Group by host, sort by host asc, then by duplicate count desc, then iface.
    dups.sort((x, y) =>
      x.host.localeCompare(y.host) ||
      y.list.length - x.list.length ||
      x.iface.localeCompare(y.iface, undefined, { numeric: true })
    );
    return dups;
  }, [data]);

  const byHost = useMemo(() => {
    const m = new Map();
    for (const g of groups) {
      if (!m.has(g.host)) m.set(g.host, []);
      m.get(g.host).push(g);
    }
    return [...m.entries()];
  }, [groups]);

  const totalDups = groups.reduce((n, g) => n + g.list.length, 0);

  const [busyId, setBusyId] = useState(null);
  const markInvestigating = async (id) => {
    setBusyId(id);
    try {
      const res = await base44.functions.invoke("setRequestStatus", { request_id: id, status: "investigating" });
      const data = res.data || res;
      if (data?.error) throw new Error(data.error);
      toast({ title: "Marked for investigation" });
      qc.invalidateQueries(["duplicate-ports"]);
    } catch (err) {
      toast({ title: "Failed", description: err.message, variant: "destructive" });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Duplicate Port Assignments"
        subtitle="Hostnames + interfaces used on more than one connection request"
      />

      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <SummaryCard label="Affected Ports" value={groups.length} />
        <SummaryCard label="Conflicting Assignments" value={totalDups} />
        <SummaryCard label="Hosts Involved" value={byHost.length} />
      </div>

      {isLoading ? (
        <div className="h-8 w-48 bg-muted/40 rounded animate-pulse" />
      ) : groups.length === 0 ? (
        <div className="tech-card rounded-xl p-12 text-center text-muted-foreground">
          <AlertTriangle className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="text-sm">No duplicate port assignments found.</p>
        </div>
      ) : (
        <div className="space-y-6">
          {byHost.map(([host, hostGroups]) => (
            <div key={host} className="tech-card rounded-xl overflow-hidden">
              <div className="flex items-center gap-2 px-5 py-3 border-b border-border bg-muted/20">
                <Copy className="w-4 h-4 text-accent" />
                <span className="mono font-semibold">{host}</span>
                <span className="text-[11px] mono text-muted-foreground">
                  · {hostGroups.length} duplicated port{hostGroups.length > 1 ? "s" : ""}
                </span>
              </div>
              <div className="divide-y divide-border/60">
                {hostGroups.map((g) => (
                  <div key={`${g.host}-${g.iface}`} className="px-5 py-4">
                    <div className="flex items-center gap-3 mb-2">
                      <span className="mono text-sm font-medium px-2 py-1 rounded-md border border-amber-500/30 bg-amber-500/10 text-amber-300">
                        {g.host} {g.iface}
                      </span>
                      <span className="text-[11px] mono text-muted-foreground uppercase tracking-wider">
                        {g.list.length} requests
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {[...g.list]
                        .sort((a, b) => (a.req.request_number || "").localeCompare(b.req.request_number || ""))
                        .map(({ req, end, other }) => (
                          <div key={`${req.id}-${end}`} className="flex items-center gap-2 rounded-md border border-border bg-muted/10 px-3 py-2">
                            <Link to={`/requests/${req.id}`} className="flex items-center gap-2 flex-1 min-w-0 hover:opacity-80">
                              <span className="mono text-xs text-muted-foreground w-28 shrink-0">{req.request_number}</span>
                              <span className={`text-[10px] mono uppercase px-1.5 py-0.5 rounded border shrink-0 ${end === "a" ? "bg-sky-500/15 text-sky-300 border-sky-500/25" : "bg-violet-500/15 text-violet-300 border-violet-500/25"}`}>
                                {end}-End
                              </span>
                              <span className="mono text-xs px-2 py-0.5 rounded-md border border-amber-500/30 bg-amber-500/10 text-amber-300 shrink-0">
                                {g.host} {g.iface}
                              </span>
                              <ArrowRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                              <span className="mono text-xs text-foreground/90 truncate">
                                {other?.host || "—"} {other?.iface || ""}
                              </span>
                              <StatusBadge status={req.status} />
                            </Link>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-xs shrink-0"
                              disabled={busyId === req.id || req.status === "investigating"}
                              onClick={() => markInvestigating(req.id)}
                            >
                              {busyId === req.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Flag className="w-3 h-3" />}
                              Investigate
                            </Button>
                          </div>
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SummaryCard({ label, value }) {
  return (
    <div className="tech-card rounded-xl p-4">
      <div className="text-[11px] mono text-muted-foreground uppercase tracking-wider">{label}</div>
      <div className="mt-1 text-2xl mono font-semibold">{value}</div>
    </div>
  );
}