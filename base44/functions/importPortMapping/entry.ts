import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';
import * as XLSX from 'npm:xlsx@0.18.5';
import { mapCableType, rowOf, listAll, listAllStable, assertSafeFileUrl } from "../../shared/importUtils.ts";

const nameKey = (s) => String(s || "").trim().toLowerCase();

// Read a source/destination rack full name from a row, trying common header spellings.
function readName(row, primary, ...alt) {
  if (row[primary] != null && String(row[primary]).trim()) return row[primary];
  for (const k of alt) {
    if (row[k] != null && String(row[k]).trim()) return row[k];
  }
  return "";
}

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

    // ---- Parse every row into structured hop records (rack resolved by full name) ----
    const parsed = [];
    let skipped = 0;
    for (const row of rows) {
      const conn = parseConnection(row.Connection);
      if (!conn) { skipped++; continue; }
      const src = parsePort(row.Source_Port, conn.srcRack);
      const dst = parsePort(row.Destination_Port, conn.dstRack);
      if (!src || !dst) { skipped++; continue; }
      const cableType = mapCableType(row.Cable_Type || conn.cable);
      const adj = String(row["Manual Adjustment (Y/N)"] || "").trim().toUpperCase();
      const used = adj ? adj === "Y" : String(row.Status || "").toLowerCase() === "used";
      const srcFace = normalizeFace(row.Source_Face);
      const dstFace = normalizeFace(row.Dest_Face);
      const srcFullName = String(readName(row, "Source_Rack_Full_Name", "Source_Full_Name", "Src_Rack_Full_Name", "Source_RackName")).trim();
      const dstFullName = String(readName(row, "Destination_Rack_Full_Name", "Destination_Full_Name", "Dest_Rack_Full_Name", "Destination_RackName")).trim();
      const srcEnv = String(row.Source_Environment || row.Source_Env || row.Src_Environment || "").trim().toUpperCase();
      const dstEnv = String(row.Destination_Environment || row.Dest_Environment || row.Destination_Env || "").trim().toUpperCase();
      parsed.push({
        srcRack: conn.srcRack, srcU: src.uPosition, srcPort: src.portNumber, srcCode: row.Source_Port, srcFace, srcFullName, srcEnv,
        dstRack: conn.dstRack, dstU: dst.uPosition, dstPort: dst.portNumber, dstCode: row.Destination_Port, dstFace, dstFullName, dstEnv,
        cableType, used,
        label: row.Connection_Name || row.Connection || `${conn.srcRack}-${conn.dstRack}#${src.portNumber}`,
        altLabel: row.Alternative_Connection_Name || "",
      });
    }

    // ---- Collect unique racks / panels / ports (keyed by rack full name, the
    //      true unique identity, so duplicate shortforms don't collide) ----
    const rackSet = {}; // fullNameKey -> { fullName, code, row }
    const panelSet = {}; // "fullNameKey|u|type" -> { fullName, rackCode, uPosition, type, maxPort, faces }
    const portSet = {};  // "fullNameKey|u|type|portNumber" -> { panelKey, portNumber, label, status }

    const rackKey = (fullName, code, env) => nameKey(fullName) || (env ? `${code}|${env}` : code);
    for (const p of parsed) {
      const sk = rackKey(p.srcFullName, p.srcRack, p.srcEnv);
      const dk = rackKey(p.dstFullName, p.dstRack, p.dstEnv);
      rackSet[sk] = { fullName: p.srcFullName, code: p.srcRack, env: p.srcEnv, row: rowOf(p.srcRack) };
      rackSet[dk] = { fullName: p.dstFullName, code: p.dstRack, env: p.dstEnv, row: rowOf(p.dstRack) };

      const srcPk = `${sk}|${p.srcU}|${p.cableType}`;
      const dstPk = `${dk}|${p.dstU}|${p.cableType}`;
      if (!panelSet[srcPk]) panelSet[srcPk] = { fullName: p.srcFullName, rackCode: p.srcRack, env: p.srcEnv, uPosition: p.srcU, type: p.cableType, maxPort: 0, faces: {} };
      if (!panelSet[dstPk]) panelSet[dstPk] = { fullName: p.dstFullName, rackCode: p.dstRack, env: p.dstEnv, uPosition: p.dstU, type: p.cableType, maxPort: 0, faces: {} };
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

    // ---- Load existing infrastructure ----
    const existingRacks = await listAll(admin.entities.Rack);
    // Resolve by full name (unique identity); fall back to rack_code for legacy files.
    const rackByFullName = {}; // nameKey(full_name) -> rack
    const rackByCodeEnv = {}; // "rack_code|ENV" -> rack (disambiguates duplicate shortforms)
    const rackByCode = {};   // rack_code -> rack (last-resort fallback, first match)
    existingRacks.forEach((r) => {
      const k = nameKey(r.full_name);
      if (k) rackByFullName[k] = r;
      const ek = `${r.rack_code}|${String(r.environment || "").toUpperCase()}`;
      if (!rackByCodeEnv[ek]) rackByCodeEnv[ek] = r;
      if (!rackByCode[r.rack_code]) rackByCode[r.rack_code] = r;
    });
    const resolveRack = (fullName, code, env) => {
      const k = nameKey(fullName);
      if (k && rackByFullName[k]) return rackByFullName[k];
      if (env && rackByCodeEnv[`${code}|${env}`]) return rackByCodeEnv[`${code}|${env}`];
      return rackByCode[code] || null;
    };
    const rackId = (fullName, code, env) => resolveRack(fullName, code, env)?.id;

    // Racks are master data managed via the Rack Map import; the port mapping
    // only wires panels/ports/connections between existing racks. Hops whose
    // rack cannot be resolved by full name (or code fallback) are skipped
    // rather than auto-created, so a missing/blank full name never fails import.
    let newRacks = 0;
    let racksUnresolved = 0;
    for (const key of Object.keys(rackSet)) {
      const info = rackSet[key];
      if (!resolveRack(info.fullName, info.code)) racksUnresolved++;
    }

    // Panels: resolve by rack_id + u_position (rack_id is unique per rack, so
    // duplicate shortforms across racks don't collide).
    const existingPanels = await listAll(admin.entities.Panel);
    const panelByRackU = {}; // "rackId|uPosition|type" -> panel (type disambiguates front/rear panels at the same U)
    existingPanels.forEach((p) => { panelByRackU[`${p.rack_id}|${p.u_position}|${p.type}`] = p; });

    const panelsToCreate = [];
    const panelSideMap = new Map(); // id -> { id, side } (dedup by panel id)
    const faceConflicts = [];
    const panelIdByKey = {}; // fullNameKey|u|type -> panel id
    for (const key of Object.keys(panelSet)) {
      const pnl = panelSet[key];
      const rid = rackId(pnl.fullName, pnl.rackCode, pnl.env);
      const panelCode = `${pnl.rackCode}-${pnl.uPosition}`;
      const side = dominantFace(pnl.faces);
      if (Object.keys(pnl.faces).length > 1) {
        faceConflicts.push({ panel_code: panelCode, faces: pnl.faces });
      }
      const existing = rid ? panelByRackU[`${rid}|${pnl.uPosition}|${pnl.type}`] : null;
      if (!existing) {
        if (!rid) continue; // rack unresolved — skip panel
        panelsToCreate.push({
          panel_code: panelCode,
          rack_id: rid,
          name: `${pnl.rackCode} ${pnl.uPosition}`,
          type: pnl.type,
          side,
          port_count: Math.max(pnl.maxPort, 24),
          u_position: pnl.uPosition,
        });
      } else {
        if (existing.side !== side) {
          panelSideMap.set(existing.id, { id: existing.id, side });
        }
        panelIdByKey[key] = existing.id;
      }
    }
    let newPanels = 0;
    if (panelsToCreate.length) {
      const created = await admin.entities.Panel.bulkCreate(panelsToCreate);
      created.forEach((p) => { panelByRackU[`${p.rack_id}|${p.u_position}|${p.type}`] = p; });
      newPanels = created.length;
    }
    // Resolve panel ids for every panelSet key (existing + newly created) via
    // rack_id|u_position, which is unique per rack.
    for (const key of Object.keys(panelSet)) {
      if (panelIdByKey[key]) continue;
      const pnl = panelSet[key];
      const rid = rackId(pnl.fullName, pnl.rackCode, pnl.env);
      if (!rid) continue;
      const p = panelByRackU[`${rid}|${pnl.uPosition}|${pnl.type}`];
      if (p) panelIdByKey[key] = p.id;
    }
    // Apply side corrections to already-imported panels.
    let panelsSideUpdated = 0;
    const panelSideUpdates = Array.from(panelSideMap.values());
    if (panelSideUpdates.length) {
      for (let i = 0; i < panelSideUpdates.length; i += 500) {
        const chunk = panelSideUpdates.slice(i, i + 500);
        await admin.entities.Panel.bulkUpdate(chunk);
        panelsSideUpdated += chunk.length;
      }
    }

    // Ports keyed by "panel_id|port_number" (rack-safe via panel_id).
    const existingPorts = await listAllStable(admin.entities.Port);
    const portIdByPanelPort = {};
    existingPorts.forEach((p) => { portIdByPanelPort[`${p.panel_id}|${p.port_number}`] = p.id; });

    const portsToCreate = [];
    const seenDupKey = new Set();
    const portIdByKey = {}; // fullNameKey|u|type|portNumber -> id (filled below)
    for (const key of Object.keys(portSet)) {
      const pt = portSet[key];
      const panelId = panelIdByKey[pt.panelKey];
      if (!panelId) continue;
      const dupKey = `${panelId}|${pt.portNumber}`;
      if (portIdByPanelPort[dupKey] || seenDupKey.has(dupKey)) { portIdByKey[key] = portIdByPanelPort[dupKey]; continue; }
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
        created.forEach((p) => { portIdByPanelPort[`${p.panel_id}|${p.port_number}`] = p.id; });
        newPorts += created.length;
      }
    }
    // Index every port (existing + new) by fullNameKey|u|type|portNumber for connection wiring.
    for (const key of Object.keys(portSet)) {
      const pt = portSet[key];
      const panelId = panelIdByKey[pt.panelKey];
      if (panelId) portIdByKey[key] = portIdByPanelPort[`${panelId}|${pt.portNumber}`];
    }

    // ---- Connections (dedup by from|to) ----
    const existingConns = await listAllStable(admin.entities.Connection);
    const connSeen = new Set();
    existingConns.forEach((c) => { connSeen.add(`${c.from_port_id}|${c.to_port_id}`); });

    const connsToCreate = [];
    const portUpdateMap = new Map(); // id -> { id, status, connected_port_id } (dedup by port id)
    for (const p of parsed) {
      const sk = rackKey(p.srcFullName, p.srcRack, p.srcEnv);
      const dk = rackKey(p.dstFullName, p.dstRack, p.dstEnv);
      const fromId = portIdByKey[`${sk}|${p.srcU}|${p.cableType}|${p.srcPort}`];
      const toId = portIdByKey[`${dk}|${p.dstU}|${p.cableType}|${p.dstPort}`];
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
        portUpdateMap.set(fromId, { id: fromId, status: "used", connected_port_id: toId });
        portUpdateMap.set(toId, { id: toId, status: "used", connected_port_id: fromId });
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

    let updatedPorts = 0;
    const portUpdates = Array.from(portUpdateMap.values());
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
      racksUnresolved,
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