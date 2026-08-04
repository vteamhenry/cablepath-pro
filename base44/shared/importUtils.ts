// Shared helpers for the import backend functions (importPortMapping,
// importConnectionRequests). Plain module — no Deno.serve.

export function mapCableType(ct) {
  const s = String(ct || "").toUpperCase().trim();
  if (!s) return "mm_fiber";
  if (s.includes("C6A") || s.includes("C6") || s.includes("C5") || s.includes("CAT") || s.includes("COP") || s.includes("CU") || s.includes("UTP") || s.includes("ETH")) return "c6a_copper";
  if (s.startsWith("SM") || s.includes("SMF") || s.includes("SINGLE")) return "sm_fiber";
  return "mm_fiber";
}

export function rowOf(code) {
  const m = String(code || "").match(/^([A-Za-z]+)(\d+)$/);
  return m ? { row: m[1], position: m[2] } : { row: String(code || ""), position: "" };
}

// Paginate an entity list with client-side dedup by id, newest first.
export async function listAll(entity, size = 2000, maxSkip = 20000) {
  const out = [];
  let skip = 0;
  const seen = new Set();
  while (true) {
    const batch = await entity.list("-created_date", size, skip);
    for (const item of batch) {
      if (!seen.has(item.id)) { seen.add(item.id); out.push(item); }
    }
    if (batch.length < size) break;
    skip += size;
    if (skip > maxSkip) break;
  }
  return out;
}

// Paginate an entity list with a STABLE order (no sort) and client-side id
// dedup. Use this for dedup checks where you must see every record: the
// -created_date sort in listAll() is unstable under timestamp ties (many
// records share one timestamp) and can skip records across pages, which is
// exactly how duplicate ports/connections were created on re-import.
export async function listAllStable(entity, size = 2000, max = 40000) {
  const out = [];
  let skip = 0;
  const seen = new Set();
  while (true) {
    const batch = await entity.list(null, size, skip);
    for (const item of batch) {
      if (!seen.has(item.id)) { seen.add(item.id); out.push(item); }
    }
    if (batch.length < size) break;
    skip += size;
    if (skip > max) break;
  }
  return out;
}