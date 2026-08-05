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

  // Adjacency over installed (unassigned) connections of matching type.
  const adj = {};
  for (const c of connections) {
    if (c.request_id) continue;
    if (assignedConnIds.has(c.id)) continue;
    const fp = portById[c.from_port_id], tp = portById[c.to_port_id];
    if (!fp || !tp) continue;
    if (fp.status === "faulty" || tp.status === "faulty") continue;
    const fPanel = panelById[fp.panel_id], tPanel = panelById[tp.panel_id];
    if (!fPanel || !tPanel) continue;
    if (fPanel.type !== ct || tPanel.type !== ct) continue;
    (adj[fp.id] = adj[fp.id] || []).push({ to: tp.id, conn: c });
    (adj[tp.id] = adj[tp.id] || []).push({ to: fp.id, conn: c });
  }

  const aStartPorts = ports
    .filter((p) => {
      const panel = panelById[p.panel_id];
      return panel && panel.rack_id === aRack && panel.type === ct && p.status !== "faulty";
    })
    .sort((a, b) => a.port_number - b.port_number)
    .filter((p) => adj[p.id] && adj[p.id].length);
  const isBPort = (portId) => {
    const p = portById[portId]; if (!p) return false;
    const panel = panelById[p.panel_id];
    return panel && panel.rack_id === bRack;
  };

  let best = null;
  const visited = new Set();
  const queue = aStartPorts.map((p) => ({ portId: p.id, path: [p.id], conns: [] }));
  while (queue.length) {
    const node = queue.shift();
    if (visited.has(node.portId)) continue;
    visited.add(node.portId);
    if (node.path.length > 1 && isBPort(node.portId)) { best = node; break; }
    for (const n of adj[node.portId] || []) {
      if (node.path.includes(n.to)) continue;
      queue.push({ portId: n.to, path: [...node.path, n.to], conns: [...node.conns, n.conn] });
    }
  }

  if (!best) return { error: `No installed ${ct} route found between A-end and B-end racks` };

  const assignConns = [];
  for (let i = 0; i < best.conns.length; i++) {
    assignConns.push({ id: best.conns[i].id, request_id: request.id, sequence: i + 1 });
  }
  return { designed: true, kind: "installed", hops: best.conns.length, assignConns, assignConnIds: best.conns.map((c) => c.id) };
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