import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const body = await req.json();
    const { entity_type, record_id, snapshot, label } = body || {};
    if (!entity_type || !record_id) {
      return Response.json({ error: 'entity_type and record_id are required' }, { status: 400 });
    }
    await base44.entities.VersionHistory.create({
      entity_type,
      record_id,
      snapshot: typeof snapshot === 'string' ? snapshot : JSON.stringify(snapshot || {}),
      label: label || '',
    });
    // Keep only the 10 most recent versions for this record (newest first).
    const all = await base44.entities.VersionHistory.filter(
      { entity_type, record_id },
      '-created_date',
      200
    );
    const toDelete = all.slice(10);
    for (const v of toDelete) {
      await base44.entities.VersionHistory.delete(v.id);
    }
    return Response.json({ ok: true, kept: all.length, trimmed: toDelete.length });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}