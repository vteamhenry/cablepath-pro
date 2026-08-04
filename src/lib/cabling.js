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
export async function designCablingPath({ request, panels, ports }) {
  const matchingPanels = panels.filter(
    (p) => p.type === request.cable_type
  );

  const aPanels = matchingPanels.filter((p) => p.rack_id === request.a_end_rack_id);
  const bPanels = matchingPanels.filter((p) => p.rack_id === request.b_end_rack_id);

  if (!aPanels.length) return { error: `No ${request.cable_type} panels found at A-end rack` };
  if (!bPanels.length) return { error: `No ${request.cable_type} panels found at B-end rack` };

  const findAvailablePort = (panelList) => {
    for (const panel of panelList) {
      const panelPorts = ports
        .filter((p) => p.panel_id === panel.id && p.status === "available")
        .sort((a, b) => a.port_number - b.port_number);
      if (panelPorts.length) return { port: panelPorts[0], panel };
    }
    return null;
  };

  const sameRack = request.a_end_rack_id === request.b_end_rack_id;

  if (sameRack) {
    // Direct connection — two ports on the same panel
    const panel = aPanels[0];
    const panelPorts = ports
      .filter((p) => p.panel_id === panel.id && p.status === "available")
      .sort((a, b) => a.port_number - b.port_number)
      .slice(0, 2);
    if (panelPorts.length < 2) return { error: "Not enough available ports on A-end panel for direct connection" };
    const label = makeLabel(request.request_number, panel.panel_code, panelPorts[0].port_number, panel.panel_code, panelPorts[1].port_number);
    return {
      connections: [{
        from_port: panelPorts[0],
        to_port: panelPorts[1],
        connection_type: "direct",
        sequence: 1,
        label,
      }],
      portsToReserve: [
        { id: panelPorts[0].id, label, connected_port_id: panelPorts[1].id },
        { id: panelPorts[1].id, label, connected_port_id: panelPorts[0].id },
      ],
    };
  }

  const aResult = findAvailablePort(aPanels);
  const bResult = findAvailablePort(bPanels);

  if (!aResult) return { error: "No available ports at A-end panels" };
  if (!bResult) return { error: "No available ports at B-end panels" };

  const { port: aPort, panel: aPanel } = aResult;
  const { port: bPort, panel: bPanel } = bResult;

  const label = makeLabel(request.request_number, aPanel.panel_code, aPort.port_number, bPanel.panel_code, bPort.port_number);

  return {
    connections: [{
      from_port: aPort,
      to_port: bPort,
      connection_type: "panel_to_panel",
      sequence: 1,
      label,
    }],
    portsToReserve: [
      { id: aPort.id, label, connected_port_id: bPort.id },
      { id: bPort.id, label, connected_port_id: aPort.id },
    ],
    aPanel,
    bPanel,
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

export { STATUS_COLORS, PRIORITY_COLORS, StatusBadge } from "@/components/StatusBadge";