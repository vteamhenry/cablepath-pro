import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';
import * as XLSX from 'npm:xlsx@0.18.5';
import { listAll, listAllStable } from "../../shared/importUtils.ts";

// Column headers of the port-mapping import workbook, so the export round-trips
// back into importPortMapping unchanged.
const HEADERS = [
  "Connection",
  "Source_Port",
  "Destination_Port",
  "Cable_Type",
  "Status",
  "Source_Face",
  "Dest_Face",
  "Connection_Name",
];

// Cable type -> short prefix used in port codes / the Connection column.
const CABLE_ABBR = { mm_fiber: "MM", sm_fiber: "SM", c6a_copper: "C6A" };
// Cable type -> human label for the Cable_Type column.
const CABLE_LABEL = { mm_fiber: "MM Fiber", sm_fiber: "SM Fiber", c6a_copper: "C6A UTP" };

function cap(s) {
  const v = String(s || "");
  return v ? v.charAt(0).toUpperCase() + v.slice(1) : "";
}

// Build a port code like "MM4AB05U53P01" from its parts, used only when the
// stored port label is missing.
function portCode(abbr, rackCode, uPos, portNumber) {
  const p = String(portNumber).padStart(2, "0");
  return `${abbr}${rackCode}${uPos}P${p}`;
}

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
    if (user.role !== "admin") return Response.json({ error: "Admin only" }, { status: 403 });

    const admin = base44.asServiceRole;
    const [connections, ports, panels, racks] = await Promise.all([
      listAllStable(admin.entities.Connection),
      listAllStable(admin.entities.Port),
      listAll(admin.entities.Panel),
      listAll(admin.entities.Rack),
    ]);

    const portById = {};
    ports.forEach((p) => { portById[p.id] = p; });
    const panelById = {};
    panels.forEach((p) => { panelById[p.id] = p; });
    const rackById = {};
    racks.forEach((r) => { rackById[r.id] = r; });

    // One row per panel-to-panel connection, ordered like the mapping file.
    const mapped = connections
      .filter((c) => c.connection_type === "panel_to_panel")
      .map((c) => {
        const fromPort = portById[c.from_port_id];
        const toPort = portById[c.to_port_id];
        if (!fromPort || !toPort) return null;
        const fromPanel = panelById[fromPort.panel_id];
        const toPanel = panelById[toPort.panel_id];
        if (!fromPanel || !toPanel) return null;
        const fromRack = rackById[fromPanel.rack_id];
        const toRack = rackById[toPanel.rack_id];
        if (!fromRack || !toRack) return null;

        const abbr = CABLE_ABBR[fromPanel.type] || CABLE_ABBR[toPanel.type] || "MM";
        const srcRackCode = fromRack.rack_code;
        const dstRackCode = toRack.rack_code;
        const connCol = `${abbr}-${srcRackCode}-${dstRackCode}`;
        const sourcePort = fromPort.label || portCode(abbr, srcRackCode, fromPanel.u_position, fromPort.port_number);
        const destPort = toPort.label || portCode(abbr, dstRackCode, toPanel.u_position, toPort.port_number);
        const used = c.status === "installed" || c.status === "verified" || fromPort.status === "used" || toPort.status === "used";

        const out = {};
        out[HEADERS[0]] = connCol;
        out[HEADERS[1]] = sourcePort;
        out[HEADERS[2]] = destPort;
        out[HEADERS[3]] = CABLE_LABEL[fromPanel.type] || fromPanel.type || "";
        out[HEADERS[4]] = used ? "used" : "available";
        out[HEADERS[5]] = cap(fromPanel.side);
        out[HEADERS[6]] = cap(toPanel.side);
        out[HEADERS[7]] = c.label || connCol;
        return out;
      })
      .filter(Boolean);

    // Sort by connection name then source port for a stable, readable file.
    mapped.sort((a, b) => {
      const ca = a[HEADERS[7]] || "";
      const cb = b[HEADERS[7]] || "";
      if (ca !== cb) return ca < cb ? -1 : 1;
      return (a[HEADERS[1]] || "") < (b[HEADERS[1]] || "") ? -1 : 1;
    });

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(mapped, { header: HEADERS });
    XLSX.utils.book_append_sheet(wb, ws, "Port Mapping");
    const b64 = XLSX.write(wb, { type: "base64", bookType: "xlsx" });
    const stamp = new Date().toISOString().slice(0, 10);
    return Response.json({ file: b64, filename: `port-mapping-${stamp}.xlsx`, count: mapped.length });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}