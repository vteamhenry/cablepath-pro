import { portUtilization, CABLE_TYPES } from "@/lib/cabling";

// Per-cable-type port utilization for a rack's ports, grouped by panel type.
export default function CableTypeUtilization({ rackPanels, rackPorts }) {
  const panelType = {};
  (rackPanels || []).forEach((p) => { panelType[p.id] = p.type; });
  const rows = CABLE_TYPES.map((c) => {
    const ports = (rackPorts || []).filter((p) => panelType[p.panel_id] === c.value);
    return { ...c, util: portUtilization(ports) };
  });
  return (
    <div className="flex items-center gap-3">
      {rows.map((t) => (
        <div
          key={t.value}
          className="flex flex-col items-center gap-1"
          title={`${t.label}: ${t.util.available}/${t.util.total} free · ${t.util.pct}% used`}
        >
          <span className="text-[9px] mono text-muted-foreground uppercase tracking-wider">{t.label}</span>
          <div className="w-16 h-1.5 rounded-full bg-muted/40 overflow-hidden flex">
            {t.util.total > 0 && (
              <>
                {t.util.used > 0 && <div className="bg-blue-500" style={{ width: `${(t.util.used / t.util.total) * 100}%` }} />}
                {t.util.reserved > 0 && <div className="bg-amber-500" style={{ width: `${(t.util.reserved / t.util.total) * 100}%` }} />}
                {t.util.faulty > 0 && <div className="bg-red-500" style={{ width: `${(t.util.faulty / t.util.total) * 100}%` }} />}
              </>
            )}
          </div>
          <span className="mono text-[10px] text-muted-foreground">{t.util.pct}%</span>
        </div>
      ))}
    </div>
  );
}