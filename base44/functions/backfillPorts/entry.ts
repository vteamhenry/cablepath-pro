import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';
import { listAll, listAllStable } from "../../shared/importUtils.ts";

// One-time backfill: for every panel, create Port records for port numbers
// 1..port_count that don't already exist. Existing ports (used/reserved/faulty)
// are left untouched. Idempotent — safe to re-run.
export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
    if (user.role !== "admin") return Response.json({ error: "Admin only" }, { status: 403 });

    const admin = base44.asServiceRole;

    const panels = await listAll(admin.entities.Panel);
    const existingPorts = await listAllStable(admin.entities.Port);

    // Index existing port numbers per panel
    const portsByPanel = {};
    existingPorts.forEach((p) => {
      (portsByPanel[p.panel_id] = portsByPanel[p.panel_id] || new Set()).add(p.port_number);
    });

    const toCreate = [];
    let panelsFull = 0;
    for (const panel of panels) {
      const count = panel.port_count || 0;
      const have = portsByPanel[panel.id] || new Set();
      let missing = 0;
      for (let n = 1; n <= count; n++) {
        if (!have.has(n)) {
          toCreate.push({
            panel_id: panel.id,
            port_number: n,
            status: "available",
          });
          missing++;
        }
      }
      if (missing === 0) panelsFull++;
    }

    let created = 0;
    for (let i = 0; i < toCreate.length; i += 500) {
      const chunk = toCreate.slice(i, i + 500);
      const res = await admin.entities.Port.bulkCreate(chunk);
      created += res.length;
    }

    return Response.json({
      panels: panels.length,
      panelsAlreadyComplete: panelsFull,
      portsExisting: existingPorts.length,
      portsCreated: created,
      totalPorts: existingPorts.length + created,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}