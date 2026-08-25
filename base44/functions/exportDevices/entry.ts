import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';
import * as XLSX from 'npm:xlsx@0.18.5';
import { listAll } from "../../shared/importUtils.ts";

const HEADERS = [
  "Hostname", "Alternative Hostname", "Device Type", "Environment", "Rack", "Rack Unit (U)",
  "Brand", "Model", "Serial Number", "Cable Side", "Port Prefix", "Notes",
];

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
    if (user.role !== "admin") return Response.json({ error: "Admin only" }, { status: 403 });

    const admin = base44.asServiceRole;
    const [devices, racks] = await Promise.all([
      listAll(admin.entities.Device),
      listAll(admin.entities.Rack),
    ]);
    const rackById = {};
    racks.forEach((r) => { rackById[r.id] = r; });

    const rows = devices.map((d) => ({
      "Hostname": d.hostname || "",
      "Alternative Hostname": d.alt_hostname || "",
      "Device Type": d.device_type || "",
      "Environment": d.environment || "",
      "Rack": rackById[d.rack_id]?.rack_code || "",
      "Rack Unit (U)": d.ru || "",
      "Brand": d.brand || "",
      "Model": d.model || "",
      "Serial Number": d.serial_number || "",
      "Cable Side": d.cable_side || "",
      "Port Prefix": d.device_type === "switch" ? (d.port_prefix || "") : "",
      "Notes": d.notes || "",
    }));

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows, { header: HEADERS });
    XLSX.utils.book_append_sheet(wb, ws, "Devices");
    const b64 = XLSX.write(wb, { type: "base64", bookType: "xlsx" });
    const stamp = new Date().toISOString().slice(0, 10);
    return Response.json({ file: b64, filename: `devices-${stamp}.xlsx`, count: rows.length });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}