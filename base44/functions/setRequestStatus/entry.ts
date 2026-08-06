import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';

const ALLOWED = [
  'waiting_for_port', 'new', 'designed', 'approved', 'in_progress',
  'completed', 'cancelled', 'investigating',
];

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const body = await req.json();
    const { request_id, status } = body || {};
    if (!request_id) return Response.json({ error: 'request_id is required' }, { status: 400 });
    if (!ALLOWED.includes(status)) {
      return Response.json({ error: `status must be one of: ${ALLOWED.join(', ')}` }, { status: 400 });
    }
    const updated = await base44.entities.CablingRequest.update(request_id, { status });
    // Record a version snapshot of the updated request.
    await base44.entities.VersionHistory.create({
      entity_type: 'CablingRequest',
      record_id: request_id,
      snapshot: JSON.stringify(updated),
      label: updated.request_number || '',
    });
    const all = await base44.entities.VersionHistory.filter(
      { entity_type: 'CablingRequest', record_id: request_id },
      '-created_date',
      200
    );
    for (const v of all.slice(10)) await base44.entities.VersionHistory.delete(v.id);
    return Response.json({ ok: true, request: updated });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}