import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';
import * as XLSX from 'npm:xlsx@0.18.5';
import { mapCableType, rowOf, listAll } from "../../shared/importUtils.ts";

// Normalize a spreadsheet header (which may contain newlines / parens) to a
// lowercase space-delimited token string for fuzzy matching.
function norm(key) {
  return String(key || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// LOC values look like "NTT-UAT" / "NTT-PRD" / "NTT-DR".
function mapEnv(loc) {
  const s = String(loc || "").toUpperCase();
  if (s.includes("PRD")) return "PRD";
  if (s.includes("DR")) return "DR";
  if (s.includes("UAT")) return "UAT";
  return "UAT";
}

// Turn one messy Excel row into a friendly field object.
function extractFields(row) {
  const f = {};
  for (const [k, v] of Object.entries(row)) {
    const nk = norm(k);
    if (nk === "uniq id") f.uniqId = v;
    else if (nk === "request date") f.requestDate = v;
    else if (nk === "loc a") f.locA = v;
    else if (nk === "loc b") f.locB = v;
    else if (nk.startsWith("platform")) f.platform = v;
    else if (nk === "rack a") f.rackA = v;
    else if (nk.startsWith("rack a starting")) f.ruA = v;
    else if (nk.startsWith("equipment a") && nk.includes("brand")) f.brandA = v;
    else if (nk.startsWith("equipment a") && nk.includes("model")) f.modelA = v;
    else if (nk === "hostname a") f.hostA = v;
    else if (nk.startsWith("source interface a")) f.ifA = v;
    else if (nk.startsWith("cable type a")) f.cableA = v;
    else if (nk.startsWith("connector type a")) f.connA = v;
    else if (nk === "port speed") f.speed = v;
    else if (nk.startsWith("rack b") && !nk.includes("starting")) f.rackB = v;
    else if (nk.startsWith("rack b starting")) f.ruB = v;
    else if (nk === "hostname b") f.hostB = v;
    else if (nk.startsWith("source interface b")) f.ifB = v;
    else if (nk.startsWith("panel connection name")) {
      const m = nk.match(/(\d+)/);
      if (m) {
        f.panelConns = f.panelConns || [];
        f.panelConns[parseInt(m[1], 10) - 1] = v;
      }
    }
    else if (nk === "a end label") f.aEndLabel = v;
    else if (nk === "b end label") f.bEndLabel = v;
  }
  return f;
}

function fmtDate(d) {
  if (!d) return "";
  if (typeof d === "number") {
    // Excel serial date (days since 1899-12-30)
    const ms = Math.round((d - 25569) * 86400 * 1000);
    return new Date(ms).toISOString().slice(0, 10);
  }
  return String(d);
}

function buildDescription(host, iface, ru, brand, model) {
  const parts = [];
  if (host) parts.push(String(host).trim());
  if (iface) parts.push(String(iface).trim());
  const equip = [brand, model].filter(Boolean).map((x) => String(x).trim()).join(" ");
  if (equip) parts.push(`[${equip}]`);
  if (ru) parts.push(`(${String(ru).trim()})`);
  return parts.join(" ");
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

    const resp = await fetch(fileUrl);
    if (!resp.ok) return Response.json({ error: "Could not fetch file" }, { status: 502 });
    const buf = await resp.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array", cellDates: false });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: "" });

    const admin = base44.asServiceRole;

    // ---- Resolve racks by code (create missing ones minimally) ----
    const existingRacks = await listAll(admin.entities.Rack);
    const rackIdByCode = {};
    existingRacks.forEach((r) => { rackIdByCode[r.rack_code] = r.id; });

    // First pass: collect env per rack code (from row LOC) + missing racks.
    const rackEnv = {};
    const missingRackCodes = new Set();
    for (const row of rows) {
      const f = extractFields(row);
      const env = mapEnv(f.locA || f.locB);
      for (const code of [f.rackA, f.rackB]) {
        if (!code) continue;
        const c = String(code).trim();
        rackEnv[c] = env;
        if (!rackIdByCode[c]) missingRackCodes.add(c);
      }
    }

    let racksCreated = 0;
    if (missingRackCodes.size) {
      const toCreate = [];
      for (const code of missingRackCodes) {
        const { row, position } = rowOf(code);
        toCreate.push({
          rack_code: code,
          environment: rackEnv[code] || "UAT",
          row: row || code,
          position,
          description: "Auto-created by connection-request import",
          location: "Imported",
        });
      }
      const created = await admin.entities.Rack.bulkCreate(toCreate);
      created.forEach((r) => { rackIdByCode[r.rack_code] = r.id; });
      racksCreated = created.length;
    }

    // ---- Dedup by request_number ----
    const existingReqs = await listAll(admin.entities.CablingRequest);
    const existingNumbers = new Set();
    existingReqs.forEach((r) => { if (r.request_number) existingNumbers.add(r.request_number); });

    const toCreate = [];
    const pathByIndex = []; // designed hop labels per toCreate entry
    let skippedNoRack = 0;
    let duplicates = 0;
    let rowsSkipped = 0;

    for (const row of rows) {
      const f = extractFields(row);
      if (!f.rackA || !f.rackB) { rowsSkipped++; continue; }
      const aCode = String(f.rackA).trim();
      const bCode = String(f.rackB).trim();
      const aId = rackIdByCode[aCode];
      const bId = rackIdByCode[bCode];
      if (!aId || !bId) { skippedNoRack++; continue; }

      const requestNumber = f.uniqId ? String(f.uniqId).trim() : `IMP-${Date.now()}-${toCreate.length}`;
      if (existingNumbers.has(requestNumber)) { duplicates++; continue; }
      existingNumbers.add(requestNumber);

      const env = mapEnv(f.locA || f.locB);
      const cableType = mapCableType(f.cableA);
      const aDesc = buildDescription(f.hostA, f.ifA, f.ruA, f.brandA, f.modelA);
      const bDesc = buildDescription(f.hostB, f.ifB, f.ruB);
      const hops = (f.panelConns || [])
        .map((h) => String(h || "").trim())
        .filter(Boolean);
      const hasPath = hops.length > 0;

      const noteParts = [];
      if (f.uniqId) noteParts.push(`ID:${f.uniqId}`);
      if (f.requestDate) noteParts.push(`Date:${fmtDate(f.requestDate)}`);
      if (f.platform) noteParts.push(`Platform:${String(f.platform).trim()}`);
      if (f.connA) noteParts.push(`Connector:${String(f.connA).trim()}`);
      if (f.speed) noteParts.push(`Speed:${String(f.speed).trim()}`);
      if (hasPath) noteParts.push(`Path:${hops.join(" > ")}`);
      if (f.aEndLabel) noteParts.push(`A-Label:${String(f.aEndLabel).replace(/\s+/g, " ").trim().slice(0, 160)}`);

      toCreate.push({
        request_number: requestNumber,
        environment: env,
        a_end_rack_id: aId,
        a_end_description: aDesc,
        b_end_rack_id: bId,
        b_end_description: bDesc,
        cable_type: cableType,
        priority: "medium",
        status: hasPath ? "designed" : "new",
        notes: noteParts.join(" · "),
      });
      pathByIndex.push(hops);
    }

    let requestsCreated = 0;
    const createdReqs = [];
    if (toCreate.length) {
      for (let i = 0; i < toCreate.length; i += 500) {
        const chunk = toCreate.slice(i, i + 500);
        const created = await admin.entities.CablingRequest.bulkCreate(chunk);
        createdReqs.push(...created);
        requestsCreated += created.length;
      }
    }

    // ---- Assign designed paths to installed backbone connections ----
    let designedPaths = 0;
    let connectionsAssigned = 0;
    let hopsUnmatched = 0;
    let hopsTaken = 0;
    let portsMarkedUsed = 0;

    const designed = [];
    for (let i = 0; i < createdReqs.length; i++) {
      if (pathByIndex[i] && pathByIndex[i].length) {
        designed.push({ req: createdReqs[i], hops: pathByIndex[i] });
      }
    }
    designedPaths = designed.length;

    if (designed.length) {
      const allConns = await listAll(admin.entities.Connection, 5000);
      const labelToConns = {};
      for (const c of allConns) {
        if (!c.label) continue;
        (labelToConns[c.label] = labelToConns[c.label] || []).push(c);
      }

      const connUpdates = [];
      const portUpdatesMap = {};
      for (const { req, hops } of designed) {
        hops.forEach((label, idx) => {
          const conns = labelToConns[label];
          if (!conns || !conns.length) { hopsUnmatched++; return; }
          for (const c of conns) {
            if (c.request_id) { hopsTaken++; continue; }
            connUpdates.push({
              id: c.id,
              request_id: req.id,
              sequence: idx + 1,
              status: "installed",
            });
            connectionsAssigned++;
            if (c.from_port_id) portUpdatesMap[c.from_port_id] = { id: c.from_port_id, status: "used" };
            if (c.to_port_id) portUpdatesMap[c.to_port_id] = { id: c.to_port_id, status: "used" };
          }
        });
      }

      for (let i = 0; i < connUpdates.length; i += 500) {
        await admin.entities.Connection.bulkUpdate(connUpdates.slice(i, i + 500));
      }
      const portUpdates = Object.values(portUpdatesMap);
      for (let i = 0; i < portUpdates.length; i += 500) {
        await admin.entities.Port.bulkUpdate(portUpdates.slice(i, i + 500));
      }
      portsMarkedUsed = portUpdates.length;
    }

    return Response.json({
      rowsParsed: rows.length,
      rowsSkipped,
      racksCreated,
      requestsCreated,
      duplicatesSkipped: duplicates,
      skippedNoRack,
      designedPaths,
      connectionsAssigned,
      hopsUnmatched,
      hopsTaken,
      portsMarkedUsed,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}