import React, { useMemo } from "react";
import { MapPin } from "lucide-react";

// Lays out all racks on a grid (row = horizontal lane, position = slot along lane)
// and draws the multi-hop path as an SVG polyline through the involved racks.
export default function FloorPlanView({ racks = [], connections = [], portMap = {}, panelMap = {}, aRackId, bRackId }) {
  // Determine the ordered list of rack ids the path traverses.
  const pathRackIds = useMemo(() => {
    if (!connections.length) return [];
    const sorted = [...connections].sort((a, b) => (a.sequence || 0) - (b.sequence || 0));
    const ids = [];
    sorted.forEach((c) => {
      const fromPort = portMap[c.from_port_id];
      const toPort = portMap[c.to_port_id];
      const fromPanel = fromPort ? panelMap[fromPort.panel_id] : null;
      const toPanel = toPort ? panelMap[toPort.panel_id] : null;
      const fromRackId = fromPanel?.rack_id;
      const toRackId = toPanel?.rack_id;
      if (fromRackId && ids[ids.length - 1] !== fromRackId) ids.push(fromRackId);
      if (toRackId && ids[ids.length - 1] !== toRackId) ids.push(toRackId);
    });
    return ids;
  }, [connections, portMap, panelMap]);

  // Grid layout: rows sorted; within each row, racks sorted by position.
  const { rows, cellW, cellH, padX, padY, positions, width, height } = useMemo(() => {
    const rowSet = [...new Set(racks.map((r) => r.row || "—"))].sort();
    const rowMap = {};
    rowSet.forEach((row) => {
      rowMap[row] = racks
        .filter((r) => (r.row || "—") === row)
        .sort((a, b) => String(a.position || "").localeCompare(String(b.position || ""), undefined, { numeric: true }));
    });
    const maxInRow = Math.max(1, ...rowSet.map((r) => rowMap[r].length));
    const padX = 40; const padY = 40;
    const cellW = 110; const cellH = 76;
    const width = padX * 2 + maxInRow * cellW;
    const height = padY * 2 + rowSet.length * cellH;
    const positions = {};
    rowSet.forEach((row, ri) => {
      rowMap[row].forEach((rack, ci) => {
        positions[rack.id] = {
          x: padX + ci * cellW + cellW / 2,
          y: padY + ri * cellH + cellH / 2,
        };
      });
    });
    return { rows: rowSet, cellW, cellH, padX, padY, positions, width, height };
  }, [racks]);

  const involvedSet = useMemo(() => new Set(pathRackIds), [pathRackIds]);
  const pathPoints = pathRackIds.map((id) => positions[id]).filter(Boolean);

  if (!racks.length) {
    return (
      <div className="text-center py-10 text-muted-foreground">
        <MapPin className="w-8 h-8 mx-auto mb-2 opacity-40" />
        <p className="text-sm">No racks deployed on the floor plan.</p>
      </div>
    );
  }

  return (
    <div className="relative w-full overflow-x-auto rounded-lg border border-border bg-muted/5 grid-bg">
      <svg width={width} height={height} className="block" style={{ minWidth: width }}>
        {/* Path polyline */}
        {pathPoints.length > 1 && (
          <>
            <polyline
              points={pathPoints.map((p) => `${p.x},${p.y}`).join(" ")}
              fill="none"
              stroke="hsl(217 91% 60%)"
              strokeWidth={3}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray="2 0"
              style={{ filter: "drop-shadow(0 0 6px hsl(217 91% 60% / 0.5))" }}
            />
            {/* Direction dots at each hop */}
            {pathPoints.map((p, i) => (
              <circle key={i} cx={p.x} cy={p.y} r={5} fill="hsl(217 91% 60%)" stroke="hsl(240 6% 9%)" strokeWidth={1.5} />
            ))}
            {/* Sequence labels */}
            {pathPoints.map((p, i) => (
              <text key={i} x={p.x} y={p.y - 14} textAnchor="middle" className="mono"
                fill="hsl(217 91% 70%)" fontSize="11" fontWeight="700">
                {i === 0 ? "A" : i === pathPoints.length - 1 ? "B" : `H${i}`}
              </text>
            ))}
          </>
        )}

        {/* Rack boxes */}
        {racks.map((rack) => {
          const pos = positions[rack.id];
          if (!pos) return null;
          const involved = involvedSet.has(rack.id);
          const isA = rack.id === aRackId;
          const isB = rack.id === bRackId;
          const w = cellW - 24; const h = cellH - 24;
          const x = pos.x - w / 2; const y = pos.y - h / 2;
          return (
            <g key={rack.id}>
              <rect
                x={x} y={y} width={w} height={h} rx={8}
                fill={involved ? "hsl(217 91% 60% / 0.15)" : "hsl(240 6% 9%)"}
                stroke={involved ? "hsl(217 91% 60%)" : "hsl(240 5% 16%)"}
                strokeWidth={involved ? 2 : 1}
              />
              {(isA || isB) && (
                <rect x={x - 2} y={y - 2} width={w + 4} height={h + 4} rx={10}
                  fill="none" stroke={isA ? "hsl(142 71% 45%)" : "hsl(38 92% 50%)"}
                  strokeWidth={1.5} strokeDasharray="3 3" />
              )}
              <text x={pos.x} y={pos.y - 4} textAnchor="middle" className="mono"
                fill={involved ? "hsl(217 91% 85%)" : "hsl(240 5% 65%)"}
                fontSize="12" fontWeight="700">
                {rack.rack_code}
              </text>
              <text x={pos.x} y={pos.y + 12} textAnchor="middle" className="mono"
                fill="hsl(240 5% 45%)" fontSize="9">
                {rack.row}{rack.position ? `-${rack.position}` : ""}
              </text>
            </g>
          );
        })}
      </svg>

      {/* Legend */}
      <div className="absolute top-3 right-3 flex flex-col gap-1.5 rounded-lg border border-border bg-card/90 backdrop-blur px-3 py-2 text-[10px] mono">
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded border-2 border-emerald-500" /> A-End
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded border-2 border-amber-500" /> B-End
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded bg-accent/15 border-2 border-accent" /> On Path
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-0.5 bg-accent" /> Cable Route
        </div>
      </div>
    </div>
  );
}