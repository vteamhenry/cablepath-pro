import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';
import * as XLSX from 'npm:xlsx@0.18.5';
import { mapCableType, rowOf, listAll, listAllStable, assertSafeFileUrl } from "../../shared/importUtils.ts";

// Parses a port code like "MM4AB05U53P01" given its rack code "AB05".
// Returns { uPosition: "U53", portNumber: 1 }.
function parsePort(code, rackCode) {
  const s = String(code || "").toUpperCase();
  const rc = String(rackCode || "").toUpperCase();
  const idx = s.indexOf(rc);
  if (idx < 0) return null;
  const rest = s.slice(idx + rc.length);
  const m = rest.match(/^U(\d+)P(\d+)/);
  if (!m) return null;
  return { uPosition: "U" + m[1], portNumber: parseInt(m[2], 10) };
}

// "MM-AB05-AB13" -> { cable: "MM", srcRack: "AB05", dstRack: "AB13" }
function parseConnection(conn) {
  const parts = String(conn || "").split("-").map((x) => x.trim()).filter(Boolean);
  if (parts.length < 3) return null;
  return { cable: parts[0], srcRack: parts[1], dstRack: parts[parts.length - 1] };
}

// "Rear"/"Front" (any case) -> "rear"/"front"; blank -> "front".
function normalizeFace(f) {
  const s = String(f || "").toLowerCase().trim();
  return s.startsWith("r") ? "rear" : "front";
}

// Pick the most frequent face for a panel from a { face: count } map.
function dominantFace(faces) {
  const entries = Object.entries(faces);
  if (!entries.length) return "front";
  entries.sort((a, b) => b[1] - a[1]);
  return entries[0][0];
}

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
    if (user.role !== "admin") return Response.json({ error: "Admin only" }, { status: 403 });

    const body = await req.json();
    const fileUrl = body.file_url;
    if (!fileUrl) return Response.json({ error: "file_url required" }, { status: 400 });
    try { assertSafeFileUrl(fileUrl); } catch (e) { return Response.json({ error: e.message }, { status: 400 }); }

    // Fetch + parse the spreadsheet directly (no LLM, no row cap).
    const resp = await fetch(fileUrl);
    if (!resp.ok) return Response.json({ error: "Could not fetch file" }, { status: 502 });
    const buf = await resp.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array" });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: "" });

    const admin = base44.asServiceRole;

    // ---- Parse every row into structured hop records ----
    const parsed = [];
    let skipped = 0;
    for (const row of rows) {
      const conn = parseConnection(row.Connection);
      if (!conn) { skipped++; continue; }
      const src = parsePort(row.Source_Port, conn.srcRack);
      const dst = parsePort(row.Destination_Port, conn.dstRack);
      if (!src || !dst) { skipped++; continue; }
      const cableType = mapCableType(row.Cable_Type || conn.cable);
      // "Manual Adjustment (Y/N)" = "Y" means the port is in use by a manual
      // adjustment (occupied without a connection request). Fall back to the
      // legacy "Status" column for older files.
      const adj = String(row["Manual Adjustment (Y/N)"] || "").trim().toUpperCase();
      const used = adj ? adj === "Y" : String(row.Status || "").toLowerCase() === "used";
      const srcFace = normalizeFace(row.Source_Face);
      const dstFace = normalizeFace(row.Dest_Face);
      parsed.push({
        srcRack: conn.srcRack, srcU: src.uPosition, srcPort: src.portNumber, srcCode: row.Source_Port, srcFace,
        dstRack: conn.dstRack, dstU: dst.uPosition, dstPort: dst.portNumber, dstCode: row.Destination_Port, dstFace,
        cableType, used,
        label: row.Connection_Name || row.Connection || `${conn.srcRack}-${conn.dstRack}#${src.portNumber}`,
        altLabel: row.Alternative_Connection_Name || "",
      });
    }

    // ---- Collect unique racks / panels / ports ----
    const rackSet = {};
    const panelSet = {}; // key: `${rack}|${u}|${type}`
    const portSet = {};  // key: `${panelKey}|${portNumber}`

    for (const p of parsed) {
      rackSet[p.srcRack] = rowOf(p.srcRack);
      rackSet[p.dstRack] = rowOf(p.dstRack);

      const srcPk = `${p.srcRack}|${p.srcU}|${p.cableType}`;
      const dstPk = `${p.dstRack}|${p.dstU}|${p.cableType}`;
      if (!panelSet[srcPk]) panelSet[srcPk] = { rackCode: p.srcRack, uPosition: p.srcU, type: p.cableType, maxPort: 0, faces: {} };
      if (!panelSet[dstPk]) panelSet[dstPk] = { rackCode: p.dstRack, uPosition: p.dstU, type: p.cableType, maxPort: 0, faces: {} };
      panelSet[srcPk].faces[p.srcFace] = (panelSet[srcPk].faces[p.srcFace] || 0) + 1;
      panelSet[dstPk].faces[p.dstFace] = (panelSet[dstPk].faces[p.dstFace] || 0) + 1;
      panelSet[srcPk].maxPort = Math.max(panelSet[srcPk].maxPort, p.srcPort);
      panelSet[dstPk].maxPort = Math.max(panelSet[dstPk].maxPort, p.dstPort);

      const spk = `${srcPk}|${p.srcPort}`;
      const dpk = `${dstPk}|${p.dstPort}`;
      if (!portSet[spk]) portSet[spk] = { panelKey: srcPk, portNumber: p.srcPort, label: p.srcCode, status: "available" };
      if (!portSet[dpk]) portSet[dpk] = { panelKey: dstPk, portNumber: p.dstPort, label: p.dstCode, status: "available" };
      if (p.used) { portSet[spk].status = "used"; portSet[dpk].status = "used"; }
    }

    // ---- Load existing infrastructure to avoid duplicates ----
    const existingRacks = await listAll(admin.entities.Rack);
    const rackIdByCode = {};
    existingRacks.forEach((r) => { rackIdByCode[r.rack_code] = r.id; });

    // Create missing racks.
    const racksToCreate = [];
    for (const code of Object.keys(rackSet)) {
      if (!rackIdByCode[code]) {
        racksToCreate.push({
          rack_code: code,
          row: rackSet[code].row || code,
          position: rackSet[code].position,
          description: "Imported from mapping file",
          location: "Imported",
        });
      }
    }
    let newRacks = 0;
    if (racksToCreate.length) {
      const created = await admin.entities.Rack.bulkCreate(racksToCreate);
      created.forEach((r) => { rackIdByCode[r.rack_code] = r.id; });
      newRacks = created.length;
    }

    // Panels keyed by panel_code = `${rackCode}-${uPosition}`.
    const existingPanels = await listAll(admin.entities.Panel);
    const panelIdByCode = {};
    const existingPanelByCode = {};
    existingPanels.forEach((p) => { panelIdByCode[p.panel_code] = p.id; existingPanelByCode[p.panel_code] = p; });

    const panelsToCreate = [];
    const panelSideUpdates = []; // { id, side }
    const faceConflicts = [];    // panels seen on both front and rear
    const panelCodeByKey = {};
    for (const key of Object.keys(panelSet)) {
      const pnl = panelSet[key];
      const panelCode = `${pnl.rackCode}-${pnl.uPosition}`;
      panelCodeByKey[key] = panelCode;
      const side = dominantFace(pnl.faces);
      if (Object.keys(pnl.faces).length > 1) {
        faceConflicts.push({ panel_code: panelCode, faces: pnl.faces });
      }
      if (!panelIdByCode[panelCode]) {
        panelsToCreate.push({
          panel_code: panelCode,
          rack_id: rackIdByCode[pnl.rackCode],
          name: `${pnl.rackCode} ${pnl.uPosition}`,
          type: pnl.type,
          side,
          port_count: Math.max(pnl.maxPort, 24),
          u_position: pnl.uPosition,
        });
      } else {
        const ex = existingPanelByCode[panelCode];
        if (ex && ex.side !== side) {
          panelSideUpdates.push({ id: ex.id, side });
        }
      }
    }
    let newPanels = 0;
    if (panelsToCreate.length) {
      const created = await admin.entities.Panel.bulkCreate(panelsToCreate);
      created.forEach((p) => { panelIdByCode[p.panel_code] = p.id; });
      newPanels = created.length;
    }
    // Apply side corrections to already-imported panels.
    let panelsSideUpdated = 0;
    if (panelSideUpdates.length) {
      for (let i = 0; i < panelSideUpdates.length; i += 500) {
        const chunk = panelSideUpdates.slice(i, i + 500);
        await admin.entities.Panel.bulkUpdate(chunk);
        panelsSideUpdated += chunk.length;
      }
    }

    // Resolve panel key -> id.
    const panelIdByKey = {};
    for (const key of Object.keys(panelSet)) {
      panelIdByKey[key] = panelIdByCode[panelCodeByKey[key]];
    }

    // Ports keyed by `${panel_id}|${port_number}`. Use stable pagination so the
    // dedup check sees every existing port (the -created_date sort is unstable
    // under timestamp ties and skips records across pages → duplicate ports).
    const existingPorts = await listAllStable(admin.entities.Port);
    const portIdByKey = {};
    existingPorts.forEach((p) => { portIdByKey[`${p.panel_id}|${p.port_number}`] = p.id; });

    const portsToCreate = [];
    const seenDupKey = new Set(); // guards the same panel+port being added twice in one batch
    for (const key of Object.keys(portSet)) {
      const pt = portSet[key];
      const panelId = panelIdByKey[pt.panelKey];
      if (!panelId) continue;
      const dupKey = `${panelId}|${pt.portNumber}`;
      if (portIdByKey[dupKey] || seenDupKey.has(dupKey)) continue;
      seenDupKey.add(dupKey);
      portsToCreate.push({
        panel_id: panelId,
        port_number: pt.portNumber,
        status: pt.status,
        label: pt.label,
      });
    }
    let newPorts = 0;
    if (portsToCreate.length) {
      for (let i = 0; i < portsToCreate.length; i += 500) {
        const chunk = portsToCreate.slice(i, i + 500);
        const created = await admin.entities.Port.bulkCreate(chunk);
        created.forEach((p) => { portIdByKey[`${p.panel_id}|${p.port_number}`] = p.id; });
        newPorts += created.length;
      }
    }
    // Also index ports we skipped (existing) by panelKey|portNumber for connection wiring.
    for (const key of Object.keys(portSet)) {
      const pt = portSet[key];
      const panelId = panelIdByKey[pt.panelKey];
      if (panelId) portIdByKey[key] = portIdByKey[`${panelId}|${pt.portNumber}`];
    }

    // ---- Connections (dedup by from|to) ----
    const existingConns = await listAllStable(admin.entities.Connection);
    const connSeen = new Set();
    existingConns.forEach((c) => { connSeen.add(`${c.from_port_id}|${c.to_port_id}`); });

    const connsToCreate = [];
    const portUpdates = []; // { id, status, connected_port_id }
    for (const p of parsed) {
      const fromId = portIdByKey[`${p.srcRack}|${p.srcU}|${p.cableType}|${p.srcPort}`];
      const toId = portIdByKey[`${p.dstRack}|${p.dstU}|${p.cableType}|${p.dstPort}`];
      if (!fromId || !toId) continue;
      const sig = `${fromId}|${toId}`;
      if (connSeen.has(sig)) continue;
      connSeen.add(sig);
      connsToCreate.push({
        from_port_id: fromId,
        to_port_id: toId,
        sequence: 1,
        connection_type: "panel_to_panel",
        status: p.used ? "installed" : "planned",
        label: p.label,
        alt_label: p.altLabel || "",
        origin: "imported",
      });
      if (p.used) {
        portUpdates.push({ id: fromId, status: "used", connected_port_id: toId });
        portUpdates.push({ id: toId, status: "used", connected_port_id: fromId });
      }
    }

    let newConns = 0;
    if (connsToCreate.length) {
      for (let i = 0; i < connsToCreate.length; i += 500) {
        const chunk = connsToCreate.slice(i, i + 500);
        const created = await admin.entities.Connection.bulkCreate(chunk);
        newConns += created.length;
      }
    }

    // Apply port status / cross-link updates in batches.
    let updatedPorts = 0;
    if (portUpdates.length) {
      for (let i = 0; i < portUpdates.length; i += 500) {
        const chunk = portUpdates.slice(i, i + 500);
        await admin.entities.Port.bulkUpdate(chunk);
        updatedPorts += chunk.length;
      }
    }

    return Response.json({
      rowsParsed: parsed.length,
      rowsSkipped: skipped,
      racksCreated: newRacks,
      panelsCreated: newPanels,
      panelsSideUpdated,
      faceConflicts,
      portsCreated: newPorts,
      connectionsCreated: newConns,
      portsUpdated: updatedPorts,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}