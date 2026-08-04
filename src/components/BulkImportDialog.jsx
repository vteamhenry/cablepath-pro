import React, { useState, useRef } from "react";
import { UploadCloud, FileSpreadsheet, Loader2, CheckCircle2, AlertCircle, Download } from "lucide-react";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";

const CATEGORIES = ["cable", "connector", "panel", "tool", "module", "other"];
const CSV_TEMPLATE = "sku,name,category,type,quantity,unit,min_quantity,location\nCAB-LC-DUP-1M,LC Duplex Fiber 1m,cable,LC,50,meters,10,Storage A-1\nCON-RJ45-CAT6,RJ45 Cat6 Connector,connector,RJ45,200,pcs,25,Storage B-2";

export default function BulkImportDialog({ open, onOpenChange, onImported }) {
  const [file, setFile] = useState(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [rows, setRows] = useState([]);
  const [errors, setErrors] = useState([]);
  const inputRef = useRef(null);

  const reset = () => {
    setFile(null); setRows([]); setErrors([]);
    if (inputRef.current) inputRef.current.value = "";
  };

  const normalizeRow = (r, idx) => {
    const errs = [];
    const sku = String(r.sku || r.SKU || "").trim();
    const name = String(r.name || r.Name || r.item_name || "").trim();
    let category = String(r.category || r.Category || "other").toLowerCase().trim();
    if (!CATEGORIES.includes(category)) category = "other";
    const type = String(r.type || r.Type || "").trim();
    const quantity = Number(r.quantity ?? r.Quantity ?? 0) || 0;
    const unit = String(r.unit || r.Unit || "pcs").trim() || "pcs";
    const min_quantity = Number(r.min_quantity ?? r.Min_Quantity ?? r.min_qty ?? 0) || 0;
    const location = String(r.location || r.Location || "").trim();

    if (!sku) errs.push("missing SKU");
    if (!name) errs.push("missing name");

    return { _idx: idx, sku, name, category, type, quantity, unit, min_quantity, location, _errors: errs };
  };

  const handleFile = async (f) => {
    setFile(f);
    setRows([]); setErrors([]);
    setParsing(true);
    try {
      const { file_url } = await base44.integrations.Core.UploadFile({ file: f });
      const schema = {
        type: "object",
        properties: {
          sku: { type: "string" }, name: { type: "string" },
          category: { type: "string" }, type: { type: "string" },
          quantity: { type: "number" }, unit: { type: "string" },
          min_quantity: { type: "number" }, location: { type: "string" },
        },
      };
      const res = await base44.integrations.Core.ExtractDataFromUploadedFile({
        file_url, json_schema: schema,
      });
      if (res.status !== "success") {
        setErrors([res.details || "Could not parse file"]);
        setParsing(false);
        return;
      }
      const list = Array.isArray(res.output) ? res.output : [res.output];
      const normalized = list.map(normalizeRow);
      setRows(normalized);
      setErrors(normalized.filter((r) => r._errors.length).length ? [] : []);
    } catch (err) {
      setErrors([err.message || "Failed to parse spreadsheet"]);
    } finally {
      setParsing(false);
    }
  };

  const validRows = rows.filter((r) => r._errors.length === 0);

  const importNow = async () => {
    if (!validRows.length) return;
    setImporting(true);
    let ok = 0; let fail = 0;
    try {
      // bulkCreate in chunks of 100
      for (let i = 0; i < validRows.length; i += 100) {
        const chunk = validRows.slice(i, i + 100).map(({ _idx, _errors, ...payload }) => payload);
        try {
          await base44.entities.InventoryItem.bulkCreate(chunk);
          ok += chunk.length;
        } catch (e) {
          fail += chunk.length;
        }
      }
      onImported(ok, fail);
      reset();
      onOpenChange(false);
    } finally {
      setImporting(false);
    }
  };

  const downloadTemplate = () => {
    const blob = new Blob([CSV_TEMPLATE], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "inventory_template.csv"; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset(); }}>
      <DialogContent className="bg-card border-border max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-accent" /> Bulk Import Inventory
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Upload a CSV or Excel file. Columns: sku, name, category, type, quantity, unit, min_quantity, location.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={downloadTemplate}>
            <Download className="w-3.5 h-3.5 mr-1" /> Download CSV Template
          </Button>
        </div>

        {/* Dropzone */}
        {!rows.length && !parsing && (
          <label className="flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border hover:border-accent/40 hover:bg-accent/5 transition-colors py-10 cursor-pointer">
            <UploadCloud className="w-8 h-8 text-muted-foreground" />
            <span className="text-sm text-muted-foreground">
              {file ? file.name : "Click to select a CSV or Excel file"}
            </span>
            <input ref={inputRef} type="file" accept=".csv,.xlsx,.xls,.json" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); }} />
          </label>
        )}

        {parsing && (
          <div className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin" /> Parsing spreadsheet…
          </div>
        )}

        {errors.length > 0 && (
          <div className="rounded-lg border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-400">
            {errors.map((e, i) => <div key={i} className="flex items-center gap-1.5"><AlertCircle className="w-3.5 h-3.5 shrink-0" />{e}</div>)}
          </div>
        )}

        {/* Preview table */}
        {rows.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center gap-3 text-xs">
              <span className="text-emerald-400 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" />{validRows.length} valid</span>
              {rows.length - validRows.length > 0 && (
                <span className="text-red-400 flex items-center gap-1"><AlertCircle className="w-3.5 h-3.5" />{rows.length - validRows.length} with errors</span>
              )}
              <span className="text-muted-foreground mono ml-auto">{rows.length} rows parsed</span>
            </div>
            <div className="max-h-64 overflow-auto rounded-lg border border-border">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-muted/30">
                  <tr className="text-[10px] mono text-muted-foreground uppercase tracking-wider border-b border-border">
                    <th className="text-left px-3 py-2">SKU</th>
                    <th className="text-left px-3 py-2">Name</th>
                    <th className="text-left px-3 py-2">Cat</th>
                    <th className="text-right px-3 py-2">Qty</th>
                    <th className="text-left px-3 py-2">Issues</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r._idx} className={`border-b border-border/30 ${r._errors.length ? "bg-red-500/5" : ""}`}>
                      <td className="px-3 py-2 mono">{r.sku || "—"}</td>
                      <td className="px-3 py-2">{r.name || "—"}</td>
                      <td className="px-3 py-2 mono uppercase text-muted-foreground">{r.category}</td>
                      <td className="px-3 py-2 text-right mono">{r.quantity}</td>
                      <td className="px-3 py-2 text-red-400">{r._errors.join(", ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => { reset(); onOpenChange(false); }}>Cancel</Button>
          <Button onClick={importNow} disabled={importing || !validRows.length} className="bg-accent text-accent-foreground hover:bg-accent/90">
            {importing ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <UploadCloud className="w-4 h-4 mr-1" />}
            Import {validRows.length || ""} Item{validRows.length === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}