import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';
import * as XLSX from 'npm:xlsx@0.18.5';
import { listAll } from "../../shared/importUtils.ts";

// Exact column headers of the connection-request import workbook, so the
// export round-trips back into the same shape.
const HEADERS = [
  "Uniq ID",
  "Request Date",
  "LOC A",
  "Platform\n(Wintel/ AIX/ Linux/ Solaris/ Appliance)",
  "Rack A",
  "Rack A\nStarting RU Location",
  "Equipment A\n(Brand)",
  "Equipment A\n(Model)",
  "Hostname A",
  "Source Interface A\n(Module  / Port)",
  "Cable Type A\n(MM Fiber / SM Fiber / UTP / etc.)",
  "Connector Type A\n(LC / RJ45 / etc.)",
  "Port Speed",
  "LOC B",
  "Rack B \n(Room-Row-Rack No)",
  "Rack B\nStarting RU Location",
  "Hostname B",
  "Source Interface B\n(Module  / Port)",
  "Panel Connection Name #1",
  "Panel Connection Name #2",
  "Panel Connection Name #3",
  "Panel Connection Name #4",
  "A End Label",
  "B End Label",
  "UTP Colour",
  "Status",
];

const CABLE_LABEL = { mm_fiber: "MM Fiber", sm_fiber: "SM Fiber", c6a_copper: "UTP" };
const ENV_LOC = { PRD: "NTT-PRD", UAT: "NTT-UAT", DR: "NTT-DR" };

// Best-effort parse of a stored description like "host iface [brand model] (ru)".
function parseDesc(desc) {
  const s = String(desc || "");
  let ru = "", brand = "", model = "";
  const ruM = s.match(/\(([^)]+)\)\s*$/);
  if (ruM) ru = ruM[1].trim();
  const eqM = s.match(/\[([^\]]+)\]/);
  if (eqM) {
    const parts = eqM[1].trim().split(/\s+/);
    brand = parts[0] || "";
    model = parts.slice(1).join(" ");
  }
  const rest = s.replace(/\[([^\]]+)\]/, "").replace(/\(([^)]+)\)\s*$/, "").trim();
  const tokens = rest.split(/\s+/).filter(Boolean);
  return { host: tokens[0] || "", iface: tokens.slice(1).join(" "), ru, brand, model };
}

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
    if (user.role !== "admin") return Response.json({ error: "Admin only" }, { status: 403 });

    const admin = base44.asServiceRole;
    const body = await req.json().catch(() => ({}));
    const idFilter = body.request_ids;
    const [allRequests, racks, connections] = await Promise.all([
      listAll(admin.entities.CablingRequest),
      listAll(admin.entities.Rack),
      listAll(admin.entities.Connection, 5000),
    ]);
    const requests = Array.isArray(idFilter) && idFilter.length
      ? allRequests.filter((r) => idFilter.includes(r.id))
      : allRequests;

    const rackById = {};
    racks.forEach((r) => { rackById[r.id] = r; });

    // Connections assigned to each request, ordered by sequence.
    const connsByReq = {};
    connections.forEach((c) => {
      if (!c.request_id) return;
      (connsByReq[c.request_id] = connsByReq[c.request_id] || []).push(c);
    });
    Object.values(connsByReq).forEach((list) =>
      list.sort((a, b) => (a.sequence || 0) - (b.sequence || 0))
    );

    const rows = requests.map((r) => {
      let d = null;
      try { d = r.import_data ? JSON.parse(r.import_data) : null; } catch { d = null; }
      const aRack = rackById[r.a_end_rack_id];
      const bRack = rackById[r.b_end_rack_id];
      const cableLabel = CABLE_LABEL[r.cable_type] || r.cable_type || "";
      const locEnv = ENV_LOC[r.environment] || r.environment || "";
      const hopLabels = (connsByReq[r.id] || []).map((c) => c.label || "");

      const aSrc = d || parseDesc(r.a_end_description);
      const bSrc = d || parseDesc(r.b_end_description);

      const out = {};
      out[HEADERS[0]] = r.request_number || (d && d.uniqId) || "";
      out[HEADERS[1]] = d ? (d.requestDate ?? "") : "";
      out[HEADERS[2]] = (d && d.locA) || locEnv;
      out[HEADERS[3]] = (d && d.platform) || "";
      out[HEADERS[4]] = (d && d.rackA) || aRack?.rack_code || "";
      out[HEADERS[5]] = (d && d.ruA) || aSrc.ru || "";
      out[HEADERS[6]] = (d && d.brandA) || aSrc.brand || "";
      out[HEADERS[7]] = (d && d.modelA) || aSrc.model || "";
      out[HEADERS[8]] = (d && d.hostA) || aSrc.host || "";
      out[HEADERS[9]] = (d && d.ifA) || aSrc.iface || "";
      out[HEADERS[10]] = (d && d.cableA) || cableLabel;
      out[HEADERS[11]] = (d && d.connA) || "";
      out[HEADERS[12]] = (d && d.speed) || "";
      out[HEADERS[13]] = (d && d.locB) || locEnv;
      out[HEADERS[14]] = (d && d.rackB) || bRack?.rack_code || "";
      out[HEADERS[15]] = (d && d.ruB) || bSrc.ru || "";
      out[HEADERS[16]] = (d && d.hostB) || bSrc.host || "";
      out[HEADERS[17]] = (d && d.ifB) || bSrc.iface || "";
      out[HEADERS[18]] = hopLabels[0] || (d && d.panelConns?.[0]) || "";
      out[HEADERS[19]] = hopLabels[1] || (d && d.panelConns?.[1]) || "";
      out[HEADERS[20]] = hopLabels[2] || (d && d.panelConns?.[2]) || "";
      out[HEADERS[21]] = hopLabels[3] || (d && d.panelConns?.[3]) || "";
      out[HEADERS[22]] = r.a_end_label || (d && d.aEndLabel) || "";
      out[HEADERS[23]] = r.b_end_label || (d && d.bEndLabel) || "";
      out[HEADERS[24]] = r.utp_colour || (d && d.utpColour) || "";
      out[HEADERS[25]] = r.status || "";
      return out;
    });

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows, { header: HEADERS });
    XLSX.utils.book_append_sheet(wb, ws, "Master-NTTUAT");
    const b64 = XLSX.write(wb, { type: "base64", bookType: "xlsx" });
    const stamp = new Date().toISOString().slice(0, 10);
    return Response.json({ file: b64, filename: `connection-requests-${stamp}.xlsx`, count: rows.length });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}