import React, { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { base44 } from "@/api/base44Client";
import { PageHeader } from "@/pages/Dashboard";
import { StatusBadge, PRIORITY_COLORS, nextRequestNumber, EnvBadge, ENVIRONMENTS } from "@/lib/cabling";
import { Plus, Search, ArrowRight, Cable } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";

export default function Requests() {
  const [addOpen, setAddOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [envFilter, setEnvFilter] = useState("all");
  const qc = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ["requests-page"],
    queryFn: async () => {
      const [requests, racks] = await Promise.all([
        base44.entities.CablingRequest.list("-created_date", 200),
        base44.entities.Rack.list(),
      ]);
      return { requests, racks };
    },
  });

  const rackMap = useMemo(() => {
    const m = {}; (data?.racks || []).forEach((r) => (m[r.id] = r)); return m;
  }, [data?.racks]);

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
        r.customer?.toLowerCase().includes(s)
      );
    }
    return list;
  }, [data, filter, envFilter, search]);

  const createRequest = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const a = fd.get("a_end_rack_id");
    const b = fd.get("b_end_rack_id");
    if (!a || !b) { toast({ title: "Select both racks", variant: "destructive" }); return; }
    try {
      const number = nextRequestNumber(data?.requests || []);
      await base44.entities.CablingRequest.create({
        request_number: number,
        customer: fd.get("customer"),
        environment: fd.get("environment") || "PRD",
        a_end_rack_id: a,
        a_end_description: fd.get("a_end_description") || "",
        b_end_rack_id: b,
        b_end_description: fd.get("b_end_description") || "",
        cable_type: fd.get("cable_type") || "fiber",
        priority: fd.get("priority") || "medium",
        status: "new",
        notes: fd.get("notes") || "",
      });
      toast({ title: "Request created", description: number });
      setAddOpen(false);
      qc.invalidateQueries(["requests-page"]);
    } catch (err) { toast({ title: "Error", description: err.message, variant: "destructive" }); }
  };

  if (isLoading) return <div className="h-8 w-48 bg-muted/40 rounded animate-pulse" />;

  const racks = data?.racks || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cabling Requests"
        subtitle="Customer requirements from A-end to B-end"
        action={
          <Dialog open={addOpen} onOpenChange={setAddOpen}>
            <DialogTrigger asChild>
              <Button size="sm" className="bg-accent text-accent-foreground hover:bg-accent/90">
                <Plus className="w-4 h-4 mr-1" /> New Request
              </Button>
            </DialogTrigger>
            <DialogContent className="bg-card border-border max-w-lg">
              <DialogHeader>
                <DialogTitle>New Cabling Request</DialogTitle>
              </DialogHeader>
              <form onSubmit={createRequest} className="space-y-3">
                <Field label="Customer *"><Input name="customer" placeholder="Acme Corp" required /></Field>
                <Field label="Environment">
                  <select name="environment" className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono" defaultValue="PRD">
                    {ENVIRONMENTS.map((e) => <option key={e} value={e}>{e}</option>)}
                  </select>
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="A-End Rack *">
                    <select name="a_end_rack_id" className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono" required>
                      <option value="">Select rack…</option>
                      {racks.map((r) => <option key={r.id} value={r.id}>{r.rack_code}</option>)}
                    </select>
                  </Field>
                  <Field label="B-End Rack *">
                    <select name="b_end_rack_id" className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono" required>
                      <option value="">Select rack…</option>
                      {racks.map((r) => <option key={r.id} value={r.id}>{r.rack_code}</option>)}
                    </select>
                  </Field>
                </div>
                <Field label="A-End Description"><Input name="a_end_description" placeholder="Switch port Gi1/0/1" /></Field>
                <Field label="B-End Description"><Input name="b_end_description" placeholder="Server NIC 1" /></Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Cable Type">
                    <select name="cable_type" className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono">
                      <option value="fiber">fiber</option>
                      <option value="copper">copper</option>
                    </select>
                  </Field>
                  <Field label="Priority">
                    <select name="priority" className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono">
                      <option value="low">low</option>
                      <option value="medium" selected>medium</option>
                      <option value="high">high</option>
                      <option value="critical">critical</option>
                    </select>
                  </Field>
                </div>
                <Field label="Notes"><Input name="notes" placeholder="Special requirements…" /></Field>
                <DialogFooter>
                  <Button type="submit">Create Request</Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        }
      />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search request or customer…"
            className="mono pl-9"
          />
        </div>
        <div className="flex gap-1 bg-muted/30 rounded-lg p-1">
          {["all", "new", "designed", "in_progress", "completed"].map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-3 py-1.5 rounded-md text-xs mono uppercase tracking-wider transition-colors ${
                filter === f ? "bg-accent/15 text-accent" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {f}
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
      </div>

      {/* List */}
      <div className="space-y-2">
        {filtered.length ? filtered.map((r) => (
          <Link key={r.id} to={`/requests/${r.id}`} className="block">
            <div className="tech-card rounded-xl p-4 hover:border-accent/30 transition-colors group">
              <div className="flex items-center gap-4">
                <div className="mono text-xs text-muted-foreground w-28">{r.request_number}</div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{r.customer}</span>
                    {r.environment && <EnvBadge environment={r.environment} />}
                    <span className={`px-1.5 py-0.5 rounded text-[10px] mono uppercase ${PRIORITY_COLORS[r.priority]}`}>{r.priority}</span>
                  </div>
                  <div className="flex items-center gap-2 mt-1 text-[11px] mono text-muted-foreground">
                    <span>{rackMap[r.a_end_rack_id]?.rack_code || "—"}</span>
                    <ArrowRight className="w-3 h-3" />
                    <span>{rackMap[r.b_end_rack_id]?.rack_code || "—"}</span>
                    <span className="text-border">·</span>
                    <span className="uppercase">{r.cable_type}</span>
                  </div>
                </div>
                <StatusBadge status={r.status} />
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

function Field({ label, children }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-[11px] mono text-muted-foreground uppercase tracking-wider">{label}</Label>
      {children}
    </div>
  );
}