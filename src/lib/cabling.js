// Shared cabling utilities — path design, label generation, port helpers

/**
 * Auto-design a cabling path between End-A and End-B racks.
 * Strategy: find panels of matching cable_type in rack A and rack B,
 * pick the first available port on each, and create a panel-to-panel connection.
 * If both ends are in the same rack, use a direct connection between two ports
 * on the same panel.
 *
 * Returns { connections: [{from_port, to_port, connection_type, label}], portsToReserve: [{id, label}] }
 * or { error } when no available ports found.
 */
export async function designCablingPath({ request, panels, ports, intermediatePanels = [] }) {
  const matchingPanels = panels.filter((p) => p.type === request.cable_type);

  const aPanels = matchingPanels.filter((p) => p.rack_id === request.a_end_rack_id);
  const bPanels = matchingPanels.filter((p) => p.rack_id === request.b_end_rack_id);

  if (!aPanels.length) return { error: `No ${request.cable_type} panels found at A-end rack` };
  if (!bPanels.length) return { error: `No ${request.cable_type} panels found at B-end rack` };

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

  // Validate intermediate panels — each needs at least 2 available ports (in + out)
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

  // No intermediates → single hop A→B
  if (intermediatePanels.length === 0) {
    const aResult = findAvailablePorts(aPanels, 1);
    const bResult = findAvailablePorts(bPanels, 1);
    if (!aResult) return { error: "No available ports at A-end panels" };
    if (!bResult) return { error: "No available ports at B-end panels" };
    const aPort = aResult.ports[0], bPort = bResult.ports[0];
    const label = makeLabel(request.request_number, aResult.panel.panel_code, aPort.port_number, bResult.panel.panel_code, bPort.port_number);
    return {
      connections: [{ from_port: aPort, to_port: bPort, connection_type: "panel_to_panel", sequence: 1, label }],
      portsToReserve: [
        { id: aPort.id, label, connected_port_id: bPort.id },
        { id: bPort.id, label, connected_port_id: aPort.id },
      ],
      aPanel: aResult.panel, bPanel: bResult.panel,
    };
  }

  // Multi-hop: A → I1.in → I1.out → I2.in → I2.out → ... → B
  const aResult = findAvailablePorts(aPanels, 1);
  const bResult = findAvailablePorts(bPanels, 1);
  if (!aResult) return { error: "No available ports at A-end panels" };
  if (!bResult) return { error: "No available ports at B-end panels" };

  // Build the chain of {port, panel} hops
  const chain = [{ port: aResult.ports[0], panel: aResult.panel }];
  for (const id of intermediateData) {
    chain.push({ port: id.inPort, panel: id.panel });
    chain.push({ port: id.outPort, panel: id.panel });
  }
  chain.push({ port: bResult.ports[0], panel: bResult.panel });

  const connections = [];
  const portsToReserve = [];
  const seen = new Set();
  for (let i = 0; i < chain.length - 1; i++) {
    const from = chain[i], to = chain[i + 1];
    const isJumper = from.panel.id === to.panel.id;
    const label = makeLabel(request.request_number, from.panel.panel_code, from.port.port_number, to.panel.panel_code, to.port.port_number);
    connections.push({
      from_port: from.port,
      to_port: to.port,
      connection_type: isJumper ? "direct" : "panel_to_panel",
      sequence: i + 1,
      label,
    });
    if (!seen.has(from.port.id)) { seen.add(from.port.id); portsToReserve.push({ id: from.port.id, label, connected_port_id: to.port.id }); }
    if (!seen.has(to.port.id)) { seen.add(to.port.id); portsToReserve.push({ id: to.port.id, label, connected_port_id: from.port.id }); }
  }

  return {
    connections,
    portsToReserve,
    aPanel: aResult.panel,
    bPanel: bResult.panel,
    intermediates: intermediateData.map((d) => d.panel),
  };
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

export { STATUS_COLORS, PRIORITY_COLORS, StatusBadge, ENV_COLORS, EnvBadge } from "@/components/StatusBadge";