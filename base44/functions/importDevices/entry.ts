import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';
import * as XLSX from 'npm:xlsx@0.18.5';
import { listAll, listAllStable, assertSafeFileUrl } from "../../shared/importUtils.ts";

const DEVICE_TYPES = ["switch", "firewall", "server", "storage", "router", "san_switch", "load_balancer", "modem"];
const ENVS = ["PRD", "UAT", "DR"];

// Normalize a header cell to a comparable key (lowercase, alnum only).
function norm(s) {
  return String(s == null ? "" : s).toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Map normalized headers to device fields, supporting common spellings.
const KEY_MAP = {
  hostname: ["hostname", "host"],
  alt_hostname: ["alternativehostname", "althostname", "alt host", "althost"],
  device_type: ["devicetype", "type"],
  environment: ["environment", "env"],
  rack: ["rack", "rackcode"],
  ru: ["rackunitu", "rackunit", "ru", "u"],
  brand: ["brand", "manufacturer", "vendor"],
  model: ["model"],
  serial_number: ["serialnumber", "serialno", "serial", "sn"],
  cable_side: ["cableside", "side"],
  port_prefix: ["portprefix", "prefix", "interfaceprefix"],
  notes: ["notes", "note", "remark", "remarks"],
};

function mapDeviceType(v) {
  const s = String(v || "").toLowerCase().trim().replace(/\s+/g, " ");
  if (!s) return "switch";
  if (DEVICE_TYPES.includes(s)) return s;
  if (s.includes("san") && s.includes("switch")) return "san_switch";
  if (s.includes("load balancer") || s.includes("loadbal") || s.includes("balancer") || s === "lb") return "load_balancer";
  if (s.includes("router") || s.includes("route")) return "router";
  if (s.includes("fw") || s.includes("fire")) return "firewall";
  if (s.includes("stor")) return "storage";
  if (s.includes("serv")) return "server";
  if (s.includes("modem")) return "modem";
  if (s.includes("switch")) return "switch";
  return "switch";
}

function mapEnv(v) {
  const s = String(v || "").toUpperCase().trim();
  if (ENVS.includes(s)) return s;
  if (s.includes("PROD")) return "PRD";
  if (s.includes("UAT")) return "UAT";
  if (s.includes("DR")) return "DR";
  return "PRD";
}

function mapSide(v) {
  const s = String(v || "").toLowerCase().trim();
  return s.includes("rear") ? "rear" : "front";
}

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
    if (user.role !== "admin") return Response.json({ error: "Admin only" }, { status: 403 });

    const admin = base44.asServiceRole;
    const body = await req.json().catch(() => ({}));
    const fileUrl = body.file_url;
    if (!fileUrl) return Response.json({ error: "file_url required" }, { status: 400 });
    try { assertSafeFileUrl(fileUrl); } catch (e) { return Response.json({ error: e.message }, { status: 400 }); }

    const [devices, racks] = await Promise.all([
      listAllStable(admin.entities.Device),
      listAll(admin.entities.Rack),
    ]);
    const rackByCode = {};
    racks.forEach((r) => { rackByCode[String(r.rack_code || "").toUpperCase()] = r; });
    const hostKey = (h) => String(h || "").toLowerCase().trim();
    const deviceByHost = {};
    devices.forEach((d) => { const k = hostKey(d.hostname); if (k) deviceByHost[k] = d; });

    const resp = await fetch(fileUrl);
    if (!resp.ok) return Response.json({ error: "Could not fetch file" }, { status: 502 });
    const buf = await resp.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array", cellDates: false });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: "" });

    // Resolve header positions to device fields.
    const headerMap = {};
    if (rows.length) {
      Object.keys(rows[0]).forEach((h) => {
        const n = norm(h);
        for (const [field, keys] of Object.entries(KEY_MAP)) {
          if (keys.includes(n)) { headerMap[field] = h; break; }
        }
      });
    }

    const toCreate = [];
    const toUpdate = [];
    const seen = new Set();
    let rowsSkipped = 0, rowsParsed = 0, duplicates = 0, unmatchedRack = 0;
    for (const row of rows) {
      rowsParsed++;
      const get = (f) => (headerMap[f] ? row[headerMap[f]] : "");
      const hostname = String(get("hostname") || "").trim();
      if (!hostname) { rowsSkipped++; continue; }
      const key = hostKey(hostname);
      if (seen.has(key)) { duplicates++; continue; }
      seen.add(key);
      const rackCode = String(get("rack") || "").trim().toUpperCase();
      const rack = rackCode ? (rackByCode[rackCode] || null) : null;
      if (rackCode && !rack) unmatchedRack++;
      const deviceType = mapDeviceType(get("device_type"));
      const patch = {
        hostname,
        alt_hostname: String(get("alt_hostname") || "").trim(),
        device_type: deviceType,
        environment: mapEnv(get("environment") || (rack ? rack.environment : "")),
        rack_id: rack ? rack.id : null,
        ru: String(get("ru") || "").trim(),
        brand: String(get("brand") || "").trim(),
        model: String(get("model") || "").trim(),
        serial_number: String(get("serial_number") || "").trim(),
        cable_side: mapSide(get("cable_side")),
        port_prefix: deviceType === "switch" ? String(get("port_prefix") || "").trim() : "",
        notes: String(get("notes") || "").trim(),
      };
      const existing = deviceByHost[key];
      if (existing) toUpdate.push({ id: existing.id, ...patch });
      else toCreate.push(patch);
    }

    let created = 0, updated = 0;
    if (toCreate.length) {
      const res = await admin.entities.Device.bulkCreate(toCreate);
      created = Array.isArray(res) ? res.length : (res?.length || toCreate.length);
    }
    if (toUpdate.length) {
      await admin.entities.Device.bulkUpdate(toUpdate);
      updated = toUpdate.length;
    }

    return Response.json({
      rowsParsed,
      rowsSkipped,
      duplicatesSkipped: duplicates,
      devicesCreated: created,
      devicesUpdated: updated,
      unmatchedRack,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}