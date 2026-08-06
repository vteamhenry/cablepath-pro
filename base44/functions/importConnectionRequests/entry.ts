import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';
import * as XLSX from 'npm:xlsx@0.18.5';
import { mapCableType, rowOf, listAll, listAllStable, assertSafeFileUrl } from "../../shared/importUtils.ts";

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

const STATUS_VALUES = ["new", "designed", "approved", "in_progress", "completed", "cancelled"];
function mapStatus(raw) {
  const s = String(raw || "").toLowerCase().replace(/[\s-]+/g, "_").trim();
  return STATUS_VALUES.includes(s) ? s : "";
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
    else if (nk === "utp colour" || nk === "utp color" || nk === "utp cable colour" || nk === "utp cable color") f.utpColour = v;
    else if (nk === "status") f.status = v;
  }
  return f;
}

function fmtDate(d) {
  if (d === null || d === undefined || d === "") return "";
  if (typeof d === "number") {
    const s = String(d);
    // Plain yyyymmdd integer (e.g. 20250905) -> ISO date.
    if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
    // Excel serial dates fall roughly between 30000 and 60000.
    if (d > 30000 && d < 60000) {
      const ms = Math.round((d - 25569) * 86400 * 1000);
      return new Date(ms).toISOString().slice(0, 10);
    }
    return s;
  }
  const s = String(d).trim();
  const m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return s;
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

// Build the printable A-End / B-End patch-cord labels from the assigned path.
// Each hop contributes a segment "fromPortLabel-toPortLabel"; the A-end label
// lists them A→B between the device endpoints, the B-end label reverses both
// the segment order and each segment's direction.
function buildPatchLabels({ conns, portById, hostA, ifA, hostB, ifB, excelA, excelB }) {
  const segs = conns.map((c) => {
    const fp = portById[c.from_port_id];
    const tp = portById[c.to_port_id];
    return { from: (fp && fp.label) || "", to: (tp && tp.label) || "" };
  });
  const complete = segs.length > 0 && segs.every((s) => s.from && s.to);
  if (!complete) return { a: excelA || "", b: excelB || "" };

  const head = (h, i) => (h ? `${h}: ${i || ""}` : "");
  const aLines = [];
  if (head(hostA, ifA)) aLines.push(head(hostA, ifA));
  for (const s of segs) aLines.push(`${s.from}-${s.to}`);
  if (head(hostB, ifB)) aLines.push(head(hostB, ifB));

  const bLines = [];
  if (head(hostB, ifB)) bLines.push(head(hostB, ifB));
  for (const s of segs.slice().reverse()) bLines.push(`${s.to}-${s.from}`);
  if (head(hostA, ifA)) bLines.push(head(hostA, ifA));

  return { a: aLines.join("\n"), b: bLines.join("\n") };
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

    // ---- Existing requests by number (for update-on-duplicate) ----
    const existingReqs = await listAll(admin.entities.CablingRequest);
    const existingByNumber = {};
    existingReqs.forEach((r) => { if (r.request_number) existingByNumber[r.request_number] = r; });

    // Auto-generated request numbers follow CR<yy>#<4-digit>, e.g. CR26#0001.
    const yy = String(new Date().getFullYear()).slice(-2);
    const yearPrefix = `CR${yy}#`;
    let autoSeq = existingReqs.filter((r) => String(r.request_number || "").startsWith(yearPrefix)).length;

    const toCreate = [];
    const pathByCreate = [];   // hop labels aligned with toCreate
    const metaByCreate = [];   // endpoint / excel-label meta aligned with toCreate
    const toUpdate = [];
    const pathByUpdate = [];   // hop labels aligned with toUpdate
    const metaByUpdate = [];   // endpoint / excel-label meta aligned with toUpdate
    const seenInBatch = new Set();
    let skippedNoRack = 0;
    let rowsSkipped = 0;
    let duplicatesSkipped = 0;

    for (const row of rows) {
      const f = extractFields(row);
      if (!f.rackA || !f.rackB) { rowsSkipped++; continue; }
      const aCode = String(f.rackA).trim();
      const bCode = String(f.rackB).trim();
      const aId = rackIdByCode[aCode];
      const bId = rackIdByCode[bCode];
      if (!aId || !bId) { skippedNoRack++; continue; }

      const requestNumber = f.uniqId ? String(f.uniqId).trim() : `${yearPrefix}${String(++autoSeq).padStart(4, "0")}`;
      if (seenInBatch.has(requestNumber)) { duplicatesSkipped++; continue; }
      seenInBatch.add(requestNumber);

      const env = mapEnv(f.locA || f.locB);
      const cableType = mapCableType(f.cableA);
      const requestDate = fmtDate(f.requestDate);
      const aDesc = buildDescription(f.hostA, f.ifA, f.ruA, f.brandA, f.modelA);
      const bDesc = buildDescription(f.hostB, f.ifB, f.ruB);
      const hops = (f.panelConns || []).map((h) => String(h || "").trim()).filter(Boolean);
      const hasPath = hops.length > 0;
      const excelA = String(f.aEndLabel || "");
      const excelB = String(f.bEndLabel || "");

      const noteParts = [];
      if (f.uniqId) noteParts.push(`ID:${f.uniqId}`);
      if (f.platform) noteParts.push(`Platform:${String(f.platform).trim()}`);
      if (f.connA) noteParts.push(`Connector:${String(f.connA).trim()}`);
      if (f.speed) noteParts.push(`Speed:${String(f.speed).trim()}`);
      if (hasPath) noteParts.push(`Path:${hops.join(" > ")}`);

      // Raw import row, kept for a faithful round-trip export.
      const importData = JSON.stringify({
        uniqId: f.uniqId || "",
        requestDate,
        locA: f.locA || "",
        locB: f.locB || "",
        platform: f.platform || "",
        rackA: aCode, ruA: f.ruA || "",
        brandA: f.brandA || "", modelA: f.modelA || "",
        hostA: f.hostA || "", ifA: f.ifA || "",
        cableA: f.cableA || "", connA: f.connA || "", speed: f.speed || "", utpColour: f.utpColour || "",
        rackB: bCode, ruB: f.ruB || "",
        hostB: f.hostB || "", ifB: f.ifB || "",
        panelConns: hops,
        aEndLabel: excelA,
        bEndLabel: excelB,
      });

      const meta = {
        hostA: String(f.hostA || "").trim(),
        ifA: String(f.ifA || "").trim(),
        hostB: String(f.hostB || "").trim(),
        ifB: String(f.ifB || "").trim(),
        excelA, excelB,
      };

      const payload = {
        environment: env,
        ...(requestDate ? { request_date: requestDate } : {}),
        a_end_rack_id: aId,
        a_end_description: aDesc,
        b_end_rack_id: bId,
        b_end_description: bDesc,
        cable_type: cableType,
        utp_colour: String(f.utpColour || ""),
        status: mapStatus(f.status) || (hasPath ? "designed" : "new"),
        notes: noteParts.join(" · "),
        import_data: importData,
      };

      const existing = existingByNumber[requestNumber];
      if (existing) {
        toUpdate.push({ id: existing.id, request_number: requestNumber, ...payload });
        pathByUpdate.push(hops);
        metaByUpdate.push(meta);
      } else {
        toCreate.push({ request_number: requestNumber, ...payload });
        pathByCreate.push(hops);
        metaByCreate.push(meta);
      }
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

    if (toUpdate.length) {
      for (let i = 0; i < toUpdate.length; i += 500) {
        const chunk = toUpdate.slice(i, i + 500);
        await admin.entities.CablingRequest.bulkUpdate(chunk);
      }
    }
    const requestsUpdated = toUpdate.length;

    // ---- Assign designed paths to installed backbone connections ----
    const designed = [];
    for (let i = 0; i < createdReqs.length; i++) {
      if (pathByCreate[i] && pathByCreate[i].length) designed.push({ req: createdReqs[i], hops: pathByCreate[i] });
    }
    for (let i = 0; i < toUpdate.length; i++) {
      if (pathByUpdate[i] && pathByUpdate[i].length) designed.push({ req: toUpdate[i], hops: pathByUpdate[i] });
    }

    let designedPaths = designed.length;
    let connectionsAssigned = 0;
    let hopsUnmatched = 0;
    let hopsTaken = 0;
    let portsMarkedUsed = 0;
    const assignedByReq = {}; // request_id -> [{ from_port_id, to_port_id, sequence }]

    if (designed.length) {
      const updatedReqIds = new Set(toUpdate.map((u) => u.id));
      const allConns = await listAllStable(admin.entities.Connection);

      // Release connections previously assigned to requests we are updating,
      // so their redesigned path can claim the correct segments.
      if (updatedReqIds.size) {
        const releaseUpdates = [];
        for (const c of allConns) {
          if (c.request_id && updatedReqIds.has(c.request_id)) {
            releaseUpdates.push({ id: c.id, request_id: null, status: "planned" });
            c.request_id = null;
            c.status = "planned";
          }
        }
        for (let i = 0; i < releaseUpdates.length; i += 500) {
          await admin.entities.Connection.bulkUpdate(releaseUpdates.slice(i, i + 500));
        }
      }

      // Normalize a backbone label to "PREFIX|<sorted rack pair>#<num>" so a
      // request hop like "MM-X17-X13#006" matches the installed record
      // "MM-X13-X17#006" (same cable, opposite direction). The cable PREFIX is
      // kept because a rack pair can carry both fiber (MM) and copper (UTP)
      // backbones sharing the same number.
      const normLabel = (l) => {
        const m = String(l || "").match(/^([A-Z]+)-([A-Z0-9]+)-([A-Z0-9]+)#(\d+)$/);
        return m ? `${m[1]}|[${[m[2], m[3]].sort().join(",")}]#${m[4]}` : String(l || "");
      };

      // normalized-label -> connections still available (not held by another request).
      const labelToConns = {};
      for (const c of allConns) {
        if (!c.label) continue;
        if (c.request_id && !updatedReqIds.has(c.request_id)) continue;
        const k = normLabel(c.label);
        (labelToConns[k] = labelToConns[k] || []).push(c);
      }

      const connUpdates = [];
      const portUpdatesMap = {};
      for (const { req, hops } of designed) {
        hops.forEach((label, idx) => {
          const conns = labelToConns[normLabel(label)];
          if (!conns || !conns.length) { hopsUnmatched++; return; }
          for (const c of conns) {
            if (c.request_id) { hopsTaken++; continue; }
            connUpdates.push({ id: c.id, request_id: req.id, sequence: idx + 1, status: "installed" });
            c.request_id = req.id; // in-memory guard against double-assignment
            connectionsAssigned++;
            (assignedByReq[req.id] = assignedByReq[req.id] || []).push({
              from_port_id: c.from_port_id, to_port_id: c.to_port_id, sequence: idx + 1,
            });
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

    // ---- Store the A/B patch-cord labels provided in the spreadsheet ----
    let labelsGenerated = 0;
    const batchMeta = [
      ...createdReqs.map((rq, i) => ({ id: rq.id, meta: metaByCreate[i] })),
      ...toUpdate.map((rq, i) => ({ id: rq.id, meta: metaByUpdate[i] })),
    ];
    const labelUpdates = [];
    for (const { id, meta } of batchMeta) {
      if (!meta) continue;
      if (meta.excelA || meta.excelB) {
        labelUpdates.push({ id, a_end_label: meta.excelA, b_end_label: meta.excelB });
        labelsGenerated++;
      }
    }
    for (let i = 0; i < labelUpdates.length; i += 500) {
      await admin.entities.CablingRequest.bulkUpdate(labelUpdates.slice(i, i + 500));
    }

    return Response.json({
      rowsParsed: rows.length,
      rowsSkipped,
      racksCreated,
      requestsCreated,
      requestsUpdated,
      duplicatesSkipped,
      skippedNoRack,
      designedPaths,
      connectionsAssigned,
      hopsUnmatched,
      hopsTaken,
      portsMarkedUsed,
      labelsGenerated,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}