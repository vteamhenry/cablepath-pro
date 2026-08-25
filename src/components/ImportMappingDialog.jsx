import React, { useState, useRef } from "react";
import { UploadCloud, FileSpreadsheet, Loader2, CheckCircle2, AlertCircle } from "lucide-react";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";

export default function ImportMappingDialog({ open, onOpenChange, onDone }) {
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const inputRef = useRef(null);

  const reset = () => {
    setFile(null); setResult(null); setError("");
    if (inputRef.current) inputRef.current.value = "";
  };

  const run = async () => {
    if (!file) return;
    setBusy(true); setError(""); setResult(null);
    try {
      const { file_url } = await base44.integrations.Core.UploadFile({ file });
      const res = await base44.functions.invoke("importPortMapping", { file_url });
      setResult(res.data);
      onDone?.(res.data);
    } catch (err) {
      setError(err?.response?.data?.error || err.message || "Import failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset(); }}>
      <DialogContent className="bg-card border-border max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-accent" /> Import Panel-to-Panel Mapping
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Upload an XLSX with columns: Connection, Connection_Name, Source_Rack_Full_Name, Source_Port, Destination_Rack_Full_Name, Destination_Port, Cable_Type, Status.
            Port codes must follow the <span className="mono">[prefix][Rack][U##][P##]</span> format (e.g. MM4AB05U53P01).
          </DialogDescription>
        </DialogHeader>

        {!result && (
          <label className="flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border hover:border-accent/40 hover:bg-accent/5 transition-colors py-10 cursor-pointer">
            <UploadCloud className="w-8 h-8 text-muted-foreground" />
            <span className="text-sm text-muted-foreground">
              {file ? file.name : "Click to select an .xlsx file"}
            </span>
            <input ref={inputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) setFile(f); }} />
          </label>
        )}

        {busy && (
          <div className="flex items-center justify-center gap-2 py-6 text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span className="text-sm">Parsing spreadsheet and building infrastructure…</span>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-400 flex items-start gap-1.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />{error}
          </div>
        )}

        {result && (
          <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-4 space-y-2">
            <div className="flex items-center gap-2 text-emerald-400 text-sm font-medium">
              <CheckCircle2 className="w-4 h-4" /> Import complete
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs mono">
              <Stat label="Rows parsed" value={result.rowsParsed} />
              <Stat label="Rows skipped" value={result.rowsSkipped} />
              <Stat label="Racks created" value={result.racksCreated} />
              <Stat label="Panels created" value={result.panelsCreated} />
              <Stat label="Ports created" value={result.portsCreated} />
              <Stat label="Connections created" value={result.connectionsCreated} />
            </div>
          </div>
        )}

        <DialogFooter>
          {result ? (
            <Button onClick={() => { reset(); onOpenChange(false); }} className="bg-accent text-accent-foreground hover:bg-accent/90">Done</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => { reset(); onOpenChange(false); }} disabled={busy}>Cancel</Button>
              <Button onClick={run} disabled={busy || !file} className="bg-accent text-accent-foreground hover:bg-accent/90">
                {busy ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <UploadCloud className="w-4 h-4 mr-1" />}
                Import Mapping
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Stat({ label, value }) {
  return (
    <div className="flex items-center justify-between rounded border border-border bg-muted/20 px-2.5 py-1.5">
      <span className="text-muted-foreground uppercase tracking-wider text-[10px]">{label}</span>
      <span className="font-semibold text-foreground">{value ?? 0}</span>
    </div>
  );
}