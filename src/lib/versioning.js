import { base44 } from "@/api/base44Client";

export const VERSIONED_ENTITIES = ["CablingRequest", "Device", "Panel"];

const labelOf = (record) =>
  record?.request_number || record?.panel_code || record?.hostname || record?.id || "";

/**
 * Capture a version snapshot of a record after a create/update.
 * Best-effort: a versioning failure must never break the primary save flow.
 */
export async function recordVersion(entityType, record) {
  if (!VERSIONED_ENTITIES.includes(entityType) || !record?.id) return;
  try {
    await base44.functions.invoke("recordVersion", {
      entity_type: entityType,
      record_id: record.id,
      snapshot: record,
      label: labelOf(record),
    });
  } catch (e) {
    console.warn("recordVersion failed", e?.message || e);
  }
}