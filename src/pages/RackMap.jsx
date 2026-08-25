import React, { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { PageHeader } from "@/pages/Dashboard";
import { EnvBadge, ENVIRONMENTS } from "@/lib/cabling";
import { Map, Search, Download, FileSpreadsheet } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/use-toast";
import ImportRackMapDialog from "@/components/ImportRackMapDialog";

// Display the stored full name; fall back to a computed name for legacy racks without one.
const rackFullName = (r) => {
  if (r.full_name) return r.full_name;
  const parts = [
    r.data_center,
    r.data_hall,
    r.cage,
    r.row ? `Row ${r.row}` : "",
    r.position ? `Pos ${r.position}` : "",
    r.description,
  ].filter(Boolean);
  return parts.join(" · ") || r.location || "—";
};

export default function RackMap() {
  const [envFilter, setEnvFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const qc = useQueryClient();

  const exportMap = async () => {
    setExporting(true);
    try {
      const res = await base44.functions.invoke("exportRackMap", {});
      const data = res.data || res;
      if (data?.error) throw new Error(data.error);
      const binary = atob(data.file);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = data.filename || "rack-map.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast({ title: "Export ready", description: `${data.count ?? 0} racks exported` });
    } catch (err) {
      toast({ title: "Export failed", description: err.message, variant: "destructive" });
    } finally {
      setExporting(false);
    }
  };

  const { data, isLoading } = useQuery({
    queryKey: ["rack-map"],
    queryFn: async () => {
      const out = [];
      const seen = new Set();
      let skip = 0;
      while (true) {
        const batch = await base44.entities.Rack.list(null, 1000, skip);
        for (const it of batch) if (!seen.has(it.id)) { seen.add(it.id); out.push(it); }
        if (batch.length < 1000) break;
        skip += 1000;
        if (skip > 40000) break;
      }
      return out;
    },
  });

  const rows = useMemo(() => {
    const list = (data || [])
      .filter((r) => envFilter === "all" || r.environment === envFilter)
      .filter((r) => {
        if (!query.trim()) return true;
        const q = query.trim().toLowerCase();
        return (
          (r.rack_code || "").toLowerCase().includes(q) ||
          rackFullName(r).toLowerCase().includes(q)
        );
      })
      .slice()
      .sort((a, b) => {
        const ea = a.environment || "";
        const eb = b.environment || "";
        if (ea !== eb) return ea.localeCompare(eb);
        return (a.rack_code || "").localeCompare(b.rack_code || "");
      });
    return list;
  }, [data, envFilter, query]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Rack Map"
        subtitle="Rack shortform ↔ full name reference"
        action={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>
              <FileSpreadsheet className="w-4 h-4 mr-1" /> Import
            </Button>
            <Button size="sm" variant="outline" onClick={exportMap} disabled={exporting}>
              <Download className="w-4 h-4 mr-1" /> {exporting ? "Exporting…" : "Export"}
            </Button>
          </div>
        }
      />

      <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11px] mono text-muted-foreground uppercase tracking-wider">Environment</span>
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
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search shortform or full name…"
            className="pl-9 mono"
          />
        </div>
      </div>

      {isLoading ? (
        <div className="h-8 w-48 bg-muted/40 rounded animate-pulse" />
      ) : rows.length ? (
        <div className="tech-card rounded-xl overflow-hidden">
          <div className="grid grid-cols-[180px_160px_120px_1fr_200px] gap-4 px-5 py-3 border-b border-border text-[11px] mono text-muted-foreground uppercase tracking-wider">
            <div>Shortform</div>
            <div>Data Center</div>
            <div>Environment</div>
            <div>Full Name</div>
            <div>Purpose</div>
          </div>
          <div className="divide-y divide-border/60">
            {rows.map((r) => (
              <div key={r.id} className="grid grid-cols-[180px_160px_120px_1fr_200px] gap-4 px-5 py-3 items-center hover:bg-muted/20 transition-colors">
                <div className="flex items-center gap-2">
                  <Map className="w-3.5 h-3.5 text-accent shrink-0" />
                  <span className="mono font-semibold text-sm">{r.rack_code}</span>
                </div>
                <div className="text-sm text-muted-foreground truncate">{r.data_center || "—"}</div>
                <div>{r.environment && <EnvBadge environment={r.environment} />}</div>
                <div className="text-sm text-muted-foreground truncate">{rackFullName(r)}</div>
                <div className="text-sm text-muted-foreground truncate">{r.purpose || "—"}</div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="tech-card rounded-xl p-12 text-center text-muted-foreground">
          <Map className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="text-sm">No racks match your filter.</p>
        </div>
      )}

      <ImportRackMapDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onDone={(r) => {
          toast({ title: "Rack map imported", description: `${r?.racksCreated || 0} created · ${r?.racksUpdated || 0} updated` });
          qc.invalidateQueries(["rack-map"]);
        }}
      />
    </div>
  );
}