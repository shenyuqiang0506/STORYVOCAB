export async function recordAdminAudit(db, action, target = null, details = undefined) {
    await db.collection('admin_audit_logs').insertOne({
        action,
        target,
        ...(details !== undefined ? {details} : {}),
        created_at: new Date(),
    });
}
