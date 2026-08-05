import React, { useState, useRef, useEffect } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Search } from "lucide-react";

// Searchable hostname picker. The device list is filtered upstream by env/rack;
// here the user can free-text search within that list and pick a match, or type
// a custom hostname. Replaces the native <datalist> which filtered unreliably.
export default function HostnamePicker({ label, devices, value, onChange, placeholder }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value || "");
  const ref = useRef(null);

  useEffect(() => { setQuery(value || ""); }, [value]);

  useEffect(() => {
    const onClick = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const q = query.toLowerCase().trim();
  const matches = (devices || [])
    .filter((d) => !q ||
      String(d.hostname || "").toLowerCase().includes(q) ||
      String(d.brand || "").toLowerCase().includes(q) ||
      String(d.model || "").toLowerCase().includes(q))
    .slice(0, 12);

  return (
    <div className="space-y-1.5" ref={ref}>
      <Label className="text-[11px] mono text-muted-foreground uppercase tracking-wider">{label}</Label>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none z-10" />
        <Input
          value={query}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); onChange(e.target.value); }}
          onFocus={() => setOpen(true)}
          className="mono pl-9"
          placeholder={placeholder}
          autoComplete="off"
        />
        {open && matches.length > 0 && (
          <div className="absolute z-50 mt-1 w-full max-h-60 overflow-auto rounded-md border border-border bg-popover shadow-lg">
            {matches.map((d) => (
              <button
                type="button"
                key={d.id}
                onClick={() => { onChange(d.hostname); setQuery(d.hostname); setOpen(false); }}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-accent/15"
              >
                <span className="mono text-xs">{d.hostname}</span>
                <span className="text-[10px] mono text-muted-foreground truncate">
                  {[d.brand, d.model, d.ru && `U${d.ru}`].filter(Boolean).join(" ")}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}