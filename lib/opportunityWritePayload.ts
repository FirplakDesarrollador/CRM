/**
 * Builds the Supabase payload for an edit of an existing opportunity.
 *
 * Opportunity edits upsert the whole local record. If that local copy is stale (another tab,
 * another device, or a page that loaded before a reassignment), its old owner_user_id would
 * overwrite the new owner and hand the opportunity back. So the owner is only sent when the
 * caller is actually changing it (a reassignment).
 */
export function buildOpportunityWritePayload<T extends Record<string, unknown>>(
    sanitizedRecord: T,
    explicitChanges: Record<string, unknown>,
): Record<string, unknown> {
    const payload: Record<string, unknown> = { ...sanitizedRecord };
    if (!Object.prototype.hasOwnProperty.call(explicitChanges, 'owner_user_id')) {
        delete payload.owner_user_id;
    }
    return payload;
}
