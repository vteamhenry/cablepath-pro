import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';
import * as XLSX from 'npm:xlsx@0.18.5';
import { listAll, listAllStable } from "../../shared/importUtils.ts";

// Exact column headers of the PANDUIT label print workbook (two sheets).
const MIDDLE_HEADERS = [
  "Uniq ID",
  "Rack A / Rack B",
  "Rack A / Rack B Starting RU Location",
  "Type",
  "UTP Cable Colour",
  "A / B End Label",
  "A/B End",
  '*Each label required 2 copies, sort by "Type" -> "Rack A/Rack B" -> "Starting RU Location"',
];

const INTER_HEADERS = [
  "Uniq ID",
  "UTP Cable Colour",
  "Port A Label",
  "Port B Label",
  "Cable#",
  '*Each label required 1 copy, sort by "Port A Label"',
];

const TYPE_LABEL = { mm_fiber: "MM", sm_fiber: "SM", c6a_copper: "UTP" };

const HOP_RE = /^[A-Z0-9]+U\d+P\d+-[A-Z0-9]+U\d+P\d+$/i;

function cmp(a, b) {
  a = String(a == null ? "" : a);
  b = String(b == null ? "" : b);
  return a < b ? -1 : a > b ? 1 : 0;
}

// Starting RU location is stored as the trailing parenthesised token of the
// endpoint description, e.g. "host iface (Front-U35)" -> "Front-U35".
function ruFromDesc(desc) {
  const m = String(desc || "").match(/\(([^)]+)\)\s*$/);
  return m ? m[1].trim() : "";
}

// Middle lines of an A/B end label are the hop segments "fromPort-toPort".
// The first and last lines are the device "host: iface" endpoints.
function hopsFromLabel(label) {
  return String(label || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => HOP_RE.test(l));
}

function splitHop(h) {
  const m = h.match(/^([A-Z0-9]+U\d+P\d+)-([A-Z0-9]+U\d+P\d+)$/i);
  return m ? { from: m[1], to: m[2] } : null;
}

// Rack key of a port label = everything before the trailing U##P##, used to
// tell when two ports live in the same rack (an intra-rack front-rear jumper).
function rackKeyOf(portLabel) {
  const m = String(portLabel || "").match(/^(.*)U\d+P\d+$/);
  return m ? m[1] : String(portLabel || "");
}

// Parse a "host iface [brand model] (RU)" endpoint description into host + interface.
function parseEndpoint(desc) {
  const toks = String(desc || "").trim().split(/\s+/);
  if (!toks.length || !toks[0]) return { host: "", iface: "" };
  const host = toks[0];
  const iface = toks[1] && !/^[[(]/.test(toks[1]) ? toks[1] : "";
  return { host, iface };
}

// Build A/B end patch-cord labels from the request's assigned connections when the
// stored a_end_label / b_end_label are missing (e.g. requests designed via auto-design
// rather than imported with labels). Only inter-rack backbone segments are listed,
// each oriented along the A->B path flow; intra-rack jumpers are omitted (the
// InterConnect sheet derives them from rack continuity between backbone segments).
function buildPatchLabels({ conns, portById, panelById, aEndRackId, aEndDescription, bEndDescription }) {
  const sorted = (conns || []).slice().sort((a, b) => a.sequence - b.sequence);
  if (!sorted.length) return { a: "", b: "" };
  const portRack = (pid) => {
    const p = portById[pid];
    if (!p) return null;
    const panel = panelById && panelById[p.panel_id];
    return panel ? panel.rack_id : null;
  };
  // Ordered port-id chain along the path flow (A -> B).
  const chain = [];
  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i];
    const f = c.from_port_id, t = c.to_port_id;
    if (i === 0) {
      const aSide = portRack(f) === aEndRackId ? f : (portRack(t) === aEndRackId ? t : f);
      chain.push(aSide, aSide === f ? t : f);
    } else {
      const last = chain[chain.length - 1];
      chain.push(last === f ? t : f);
    }
  }
  const aSegs = [];
  for (let i = 0; i < sorted.length; i++) {
    const p0 = chain[i], p1 = chain[i + 1];
    if (!p0 || !p1) continue;
    if (portRack(p0) === portRack(p1)) continue; // intra-rack jumper
    const l0 = portById[p0] && portById[p0].label;
    const l1 = portById[p1] && portById[p1].label;
    if (!l0 || !l1) return { a: "", b: "" };
    aSegs.push(`${l0}-${l1}`);
  }
  if (!aSegs.length) return { a: "", b: "" };
  const { host: hostA, iface: ifA } = parseEndpoint(aEndDescription);
  const { host: hostB, iface: ifB } = parseEndpoint(bEndDescription);
  const head = (h, i) => (h ? `${h}: ${i || ""}` : "");
  const aLines = [];
  if (head(hostA, ifA)) aLines.push(head(hostA, ifA));
  for (const s of aSegs) aLines.push(s);
  if (head(hostB, ifB)) aLines.push(head(hostB, ifB));
  const bLines = [];
  if (head(hostB, ifB)) bLines.push(head(hostB, ifB));
  for (const s of aSegs.slice().reverse()) {
    const [f, t] = s.split("-");
    bLines.push(`${t}-${f}`);
  }
  if (head(hostA, ifA)) bLines.push(head(hostA, ifA));
  return { a: aLines.join("\n"), b: bLines.join("\n") };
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
    const [allRequests, racks, allConns, allPorts, allPanels] = await Promise.all([
      listAll(admin.entities.CablingRequest),
      listAll(admin.entities.Rack),
      listAllStable(admin.entities.Connection),
      listAllStable(admin.entities.Port),
      listAllStable(admin.entities.Panel),
    ]);
    const requests = Array.isArray(idFilter) && idFilter.length
      ? allRequests.filter((r) => idFilter.includes(r.id))
      : allRequests;

    const rackById = {};
    racks.forEach((r) => { rackById[r.id] = r; });
    const portById = {};
    allPorts.forEach((p) => { portById[p.id] = p; });
    const panelById = {};
    allPanels.forEach((p) => { panelById[p.id] = p; });
    const connsByReq = {};
    allConns.forEach((c) => { if (c.request_id) (connsByReq[c.request_id] = connsByReq[c.request_id] || []).push(c); });

    const middle = [];
    const inter = [];

    for (const r of requests) {
      const type = TYPE_LABEL[r.cable_type] || "";
      const aRack = (rackById[r.a_end_rack_id] && rackById[r.a_end_rack_id].rack_code) || "";
      const bRack = (rackById[r.b_end_rack_id] && rackById[r.b_end_rack_id].rack_code) || "";
      const aRU = ruFromDesc(r.a_end_description);
      const bRU = ruFromDesc(r.b_end_description);
      let aLabel = r.a_end_label || "";
      let bLabel = r.b_end_label || "";
      if (!aLabel && !bLabel) {
        const cs = (connsByReq[r.id] || []).slice().sort((x, y) => x.sequence - y.sequence);
        const built = buildPatchLabels({ conns: cs, portById, panelById, aEndRackId: r.a_end_rack_id, aEndDescription: r.a_end_description, bEndDescription: r.b_end_description });
        aLabel = built.a; bLabel = built.b;
      }
      const uniq = r.request_number || "";

      // MiddlePanel: one row per end, 2 copies of each.
      for (const end of ["A", "B"]) {
        const label = end === "A" ? aLabel : bLabel;
        if (!label) continue;
        const rack = end === "A" ? aRack : bRack;
        const ru = end === "A" ? aRU : bRU;
        const row = [uniq, rack, ru, type, String(r.utp_colour || ""), label, end, ""];
        middle.push(row, row.slice());
      }

      // InterConnect: intra-rack front-rear jumpers between consecutive hops.
      // For adjacent hops hN (A->B) and hN+1 (C->D), when B and C share a rack
      // the jumper B->C is the panel front-to-rear patch cord in that rack.
      const hops = hopsFromLabel(aLabel || bLabel);
      for (let i = 0; i < hops.length - 1; i++) {
        const cur = splitHop(hops[i]);
        const nxt = splitHop(hops[i + 1]);
        if (!cur || !nxt) continue;
        if (rackKeyOf(cur.to) && rackKeyOf(cur.to) === rackKeyOf(nxt.from)) {
          inter.push([uniq, String(r.utp_colour || ""), cur.to, nxt.from, 2, ""]);
        }
      }
    }

    // MiddlePanel sorted by Type -> Rack -> Starting RU Location.
    middle.sort((a, b) => cmp(a[3], b[3]) || cmp(a[1], b[1]) || cmp(a[2], b[2]));
    // InterConnect sorted by Port A Label.
    inter.sort((a, b) => cmp(a[2], b[2]));

    const wb = XLSX.utils.book_new();
    const wsM = XLSX.utils.aoa_to_sheet([MIDDLE_HEADERS, ...middle]);
    const wsI = XLSX.utils.aoa_to_sheet([INTER_HEADERS, ...inter]);
    XLSX.utils.book_append_sheet(wb, wsM, "MiddlePanel");
    XLSX.utils.book_append_sheet(wb, wsI, "InterConnnect");

    const b64 = XLSX.write(wb, { type: "base64", bookType: "xlsx" });
    const stamp = new Date().toISOString().slice(0, 10);
    return Response.json({
      file: b64,
      filename: `cable-labels-${stamp}.xlsx`,
      count: middle.length,
      interconnects: inter.length,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}