import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';
import * as XLSX from 'npm:xlsx@0.18.5';
import { listAll } from "../../shared/importUtils.ts";

const HEADERS = [
  "Rack Code", "Environment", "Data Center", "Data Hall", "Cage",
  "Row", "Position", "Description", "Full Name",
];

// Build a human-readable full name from a rack's location fields.
function fullName(r) {
  const parts = [
    r.data_center, r.data_hall, r.cage,
    r.row ? `Row ${r.row}` : "",
    r.position ? `Pos ${r.position}` : "",
    r.description,
  ].filter(Boolean);
  return parts.join(" · ") || (r.location || "");
}

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

    const admin = base44.asServiceRole;
    const racks = await listAll(admin.entities.Rack);

    const rows = racks
      .slice()
      .sort((a, b) => (a.rack_code || "").localeCompare(b.rack_code || ""))
      .map((r) => ({
        "Rack Code": r.rack_code || "",
        "Environment": r.environment || "",
        "Data Center": r.data_center || "",
        "Data Hall": r.data_hall || "",
        "Cage": r.cage || "",
        "Row": r.row || "",
        "Position": r.position || "",
        "Description": r.description || "",
        "Full Name": fullName(r),
      }));

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows, { header: HEADERS });
    XLSX.utils.book_append_sheet(wb, ws, "Rack Map");
    const b64 = XLSX.write(wb, { type: "base64", bookType: "xlsx" });
    const stamp = new Date().toISOString().slice(0, 10);
    return Response.json({ file: b64, filename: `rack-map-${stamp}.xlsx`, count: rows.length });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}