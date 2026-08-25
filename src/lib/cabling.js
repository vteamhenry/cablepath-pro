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

  // Auto-discover the hub chain for multi-rack requests when no intermediates were
  // supplied — finds the shortest available installed backbone route and feeds the
  // intermediate racks into the multi-hop design below.
  let hubs = intermediatePanels;
  if (hubs.length === 0 && !sameRack) {
    const discovered = autoDiscoverHubs({ request, panels, ports, connections });
    if (discovered.chain && discovered.intermediates.length) hubs = discovered.intermediates;
  }

  // Multi-hop design: route through the installed (imported) inter-rack mapping for
  // each rack-to-rack hop (ASSIGNING existing backbone cables), and create only the
  // intra-rack jumper at each intermediate rack (a request patch cord). No new
  // inter-rack mapping is invented.
  if (hubs.length > 0) {
    const installed = (connections || []).filter((c) => !c.request_id);

    // Index installed links by rack pair, keeping the port on each rack side.
    const linksByKey = {};
    for (const c of installed) {
      const fp = portById[c.from_port_id], tp = portById[c.to_port_id];
      if (!fp || !tp) continue;
      if (fp.status === "faulty" || tp.status === "faulty") continue;
      const fP = panelById[fp.panel_id], tP = panelById[tp.panel_id];
      if (!fP || !tP) continue;
      if (fP.type !== request.cable_type || tP.type !== request.cable_type) continue;
      const key = fP.rack_id < tP.rack_id ? `${fP.rack_id}|${tP.rack_id}` : `${tP.rack_id}|${fP.rack_id}`;
      (linksByKey[key] = linksByKey[key] || []).push({ conn: c, ports: { [fP.rack_id]: fp, [tP.rack_id]: tp } });
    }

    // Ordered, de-duplicated intermediate racks (selected panels → their racks),
    // excluding the A and B racks.
    const chain = [request.a_end_rack_id];
    hubs.forEach((p) => {
      if (p.rack_id && p.rack_id !== request.a_end_rack_id && p.rack_id !== request.b_end_rack_id && chain[chain.length - 1] !== p.rack_id) chain.push(p.rack_id);
    });
    chain.push(request.b_end_rack_id);

    const usedLinkIds = new Set();
    const linksFor = (rX, rY) => {
      const key = rX < rY ? `${rX}|${rY}` : `${rY}|${rX}`;
      return (linksByKey[key] || []).filter((l) => !usedLinkIds.has(l.conn.id));
    };
    // Does a given panel have an unused installed link from rack rX to rack rY?
    const panelHasLinkTo = (panelId, rX, rY) =>
      linksFor(rX, rY).some((l) => panelById[l.ports[rX].panel_id].id === panelId);

    // Pick an installed link for each consecutive rack pair. For intermediate hops,
    // prefer a link whose departure port sits on the same panel as the previous
    // hop's arrival port (clean front-panel jumper).
    const segmentLinks = [];
    for (let i = 0; i < chain.length - 1; i++) {
      const rX = chain[i], rY = chain[i + 1];
      const cands = linksFor(rX, rY);
      if (!cands.length) {
        return { error: `No installed ${ctLabel} link for hop ${i + 1} (${rX === request.a_end_rack_id ? "A-end" : "intermediate"} → next). Import the panel-to-panel mapping or pick different intermediates.` };
      }
      // Prefer links that keep every intermediate jumper on a single panel:
      //   - left: departure port (on rX) shares a panel with the previous arrival (same-panel jumper on the left)
      //   - onward: arrival port (on rY) sits on a panel that also has a link to the next rack (enables a same-panel jumper on the right)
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
      usedLinkIds.add(chosen.conn.id);
      segmentLinks.push({ conn: chosen.conn, portOnX: chosen.ports[rX], portOnY: chosen.ports[rY] });
    }

    const outConnections = [];
    let seq = 0;
    for (let i = 0; i < segmentLinks.length; i++) {
      const sl = segmentLinks[i];
      const fromPanel = panelById[sl.portOnX.panel_id];
      const toPanel = panelById[sl.portOnY.panel_id];
      seq += 1;
      // Backbone hop — assigned installed cable (no new mapping created).
      outConnections.push({
        connection_id: sl.conn.id,
        from_port: sl.portOnX,
        to_port: sl.portOnY,
        connection_type: fromPanel.id === toPanel.id ? "direct" : "panel_to_panel",
        sequence: seq,
        label: makeLabel(request.request_number, fromPanel.panel_code, sl.portOnX.port_number, toPanel.panel_code, sl.portOnY.port_number),
      });
      // Intra-rack jumper at the intermediate rack connecting this hop's arrival to the next hop's departure.
      if (i < segmentLinks.length - 1) {
        const arrival = sl.portOnY;
        const departure = segmentLinks[i + 1].portOnX;
        if (arrival.id !== departure.id) {
          const aPanel = panelById[arrival.panel_id];
          const dPanel = panelById[departure.panel_id];
          seq += 1;
          outConnections.push({
            from_port: arrival,
            to_port: departure,
            connection_type: aPanel.id === dPanel.id ? "direct" : "panel_to_panel",
            sequence: seq,
            label: makeLabel(request.request_number, aPanel.panel_code, arrival.port_number, dPanel.panel_code, departure.port_number),
          });
        }
      }
    }

    // Installed backbone ports are left untouched (same as the no-intermediate
    // installed route); the jumpers are patch cords created on apply.
    return { connections: outConnections, portsToReserve: [], routedViaInstalled: true, intermediates: hubs };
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
 * Design a direct patch cord: one available port on an A-end panel wired straight
 * to one available port on a B-end panel (no installed backbone, no hops).
 * Used as a manual fallback when auto / multi-hop design finds no route.
 *
 * Returns { connections, portsToReserve, direct: true } or { error }.
 */
export function designDirectPatch({ request, panels, ports }) {
  const ctLabel = cableTypeLabel(request.cable_type);
  const matchingPanels = panels.filter((p) => p.type === request.cable_type);
  const aPanels = matchingPanels.filter((p) => p.rack_id === request.a_end_rack_id);
  const bPanels = matchingPanels.filter((p) => p.rack_id === request.b_end_rack_id);

  const firstAvailable = (panelList) => {
    for (const panel of panelList) {
      const p = ports
        .filter((x) => x.panel_id === panel.id && x.status === "available")
        .sort((a, b) => a.port_number - b.port_number)[0];
      if (p) return { port: p, panel };
    }
    return null;
  };

  const aRes = firstAvailable(aPanels);
  const bRes = firstAvailable(bPanels);
  if (!aRes) return { error: `No available ${ctLabel} port on an A-end panel` };
  if (!bRes) return { error: `No available ${ctLabel} port on a B-end panel` };

  const label = makeLabel(request.request_number, aRes.panel.panel_code, aRes.port.port_number, bRes.panel.panel_code, bRes.port.port_number);
  return {
    connections: [{ from_port: aRes.port, to_port: bRes.port, connection_type: "direct", sequence: 1, label }],
    portsToReserve: [
      { id: aRes.port.id, label, connected_port_id: bRes.port.id },
      { id: bRes.port.id, label, connected_port_id: aRes.port.id },
    ],
    direct: true,
  };
}

/**
 * Auto-discover the shortest available installed backbone route between the A-end
 * and B-end racks and return the intermediate (hub) racks/panels along it.
 *
 * Used by designCablingPath when no intermediates are supplied, so multi-rack
 * requests are assigned automatically instead of requiring manual hub selection.
 *
 * Returns { chain: rackId[], intermediates: Panel[] } or { chain: null }.
 */
export function autoDiscoverHubs({ request, panels, ports, connections = [] }) {
  const panelById = {}; panels.forEach((p) => (panelById[p.id] = p));
  const portById = {}; ports.forEach((p) => (portById[p.id] = p));

  // Rack-level adjacency from installed (unassigned), non-faulty, matching-type inter-rack links.
  const neighbors = {};
  const addLink = (a, b) => {
    if (!a || !b || a === b) return;
    (neighbors[a] = neighbors[a] || new Set()).add(b);
    (neighbors[b] = neighbors[b] || new Set()).add(a);
  };
  for (const c of (connections || [])) {
    if (c.request_id) continue;
    const fp = portById[c.from_port_id], tp = portById[c.to_port_id];
    if (!fp || !tp) continue;
    if (fp.status === "faulty" || tp.status === "faulty") continue;
    const fP = panelById[fp.panel_id], tP = panelById[tp.panel_id];
    if (!fP || !tP) continue;
    if (fP.type !== request.cable_type || tP.type !== request.cable_type) continue;
    addLink(fP.rack_id, tP.rack_id);
  }

  const A = request.a_end_rack_id;
  const B = request.b_end_rack_id;
  if (!A || !B || A === B) return { chain: null };

  // BFS shortest rack path A → B.
  let chain = null;
  const queue = [[A]];
  const seen = new Set([A]);
  while (queue.length) {
    const path = queue.shift();
    const cur = path[path.length - 1];
    if (cur === B) { chain = path; break; }
    for (const n of neighbors[cur] || []) {
      if (!seen.has(n)) { seen.add(n); queue.push([...path, n]); }
    }
  }
  if (!chain) return { chain: null };

  const hubRackIds = chain.slice(1, -1);
  if (!hubRackIds.length) return { chain, intermediates: [] };

  // Pick a representative bridge panel per hub rack — one with installed links to
  // both the previous and next rack in the chain, so the multi-hop design can keep
  // jumpers on a single panel where the mapping allows.
  const intermediates = hubRackIds.map((rid, idx) => {
    const prev = chain[idx];
    const next = chain[idx + 2];
    const rackPanels = panels.filter((p) => p.rack_id === rid && p.type === request.cable_type);
    const hasLinkTo = (panelId, toRack) =>
      (connections || []).some((c) => {
        if (c.request_id) return false;
        const fp = portById[c.from_port_id], tp = portById[c.to_port_id];
        if (!fp || !tp) return false;
        const fP = panelById[fp.panel_id], tP = panelById[tp.panel_id];
        if (!fP || !tP) return false;
        if (fP.type !== request.cable_type || tP.type !== request.cable_type) return false;
        return (fP.id === panelId && tP.rack_id === toRack) || (tP.id === panelId && fP.rack_id === toRack);
      });
    return (
      rackPanels.find((pn) => hasLinkTo(pn.id, prev) && hasLinkTo(pn.id, next)) ||
      rackPanels[0] ||
      null
    );
  }).filter(Boolean);

  return { chain, intermediates };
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

/** Parse a "host iface [brand model] (RU)" endpoint description into host + interface */
export function parseEndpoint(desc) {
  const toks = String(desc || "").trim().split(/\s+/);
  if (!toks.length || !toks[0]) return { host: "", iface: "" };
  const host = toks[0];
  const iface = toks[1] && !/^[[(]/.test(toks[1]) ? toks[1] : "";
  return { host, iface };
}

/**
 * Build the printable A-End / B-End patch-cord labels from the assigned path.
 * The label lists only the inter-rack backbone segments, each oriented along
 * the A→B path flow; intra-rack front-rear jumpers are omitted (they are
 * derived separately as InterConnect labels from the rack continuity between
 * consecutive backbone segments). The B-end label reverses both the segment
 * order and each segment's direction.
 */
export function buildPatchLabels({ conns, portById, panelById, aEndRackId, aEndDescription, bEndDescription, excelA = "", excelB = "" }) {
  const sorted = (conns || []).slice().sort((a, b) => a.sequence - b.sequence);
  if (!sorted.length) return { a: excelA || "", b: excelB || "" };
  const portRack = (pid) => {
    const p = portById[pid];
    if (!p) return null;
    const panel = panelById && panelById[p.panel_id];
    return panel ? panel.rack_id : null;
  };
  // Build the ordered port-id chain along the path flow (A -> B). Each
  // connection shares a port with the previous one; the new (unshared) port is
  // appended. The first connection is oriented so its A-end-side port leads.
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
  // Inter-rack segments only, oriented along the flow.
  const aSegs = [];
  for (let i = 0; i < sorted.length; i++) {
    const p0 = chain[i], p1 = chain[i + 1];
    if (!p0 || !p1) continue;
    if (portRack(p0) === portRack(p1)) continue; // intra-rack jumper — skip
    const l0 = portById[p0] && portById[p0].label;
    const l1 = portById[p1] && portById[p1].label;
    if (!l0 || !l1) return { a: excelA || "", b: excelB || "" };
    aSegs.push(`${l0}-${l1}`);
  }
  if (!aSegs.length) return { a: excelA || "", b: excelB || "" };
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

/** Paginate through every Port record (server caps each page at 5000). */
export async function fetchAllPorts(entity, size = 5000, max = 60000) {
  const out = [];
  let skip = 0;
  const seen = new Set();
  while (true) {
    const batch = await entity.list(null, size, skip);
    for (const item of batch) {
      if (!seen.has(item.id)) { seen.add(item.id); out.push(item); }
    }
    if (batch.length < size) break;
    skip += size;
    if (skip > max) break;
  }
  return out;
}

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
  const yy = String(new Date().getFullYear()).slice(-2);
  const prefix = `CR${yy}#`;
  const count = (existing || []).filter((r) => String(r.request_number || "").startsWith(prefix)).length;
  return `${prefix}${String(count + 1).padStart(4, "0")}`;
}

export function nextRequestNumbers(existing, n) {
  const yy = String(new Date().getFullYear()).slice(-2);
  const prefix = `CR${yy}#`;
  const count = (existing || []).filter((r) => String(r.request_number || "").startsWith(prefix)).length;
  return Array.from({ length: n }, (_, i) => `${prefix}${String(count + 1 + i).padStart(4, "0")}`);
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

export { STATUS_COLORS, PRIORITY_COLORS, STATUS_LABELS, StatusBadge, ENV_COLORS, EnvBadge, CABLE_TYPE_COLORS, CABLE_TYPE_LABELS, CableTypeBadge } from "@/components/StatusBadge";