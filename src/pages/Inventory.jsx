import React, { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { PageHeader } from "@/pages/Dashboard";
import { Plus, Search, Boxes, Package, AlertTriangle, Trash2, Pencil, UploadCloud } from "lucide-react";
import BulkImportDialog from "@/components/BulkImportDialog";
import { BRANDS } from "@/lib/cabling";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";

export default function Inventory() {
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [search, setSearch] = useState("");
  const [cat, setCat] = useState("all");
  const [importOpen, setImportOpen] = useState(false);
  const qc = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ["inventory-page"],
    queryFn: async () => base44.entities.InventoryItem.list(),
  });

  const filtered = useMemo(() => {
    let list = data || [];
    if (cat !== "all") list = list.filter((i) => i.category === cat);
    if (search) {
      const s = search.toLowerCase();
      list = list.filter((i) => i.name?.toLowerCase().includes(s) || i.sku?.toLowerCase().includes(s));
    }
    return list;
  }, [data, cat, search]);

  const save = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = {
      sku: fd.get("sku"),
      name: fd.get("name"),
      category: fd.get("category") || "other",
      type: fd.get("type") || "",
      quantity: Number(fd.get("quantity") || 0),
      unit: fd.get("unit") || "pcs",
      min_quantity: Number(fd.get("min_quantity") || 0),
      location: fd.get("location") || "",
      brand: fd.get("brand") || "",
    };
    try {
      if (editing) {
        await base44.entities.InventoryItem.update(editing.id, payload);
        toast({ title: "Item updated" });
      } else {
        await base44.entities.InventoryItem.create(payload);
        toast({ title: "Item added" });
      }
      setAddOpen(false);
      setEditing(null);
      qc.invalidateQueries(["inventory-page"]);
    } catch (err) { toast({ title: "Error", description: err.message, variant: "destructive" }); }
  };

  const remove = async (item) => {
    await base44.entities.InventoryItem.delete(item.id);
    toast({ title: "Item removed" });
    qc.invalidateQueries(["inventory-page"]);
  };

  const adjustQty = async (item, delta) => {
    await base44.entities.InventoryItem.update(item.id, { quantity: Math.max(0, item.quantity + delta) });
    qc.invalidateQueries(["inventory-page"]);
  };

  if (isLoading) return <div className="h-8 w-48 bg-muted/40 rounded animate-pulse" />;

  const lowCount = (data || []).filter((i) => i.quantity <= i.min_quantity).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory"
        subtitle="Cabling assets and hardware stock"
        action={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>
              <UploadCloud className="w-4 h-4 mr-1" /> Import
            </Button>
            <Button size="sm" className="bg-accent text-accent-foreground hover:bg-accent/90" onClick={() => { setEditing(null); setAddOpen(true); }}>
              <Plus className="w-4 h-4 mr-1" /> Add Item
            </Button>
          </div>
        }
      />

      {lowCount > 0 && (
        <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-4 py-3 flex items-center gap-2 text-sm">
          <AlertTriangle className="w-4 h-4 text-amber-400" />
          <span className="text-amber-400">{lowCount} item{lowCount > 1 ? "s" : ""} at or below minimum stock level</span>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or SKU…" className="mono pl-9" />
        </div>
        <div className="flex gap-1 bg-muted/30 rounded-lg p-1 overflow-x-auto">
          {["all", "cable", "connector", "panel", "tool", "module", "other"].map((c) => (
            <button key={c} onClick={() => setCat(c)}
              className={`px-3 py-1.5 rounded-md text-xs mono uppercase tracking-wider whitespace-nowrap transition-colors ${
                cat === c ? "bg-accent/15 text-accent" : "text-muted-foreground hover:text-foreground"
              }`}>
              {c}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="tech-card rounded-xl overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-[11px] mono text-muted-foreground uppercase tracking-wider">
              <th className="text-left px-4 py-3 font-medium">SKU</th>
              <th className="text-left px-4 py-3 font-medium">Name</th>
              <th className="text-left px-4 py-3 font-medium">Type</th>
              <th className="text-left px-4 py-3 font-medium">Brand</th>
              <th className="text-left px-4 py-3 font-medium">Location</th>
              <th className="text-right px-4 py-3 font-medium">Stock</th>
              <th className="text-right px-4 py-3 font-medium">Min</th>
              <th className="text-center px-4 py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length ? filtered.map((item) => {
              const low = item.quantity <= item.min_quantity;
              return (
                <tr key={item.id} className="border-b border-border/50 hover:bg-muted/20 transition-colors">
                  <td className="px-4 py-3 mono text-xs">{item.sku}</td>
                  <td className="px-4 py-3">{item.name}</td>
                  <td className="px-4 py-3 mono text-xs uppercase text-muted-foreground">{item.type}</td>
                  <td className="px-4 py-3 mono text-xs">
                    {item.brand ? <span className={`px-1.5 py-0.5 rounded text-[10px] uppercase ${item.brand === "CommScope" ? "bg-sky-500/10 text-sky-400" : "bg-amber-500/10 text-amber-400"}`}>{item.brand}</span> : "—"}
                  </td>
                  <td className="px-4 py-3 mono text-xs text-muted-foreground">{item.location || "—"}</td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button onClick={() => adjustQty(item, -1)} className="w-6 h-6 rounded border border-border text-muted-foreground hover:text-foreground hover:border-accent/40 mono">−</button>
                      <span className={`mono w-12 text-center font-semibold ${low ? "text-red-400" : ""}`}>{item.quantity}</span>
                      <button onClick={() => adjustQty(item, 1)} className="w-6 h-6 rounded border border-border text-muted-foreground hover:text-foreground hover:border-accent/40 mono">+</button>
                    </div>
                    <div className="text-[10px] mono text-muted-foreground mt-0.5">{item.unit}</div>
                  </td>
                  <td className="px-4 py-3 text-right mono text-xs text-muted-foreground">{item.min_quantity}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-center gap-1">
                      <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => { setEditing(item); setAddOpen(true); }}>
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground hover:text-red-400" onClick={() => remove(item)}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            }) : (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-muted-foreground">
                  <Boxes className="w-10 h-10 mx-auto mb-3 opacity-40" />
                  <p className="text-sm">No inventory items found.</p>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Add/Edit dialog */}
      <Dialog open={addOpen} onOpenChange={(o) => { setAddOpen(o); if (!o) setEditing(null); }}>
        <DialogContent className="bg-card border-border">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Item" : "Add Inventory Item"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={save} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="SKU *"><Input name="sku" defaultValue={editing?.sku} className="mono" required /></Field>
              <Field label="Name *"><Input name="name" defaultValue={editing?.name} required /></Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Category">
                <select name="category" defaultValue={editing?.category || "cable"} className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono">
                  {["cable", "connector", "panel", "tool", "module", "other"].map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </Field>
              <Field label="Type"><Input name="type" defaultValue={editing?.type} placeholder="LC / SC / Cat6" className="mono" /></Field>
            </div>
            <Field label="Brand">
              <select name="brand" defaultValue={editing?.brand || ""} className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm mono">
                <option value="">—</option>
                {BRANDS.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </Field>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Quantity"><Input name="quantity" type="number" defaultValue={editing?.quantity ?? 0} className="mono" /></Field>
              <Field label="Unit"><Input name="unit" defaultValue={editing?.unit || "pcs"} className="mono" /></Field>
              <Field label="Min Qty"><Input name="min_quantity" type="number" defaultValue={editing?.min_quantity ?? 0} className="mono" /></Field>
            </div>
            <Field label="Location"><Input name="location" defaultValue={editing?.location} placeholder="Storage A-1" className="mono" /></Field>
            <DialogFooter>
              <Button type="submit">{editing ? "Save Changes" : "Add Item"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <BulkImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={(ok, fail) => {
          toast({ title: "Import complete", description: `${ok} item(s) added${fail ? `, ${fail} failed` : ""}` });
          qc.invalidateQueries(["inventory-page"]);
        }}
      />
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