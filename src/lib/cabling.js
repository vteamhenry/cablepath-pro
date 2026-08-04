// Shared cabling utilities — path design, label generation, port helpers

/**
 * Auto-design a cabling path between End-A and End-B racks.
 *
 * The imported panel-to-panel mapping (connections with no request_id) is the
 * fixed, already-installed infrastructure. Auto-design traces that installed
 * graph to determine which panel ports are used to reach B from A.
 *
 * Same-rack requests use a direct two-port link on one panel.
 * Multi-hop manual design picks available ports across chosen intermediate panels.
 *
 * Returns { connections, portsToReserve, routedViaInstalled? } or { error }.
 */
export async function designCablingPath({ request, panels, ports, connections = [], intermediatePanels = [] }) {
  const panelById = {}; panels.forEach((p) => (panelById[p.id] = p));
  const portById = {}; ports.forEach((p) => (portById[p.id] = p));

  const ctLabel = cableTypeLabel(request.cable_type);
  const matchingPanels = panels.filter((p) => p.type === request.cable_type);
  const aPanels = matchingPanels.filter((p) => p.rack_id === request.a_end_rack_id);
  const bPanels = matchingPanels.filter((p) => p.rack_id === request.b_end_rack_id);

  if (!aPanels.length) return { error: `No ${ctLabel} panels found at A-end rack` };
  if (!bPanels.length) return { error: `No ${ctLabel} panels found at B-end rack` };

  const findAvailablePorts = (panelList, count) => {
    for (const panel of panelList) {
      const panelPorts = ports
        .filter((p) => p.panel_id === panel.id && p.status === "available")
        .sort((a, b) => a.port_number - b.port_number)
        .slice(0, count);
      if (panelPorts.length >= count) return { ports: panelPorts, panel };
    }
    return null;
  };

  const sameRack = request.a_end_rack_id === request.b_end_rack_id;

  // Same rack, no intermediates → direct two ports on one panel
  if (sameRack && intermediatePanels.length === 0) {
    const result = findAvailablePorts(aPanels, 2);
    if (!result) return { error: "Not enough available ports on A-end panel for direct connection" };
    const [p1, p2] = result.ports;
    const label = makeLabel(request.request_number, result.panel.panel_code, p1.port_number, result.panel.panel_code, p2.port_number);
    return {
      connections: [{ from_port: p1, to_port: p2, connection_type: "direct", sequence: 1, label }],
      portsToReserve: [
        { id: p1.id, label, connected_port_id: p2.id },
        { id: p2.id, label, connected_port_id: p1.id },
      ],
    };
  }

  // Multi-hop manual design (intermediate panels chosen by the user)
  if (intermediatePanels.length > 0) {
    const intermediateData = [];
    for (const ip of intermediatePanels) {
      const ipPorts = ports
        .filter((p) => p.panel_id === ip.id && p.status === "available")
        .sort((a, b) => a.port_number - b.port_number);
      if (ipPorts.length < 2) {
        return { error: `Intermediate panel ${ip.panel_code} needs at least 2 available ports (has ${ipPorts.length})` };
      }
      intermediateData.push({ panel: ip, inPort: ipPorts[0], outPort: ipPorts[1] });
    }
    const aResult = findAvailablePorts(aPanels, 1);
    const bResult = findAvailablePorts(bPanels, 1);
    if (!aResult) return { error: "No available ports at A-end panels" };
    if (!bResult) return { error: "No available ports at B-end panels" };
    const chain = [{ port: aResult.ports[0], panel: aResult.panel }];
    for (const id of intermediateData) {
      chain.push({ port: id.inPort, panel: id.panel });
      chain.push({ port: id.outPort, panel: id.panel });
    }
    chain.push({ port: bResult.ports[0], panel: bResult.panel });
    const outConnections = [];
    const portsToReserve = [];
    const seen = new Set();
    for (let i = 0; i < chain.length - 1; i++) {
      const from = chain[i], to = chain[i + 1];
      const isJumper = from.panel.id === to.panel.id;
      const label = makeLabel(request.request_number, from.panel.panel_code, from.port.port_number, to.panel.panel_code, to.port.port_number);
      outConnections.push({ from_port: from.port, to_port: to.port, connection_type: isJumper ? "direct" : "panel_to_panel", sequence: i + 1, label });
      if (!seen.has(from.port.id)) { seen.add(from.port.id); portsToReserve.push({ id: from.port.id, label, connected_port_id: to.port.id }); }
      if (!seen.has(to.port.id)) { seen.add(to.port.id); portsToReserve.push({ id: to.port.id, label, connected_port_id: from.port.id }); }
    }
    return { connections: outConnections, portsToReserve, aPanel: aResult.panel, bPanel: bResult.panel, intermediates: intermediateData.map((d) => d.panel) };
  }

  // ---- Auto-design across racks: trace the installed (imported) panel-to-panel mapping ----
  // Imported connections carry no request_id — they are fixed, already-installed infrastructure.
  const installed = (connections || []).filter((c) => !c.request_id);
  const adj = {};
  for (const c of installed) {
    const fp = portById[c.from_port_id], tp = portById[c.to_port_id];
    if (!fp || !tp) continue;
    if (fp.status === "faulty" || tp.status === "faulty") continue;
    const fpPanel = panelById[fp.panel_id], tpPanel = panelById[tp.panel_id];
    if (!fpPanel || !tpPanel) continue;
    if (fpPanel.type !== request.cable_type || tpPanel.type !== request.cable_type) continue;
    (adj[fp.id] = adj[fp.id] || []).push({ to: tp.id, conn: c });
    (adj[tp.id] = adj[tp.id] || []).push({ to: fp.id, conn: c });
  }

  // Start from the lowest-numbered non-faulty A-end port that is an endpoint of an
  // unassigned installed cable — these are the only ports that can reach B.
  const aStartPorts = ports
    .filter((p) => {
      const panel = panelById[p.panel_id];
      return panel && panel.rack_id === request.a_end_rack_id && panel.type === request.cable_type && p.status !== "faulty";
    })
    .sort((a, b) => a.port_number - b.port_number)
    .filter((p) => adj[p.id] && adj[p.id].length);
  const isBPort = (portId) => {
    const p = portById[portId];
    if (!p) return false;
    const panel = panelById[p.panel_id];
    return panel && panel.rack_id === request.b_end_rack_id;
  };

  // BFS for the shortest installed route A → B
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

  if (!best) {
    return { error: `No installed ${ctLabel} route found between A-end and B-end racks. Import the panel-to-panel mapping first.` };
  }

  const outConnections = [];
  for (let i = 0; i < best.conns.length; i++) {
    const fromPort = portById[best.path[i]];
    const toPort = portById[best.path[i + 1]];
    const fromPanel = panelById[fromPort.panel_id];
    const toPanel = panelById[toPort.panel_id];
    const isJumper = fromPanel.id === toPanel.id;
    const label = makeLabel(request.request_number, fromPanel.panel_code, fromPort.port_number, toPanel.panel_code, toPort.port_number);
    outConnections.push({
      connection_id: best.conns[i].id,
      from_port: fromPort,
      to_port: toPort,
      connection_type: isJumper ? "direct" : "panel_to_panel",
      sequence: i + 1,
      label,
    });
  }

  // Ports belong to the fixed installed plant — do not modify their status.
  return { connections: outConnections, portsToReserve: [], routedViaInstalled: true };
}

/**
 * Rank candidate intermediate panels for multi-hop design.
 *
 * Uses the installed (imported) panel-to-panel mapping to score each rack by
 * how well it bridges the A-end and B-end racks:
 *   score 3 — rack is directly linked to BOTH A and B (ideal A→I→B in 2 hops)
 *   score 2 — rack is linked to only one end
 *   score 1 — no installed link to either end (fallback by availability)
 *
 * Returns panels sorted by score, then available-port count, then panel_code.
 */
export function suggestIntermediates({ request, panels, ports, connections = [] }) {
  const panelById = {}; panels.forEach((p) => (panelById[p.id] = p));
  const portById = {}; ports.forEach((p) => (portById[p.id] = p));

  const candidates = (panels || []).filter(
    (p) =>
      p.type === request.cable_type &&
      p.rack_id !== request.a_end_rack_id &&
      p.rack_id !== request.b_end_rack_id
  );

  // Rack-level adjacency from the installed mapping (matching type, non-faulty).
  const neighbors = {};
  const addLink = (a, b) => {
    if (!a || !b || a === b) return;
    (neighbors[a] = neighbors[a] || new Set()).add(b);
    (neighbors[b] = neighbors[b] || new Set()).add(a);
  };
  for (const c of connections) {
    if (c.request_id) continue; // only installed infrastructure
    const fp = portById[c.from_port_id], tp = portById[c.to_port_id];
    if (!fp || !tp) continue;
    if (fp.status === "faulty" || tp.status === "faulty") continue;
    const fPanel = panelById[fp.panel_id], tPanel = panelById[tp.panel_id];
    if (!fPanel || !tPanel) continue;
    if (fPanel.type !== request.cable_type || tPanel.type !== request.cable_type) continue;
    addLink(fPanel.rack_id, tPanel.rack_id);
  }

  const aN = neighbors[request.a_end_rack_id] || new Set();
  const bN = neighbors[request.b_end_rack_id] || new Set();

  const scored = candidates
    .map((p) => {
      const available = (ports || []).filter((po) => po.panel_id === p.id && po.status === "available").length;
      const linksA = aN.has(p.rack_id);
      const linksB = bN.has(p.rack_id);
      let score = 1;
      if (linksA && linksB) score = 3;
      else if (linksA || linksB) score = 2;
      return { panel: p, rackId: p.rack_id, available, score, linksA, linksB };
    })
    .filter((s) => s.available >= 2)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.available - a.available ||
        a.panel.panel_code.localeCompare(b.panel.panel_code)
    );
  return scored;
}

/** Generate a technical cable label string */
export function makeLabel(requestNumber, fromPanelCode, fromPort, toPanelCode, toPort) {
  const rn = (requestNumber || "CR").replace(/[^A-Z0-9-]/gi, "");
  return `${rn} | ${fromPanelCode}:${pad(fromPort)} → ${toPanelCode}:${pad(toPort)}`;
}

const pad = (n) => String(n).padStart(2, "0");

/** Compute utilization stats for a set of ports */
export function portUtilization(ports) {
  const total = ports.length;
  const used = ports.filter((p) => p.status === "used").length;
  const reserved = ports.filter((p) => p.status === "reserved").length;
  const available = ports.filter((p) => p.status === "available").length;
  const faulty = ports.filter((p) => p.status === "faulty").length;
  return { total, used, reserved, available, faulty, pct: total ? Math.round(((used + reserved) / total) * 100) : 0 };
}

/** Generate the next sequential request number */
export function nextRequestNumber(existing) {
  const year = new Date().getFullYear();
  const count = (existing || []).filter((r) => r.request_number?.includes(`${year}`)).length;
  return `CR-${year}-${String(count + 1).padStart(3, "0")}`;
}

export function nextOrderNumber(existing) {
  const year = new Date().getFullYear();
  const count = (existing || []).filter((r) => r.order_number?.includes(`${year}`)).length;
  return `WO-${year}-${String(count + 1).padStart(3, "0")}`;
}

export const ENVIRONMENTS = ["PRD", "UAT", "DR"];
export const BRANDS = ["CommScope", "PANDUIT"];
export const ENV_BRAND = { PRD: "CommScope", UAT: "PANDUIT", DR: "PANDUIT" };

export const CABLE_TYPES = [
  { value: "mm_fiber", label: "MM Fiber" },
  { value: "sm_fiber", label: "SM Fiber" },
  { value: "c6a_copper", label: "C6A Copper" },
];

export const cableTypeLabel = (v) => CABLE_TYPES.find((c) => c.value === v)?.label || v;

export { STATUS_COLORS, PRIORITY_COLORS, StatusBadge, ENV_COLORS, EnvBadge, CABLE_TYPE_COLORS, CABLE_TYPE_LABELS, CableTypeBadge } from "@/components/StatusBadge";