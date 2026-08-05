import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';
import { listAll, listAllStable } from "../../shared/importUtils.ts";

const pad = (n) => String(n).padStart(2, "0");
function makeLabel(requestNumber, fromPanelCode, fromPort, toPanelCode, toPort) {
  const rn = (requestNumber || "CR").replace(/[^A-Z0-9-]/gi, "");
  return `${rn} | ${fromPanelCode}:${pad(fromPort)} → ${toPanelCode}:${pad(toPort)}`;
}

// Auto-design one request in-memory. Mirrors src/lib/cabling.js designCablingPath
// (same-rack direct, otherwise BFS over installed panel-to-panel mapping).
// Returns { designed, kind?, hops? } or { error }.
function designOne({ request, panels, ports, connections, assignedConnIds, reservedPortIds }) {
  const panelById = {}; panels.forEach((p) => (panelById[p.id] = p));
  const portById = {}; ports.forEach((p) => (portById[p.id] = p));
  const ct = request.cable_type;
  const aRack = request.a_end_rack_id;
  const bRack = request.b_end_rack_id;

  const aPanels = panels.filter((p) => p.rack_id === aRack && p.type === ct);
  const bPanels = panels.filter((p) => p.rack_id === bRack && p.type === ct);

  const findAvailablePorts = (panelList, count) => {
    for (const panel of panelList) {
      const pp = ports
        .filter((p) => p.panel_id === panel.id && p.status === "available" && !reservedPortIds.has(p.id))
        .sort((a, b) => a.port_number - b.port_number)
        .slice(0, count);
      if (pp.length >= count) return { ports: pp, panel };
    }
    return null;
  };

  if (aRack === bRack) {
    const res = findAvailablePorts(aPanels, 2);
    if (!res) return { error: "Not enough available ports at A-end for direct connection" };
    const [p1, p2] = res.ports;
    const label = makeLabel(request.request_number, res.panel.panel_code, p1.port_number, res.panel.panel_code, p2.port_number);
    return {
      designed: true, kind: "direct", hops: 1,
      createConn: { request_id: request.id, from_port_id: p1.id, to_port_id: p2.id, sequence: 1, connection_type: "direct", status: "planned", label, origin: "request" },
      reservePorts: [
        { id: p1.id, status: "reserved", label, connected_port_id: p2.id },
        { id: p2.id, status: "reserved", label, connected_port_id: p1.id },
      ],
      reservePortIds: [p1.id, p2.id],
    };
  }

  if (!aPanels.length) return { error: `No ${ct} panels at A-end rack` };
  if (!bPanels.length) return { error: `No ${ct} panels at B-end rack` };

  // Rack-level adjacency from installed (unassigned), non-faulty, matching-type inter-rack links.
  const rackNeighbors = {};
  for (const c of connections) {
    if (c.request_id) continue;
    if (assignedConnIds.has(c.id)) continue;
    const fp = portById[c.from_port_id], tp = portById[c.to_port_id];
    if (!fp || !tp) continue;
    if (fp.status === "faulty" || tp.status === "faulty") continue;
    const fP = panelById[fp.panel_id], tP = panelById[tp.panel_id];
    if (!fP || !tP) continue;
    if (fP.type !== ct || tP.type !== ct) continue;
    if (fP.rack_id === tP.rack_id) continue;
    (rackNeighbors[fP.rack_id] = rackNeighbors[fP.rack_id] || new Set()).add(tP.rack_id);
    (rackNeighbors[tP.rack_id] = rackNeighbors[tP.rack_id] || new Set()).add(fP.rack_id);
  }

  // BFS shortest rack path A → B (auto-discover the hub chain).
  let chain = null;
  const rq = [[aRack]];
  const rseen = new Set([aRack]);
  while (rq.length) {
    const path = rq.shift();
    const cur = path[path.length - 1];
    if (cur === bRack) { chain = path; break; }
    for (const n of rackNeighbors[cur] || []) {
      if (!rseen.has(n)) { rseen.add(n); rq.push([...path, n]); }
    }
  }
  if (!chain) return { error: `No installed ${ct} route found between A-end and B-end racks` };

  // Index installed links by rack pair (matching type, non-faulty, unassigned).
  const linksByKey = {};
  for (const c of connections) {
    if (c.request_id) continue;
    if (assignedConnIds.has(c.id)) continue;
    const fp = portById[c.from_port_id], tp = portById[c.to_port_id];
    if (!fp || !tp) continue;
    if (fp.status === "faulty" || tp.status === "faulty") continue;
    const fP = panelById[fp.panel_id], tP = panelById[tp.panel_id];
    if (!fP || !tP) continue;
    if (fP.type !== ct || tP.type !== ct) continue;
    if (fP.rack_id === tP.rack_id) continue;
    const key = fP.rack_id < tP.rack_id ? `${fP.rack_id}|${tP.rack_id}` : `${tP.rack_id}|${fP.rack_id}`;
    (linksByKey[key] = linksByKey[key] || []).push({ conn: c, ports: { [fP.rack_id]: fp, [tP.rack_id]: tp } });
  }
  const usedLocal = new Set();
  const linksFor = (rX, rY) => {
    const key = rX < rY ? `${rX}|${rY}` : `${rY}|${rX}`;
    return (linksByKey[key] || []).filter((l) => !usedLocal.has(l.conn.id));
  };
  const panelHasLinkTo = (panelId, rX, rY) =>
    linksFor(rX, rY).some((l) => panelById[l.ports[rX].panel_id].id === panelId);

  // Pick an installed link for each consecutive rack pair, preferring same-panel jumpers.
  const segmentLinks = [];
  for (let i = 0; i < chain.length - 1; i++) {
    const rX = chain[i], rY = chain[i + 1];
    const cands = linksFor(rX, rY);
    if (!cands.length) return { error: `No installed ${ct} link for hop ${i + 1}` };
    const rNext = i < chain.length - 2 ? chain[i + 2] : null;
    const prevArrivalPanel = i > 0 ? panelById[segmentLinks[i - 1].portOnY.panel_id] : null;
    cands.sort((a, b) => {
      const aX = a.ports[rX], bX = b.ports[rX], aY = a.ports[rY], bY = b.ports[rY];
      const aPX = panelById[aX.panel_id], bPX = panelById[bX.panel_id];
      const aPY = panelById[aY.panel_id], bPY = panelById[bY.panel_id];
      let sa = 0, sb = 0;
      if (prevArrivalPanel) { if (aPX.id !== prevArrivalPanel.id) sa++; if (bPX.id !== prevArrivalPanel.id) sb++; }
      if (rNext) { if (!panelHasLinkTo(aPY.id, rY, rNext)) sa++; if (!panelHasLinkTo(bPY.id, rY, rNext)) sb++; }
      if (sa !== sb) return sa - sb;
      return (aX.port_number - bX.port_number) || (aY.port_number - bY.port_number);
    });
    const chosen = cands[0];
    usedLocal.add(chosen.conn.id);
    segmentLinks.push({ conn: chosen.conn, portOnX: chosen.ports[rX], portOnY: chosen.ports[rY] });
  }

  // Assign installed backbone links and create intra-rack jumpers at intermediate racks.
  const assignConns = [];
  const createConns = [];
  let seq = 0;
  for (let i = 0; i < segmentLinks.length; i++) {
    const sl = segmentLinks[i];
    const fP = panelById[sl.portOnX.panel_id], tP = panelById[sl.portOnY.panel_id];
    seq += 1;
    assignConns.push({ id: sl.conn.id, request_id: request.id, sequence: seq });
    if (i < segmentLinks.length - 1) {
      const arrival = sl.portOnY;
      const departure = segmentLinks[i + 1].portOnX;
      if (arrival.id !== departure.id) {
        const aP = panelById[arrival.panel_id], dP = panelById[departure.panel_id];
        seq += 1;
        createConns.push({
          request_id: request.id, from_port_id: arrival.id, to_port_id: departure.id,
          sequence: seq, connection_type: aP.id === dP.id ? "direct" : "panel_to_panel",
          status: "planned", origin: "request",
          label: makeLabel(request.request_number, aP.panel_code, arrival.port_number, dP.panel_code, departure.port_number),
        });
      }
    }
  }

  return {
    designed: true, kind: "multi", hops: assignConns.length + createConns.length,
    assignConns, assignConnIds: assignConns.map((c) => c.id), createConns,
  };
}

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
    if (user.role !== "admin") return Response.json({ error: "Admin only" }, { status: 403 });

    const body = await req.json().catch(() => ({}));
    const requestIds = Array.isArray(body.request_ids) ? body.request_ids.filter(Boolean) : [];
    if (!requestIds.length) return Response.json({ error: "request_ids required" }, { status: 400 });

    const admin = base44.asServiceRole;
    const [requests, panels, ports, connections] = await Promise.all([
      listAll(admin.entities.CablingRequest),
      listAll(admin.entities.Panel),
      listAll(admin.entities.Port, 5000),
      listAllStable(admin.entities.Connection),
    ]);

    const reqById = {}; requests.forEach((r) => (reqById[r.id] = r));

    // In-memory trackers so concurrent assignments within this batch don't collide.
    const assignedConnIds = new Set();
    const reservedPortIds = new Set();

    const connUpdates = [];
    const connsToCreate = [];
    const portReserves = [];
    const reqUpdates = [];
    const results = [];

    for (const rid of requestIds) {
      const request = reqById[rid];
      if (!request) { results.push({ id: rid, status: "skipped", reason: "not found" }); continue; }
      if (request.status && request.status !== "new") {
        results.push({ id: rid, request_number: request.request_number, status: "skipped", reason: `status ${request.status}` });
        continue;
      }
      const outcome = designOne({ request, panels, ports, connections, assignedConnIds, reservedPortIds });
      if (outcome.designed) {
        if (outcome.assignConnIds) outcome.assignConnIds.forEach((cid) => assignedConnIds.add(cid));
        if (outcome.reservePortIds) outcome.reservePortIds.forEach((pid) => reservedPortIds.add(pid));
        if (outcome.assignConns) connUpdates.push(...outcome.assignConns);
        if (outcome.createConn) connsToCreate.push(outcome.createConn);
        if (outcome.createConns) connsToCreate.push(...outcome.createConns);
        if (outcome.reservePorts) portReserves.push(...outcome.reservePorts);
        reqUpdates.push({ id: rid, status: "designed" });
        results.push({ id: rid, request_number: request.request_number, status: "designed", hops: outcome.hops });
      } else {
        results.push({ id: rid, request_number: request.request_number, status: "failed", reason: outcome.error });
      }
    }

    if (connUpdates.length) for (let i = 0; i < connUpdates.length; i += 500) await admin.entities.Connection.bulkUpdate(connUpdates.slice(i, i + 500));
    if (connsToCreate.length) for (let i = 0; i < connsToCreate.length; i += 500) await admin.entities.Connection.bulkCreate(connsToCreate.slice(i, i + 500));
    if (portReserves.length) for (let i = 0; i < portReserves.length; i += 500) await admin.entities.Port.bulkUpdate(portReserves.slice(i, i + 500));
    if (reqUpdates.length) for (let i = 0; i < reqUpdates.length; i += 500) await admin.entities.CablingRequest.bulkUpdate(reqUpdates.slice(i, i + 500));

    const designed = results.filter((r) => r.status === "designed").length;
    const failed = results.filter((r) => r.status === "failed").length;
    const skipped = results.filter((r) => r.status === "skipped").length;

    return Response.json({ designed, failed, skipped, total: results.length, results });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}