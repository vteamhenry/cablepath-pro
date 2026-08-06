// Shared helpers for the import backend functions (importPortMapping,
// importConnectionRequests). Plain module — no Deno.serve.

// Guard against SSRF: only allow http(s) URLs and reject hostnames that
// resolve to private / loopback / link-local / reserved addresses (this
// covers cloud metadata endpoints like 169.254.169.254 and internal hosts).
export function assertSafeFileUrl(raw) {
  let u;
  try { u = new URL(String(raw || "")); }
  catch { throw new Error("Invalid file_url"); }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error("file_url must use http or https");
  }
  const host = u.hostname.toLowerCase();
  if (!host) throw new Error("file_url missing host");
  if (host === "localhost" || host === "::1" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("file_url host not allowed");
  }
  // IPv4 / IPv6 literal checks.
  const isIpv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  const isIpv6 = host.includes(":");
  if (isIpv4) {
    const [a, b] = host.split(".").map((n) => parseInt(n, 10));
    if (a === 10) throw new Error("file_url host not allowed");
    if (a === 127) throw new Error("file_url host not allowed");
    if (a === 0) throw new Error("file_url host not allowed");
    if (a === 169 && b === 254) throw new Error("file_url host not allowed"); // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) throw new Error("file_url host not allowed");
    if (a === 192 && b === 168) throw new Error("file_url host not allowed");
    if (a >= 224) throw new Error("file_url host not allowed"); // multicast / reserved
  }
  if (isIpv6) {
    if (host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")) {
      throw new Error("file_url host not allowed");
    }
  }
}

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