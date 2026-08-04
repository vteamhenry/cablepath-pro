import React, { useState } from "react";
import { base44 } from "@/api/base44Client";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Upload, Loader2, FileSpreadsheet } from "lucide-react";
import { toast } from "@/components/ui/use-toast";

export default function ImportRequestsDialog({ open, onOpenChange, onSaved }) {
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const reset = () => { setFile(null); setResult(null); };

  const handleImport = async () => {
    if (!file) { toast({ title: "Select a file first", variant: "destructive" }); return; }
    setBusy(true);
    setResult(null);
    try {
      const up = await base44.integrations.Core.UploadFile({ file });
      const res = await base44.functions.invoke("importConnectionRequests", { file_url: up.file_url });
      const data = res.data || res;
      if (data?.error) throw new Error(data.error);
      setResult(data);
      toast({ title: "Import complete", description: `${data.requestsCreated ?? 0} requests created` });
      onSaved?.();
    } catch (err) {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o); }}>
      <DialogContent className="bg-card border-border max-w-lg">
        <DialogHeader>
          <DialogTitle>Import Connection Requests</DialogTitle>
        </DialogHeader>

        {!result ? (
          <div className="space-y-4">
            <label className="flex flex-col items-center justify-center gap-3 border-2 border-dashed border-border rounded-lg py-10 cursor-pointer hover:border-accent/50 transition-colors">
              {file ? (
                <>
                  <FileSpreadsheet className="w-8 h-8 text-accent" />
                  <span className="mono text-sm">{file.name}</span>
                </>
              ) : (
                <>
                  <Upload className="w-8 h-8 text-muted-foreground" />
                  <span className="text-sm text-muted-foreground">Click to select an .xlsx file</span>
                </>
              )}
              <input type="file" accept=".xlsx,.xls" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} />
            </label>
            <p className="text-xs text-muted-foreground">
              Expected columns: Uniq ID, Rack A, Hostname A, Source Interface A, Cable Type A, Rack B, Hostname B, Source Interface B. Optional: Panel Connection Name #1–4 (designed path), A/B End Label.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <Stat label="Rows parsed" value={result.rowsParsed} />
            <Stat label="Requests created" value={result.requestsCreated} />
            <Stat label="Requests updated" value={result.requestsUpdated} />
            <Stat label="Designed paths" value={result.designedPaths} />
            <Stat label="Connections assigned" value={result.connectionsAssigned} />
            <Stat label="Hops unmatched" value={result.hopsUnmatched} />
            <Stat label="Hops already taken" value={result.hopsTaken} />
            <Stat label="Ports marked used" value={result.portsMarkedUsed} />
            <Stat label="Patch-cord labels generated" value={result.labelsGenerated} />
            <Stat label="In-file duplicates skipped" value={result.duplicatesSkipped} />
            <Stat label="Rows without rack" value={result.rowsSkipped + result.skippedNoRack} />
            <Stat label="Racks auto-created" value={result.racksCreated} />
          </div>
        )}

        <DialogFooter>
          {result ? (
            <Button onClick={() => { reset(); onOpenChange(false); }}>Done</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
              <Button onClick={handleImport} disabled={busy || !file}>
                {busy ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Upload className="w-4 h-4 mr-1" />}
                Import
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
    <div className="flex items-center justify-between rounded-lg bg-muted/30 px-3 py-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="mono font-semibold">{value ?? 0}</span>
    </div>
  );
}