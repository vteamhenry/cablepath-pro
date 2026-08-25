import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';
import * as XLSX from 'npm:xlsx@0.18.5';
import { listAll, assertSafeFileUrl } from "../../shared/importUtils.ts";

const ENVS = ["PRD", "UAT", "DR"];

function norm(s) {
  return String(s == null ? "" : s).toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Map normalized headers to rack fields, supporting common spellings.
const KEY_MAP = {
  rack_code: ["rackcode", "rack", "code", "shortform", "short", "rackshortform", "rackshort", "rackname", "shortname", "rackno", "racknumber", "rackid"],
  full_name: ["fullname", "fullrackname", "name", "rackfullname"],
  environment: ["environment", "env"],
  data_center: ["datacenter", "dc"],
  data_hall: ["datahall", "hall"],
  cage: ["cage"],
  row: ["row"],
  position: ["position", "pos"],
  description: ["description", "desc", "remark", "remarks", "note", "notes"],
  purpose: ["purpose", "role", "function", "usage", "use"],
};

function mapEnv(v) {
  const s = String(v || "").toUpperCase().trim();
  if (ENVS.includes(s)) return s;
  if (s.includes("PROD")) return "PRD";
  if (s.includes("UAT")) return "UAT";
  if (s.includes("DR")) return "DR";
  return "PRD";
}

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
    if (user.role !== "admin") return Response.json({ error: "Forbidden" }, { status: 403 });

    const admin = base44.asServiceRole;
    const body = await req.json().catch(() => ({}));
    const fileUrl = body.file_url;
    if (!fileUrl) return Response.json({ error: "file_url required" }, { status: 400 });
    try { assertSafeFileUrl(fileUrl); } catch (e) { return Response.json({ error: e.message }, { status: 400 }); }

    const racks = await listAll(admin.entities.Rack);
    const nameKey = (c) => String(c || "").trim().toLowerCase();
    const rackByName = {};
    racks.forEach((r) => { const k = nameKey(r.full_name); if (k) rackByName[k] = r; });

    const resp = await fetch(fileUrl);
    if (!resp.ok) return Response.json({ error: "Could not fetch file" }, { status: 502 });
    const buf = await resp.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array", cellDates: false });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: "" });

    const headerMap = {};
    if (rows.length) {
      Object.keys(rows[0]).forEach((h) => {
        const n = norm(h);
        for (const [field, keys] of Object.entries(KEY_MAP)) {
          if (keys.includes(n)) { headerMap[field] = h; break; }
        }
      });
    }

    if (rows.length && (!headerMap.rack_code || !headerMap.full_name)) {
      const detected = Object.keys(rows[0]).map((h) => `"${h}"`).join(", ");
      const missing = [];
      if (!headerMap.rack_code) missing.push("Rack Code / Shortform");
      if (!headerMap.full_name) missing.push("Full Name");
      return Response.json({
        error: `Missing required column(s): ${missing.join(", ")}. Detected headers: ${detected}.`,
      }, { status: 400 });
    }

    const toCreate = [];
    const toUpdate = [];
    const seen = new Set();
    let rowsParsed = 0, rowsSkipped = 0, duplicates = 0;
    for (const row of rows) {
      rowsParsed++;
      const get = (f) => (headerMap[f] ? row[headerMap[f]] : "");
      const rack_code = String(get("rack_code") || "").trim();
      const full_name = String(get("full_name") || "").trim();
      if (!rack_code || !full_name) { rowsSkipped++; continue; }
      const key = nameKey(full_name);
      if (seen.has(key)) { duplicates++; continue; }
      seen.add(key);
      const patch = {
        rack_code,
        full_name,
        environment: mapEnv(get("environment")),
        data_center: String(get("data_center") || "").trim(),
        data_hall: String(get("data_hall") || "").trim(),
        cage: String(get("cage") || "").trim(),
        row: String(get("row") || "").trim(),
        position: String(get("position") || "").trim(),
        description: String(get("description") || "").trim(),
        purpose: String(get("purpose") || "").trim(),
      };
      const existing = rackByName[key];
      if (existing) toUpdate.push({ id: existing.id, ...patch });
      else toCreate.push(patch);
    }

    let created = 0, updated = 0;
    if (toCreate.length) {
      const res = await admin.entities.Rack.bulkCreate(toCreate);
      created = Array.isArray(res) ? res.length : (res?.length || toCreate.length);
    }
    if (toUpdate.length) {
      await admin.entities.Rack.bulkUpdate(toUpdate);
      updated = toUpdate.length;
    }

    return Response.json({
      rowsParsed,
      rowsSkipped,
      duplicatesSkipped: duplicates,
      racksCreated: created,
      racksUpdated: updated,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}