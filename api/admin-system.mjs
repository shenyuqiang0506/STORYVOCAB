import {recordAdminAudit} from './admin-audit.mjs';
import {badInput} from './errors.mjs';
import {oidcEnabled} from './oidc.mjs';
import {generationAvailability} from './stories.mjs';

const trackedCollections = [
    'users',
    'generations',
    'practice_sessions',
    'exam_papers',
    'study_snapshots',
    'sessions',
    'invite_codes',
    'admin_audit_logs',
];
const auditPageSize = 25;

async function collectionSummary(db, name) {
    try {
        const stats = await db.command({collStats: name});
        return {
            name,
            count: stats.count ?? 0,
            size_bytes: stats.size ?? 0,
            storage_bytes: stats.storageSize ?? 0,
        };
    } catch {
        const count = await db.collection(name).countDocuments().catch(() => 0);
        return {name, count, size_bytes: 0, storage_bytes: 0};
    }
}

export function registerAdminSystem(app, db, requireAdmin, getRequestAdminSessionId) {
    const adminSessions = db.collection('admin_sessions');
    const auditLogs = db.collection('admin_audit_logs');

    app.get('/api/admin/system', requireAdmin, async (req, res) => {
        const pingStart = performance.now();
        await db.command({ping: 1}, {timeoutMS: 2200});
        const ping_ms = Math.round((performance.now() - pingStart) * 100) / 100;

        const now = new Date();
        const currentId = getRequestAdminSessionId(req);
        const [
            collections,
            totpDoc,
            activeSessions,
            emailRateDocs,
            adminRateDocs,
            upstreamRateDocs,
        ] = await Promise.all([
            Promise.all(trackedCollections.map(name => collectionSummary(db, name))),
            db.collection('admin_totp').findOne({_id: 'admin'}, {projection: {enrolled_at: 1, version: 1}}),
            adminSessions.find({expires_at: {$gt: now}}).sort({expires_at: -1}).limit(30).toArray(),
            db.collection('email_auth_rates').find({expires_at: {$gt: now}}).toArray(),
            db.collection('admin_auth_rates').find({expires_at: {$gt: now}}).toArray(),
            db.collection('upstream_rates').find({expires_at: {$gt: now}}).toArray(),
        ]);

        const ai = generationAvailability();
        const tokenKeyValid = /^[a-f\d]{64}$/i.test(process.env.TOKEN_ENCRYPTION_KEY ?? '');

        res.json({
            health: {
                mongo: 'ok',
                ping_ms,
                database: db.databaseName,
                uptime_seconds: Math.floor(process.uptime()),
                node_version: process.version,
            },
            collections,
            config: {
                ai_mode: ai.mode,
                ai_model: ai.mode === 'fixture' ? 'fixture' : process.env.AI_MODEL?.trim() || null,
                deep_thinking_model: ai.deep_thinking_model ?? null,
                maimemo_oidc_ready: oidcEnabled(),
                token_encryption_key_ready: tokenKeyValid,
                admin_ip_allowlist: process.env.ADMIN_ALLOWED_IPS?.trim() || null,
            },
            security: {
                totp_enrolled_at: totpDoc?.enrolled_at ?? null,
                rates: {
                    email_auth_windows: emailRateDocs.length,
                    email_auth_attempts: emailRateDocs.reduce((sum, item) => sum + (item.count ?? 0), 0),
                    email_rate_throttled: emailRateDocs.filter(item => (item.count ?? 0) > 12).length,
                    admin_auth_windows: adminRateDocs.length,
                    admin_auth_attempts: adminRateDocs.reduce((sum, item) => sum + (item.count ?? 0), 0),
                    admin_rate_throttled: adminRateDocs.filter(item => (item.count ?? 0) > 6).length,
                    upstream_token_buckets: upstreamRateDocs.length,
                    upstream_recent_calls: upstreamRateDocs.reduce((sum, item) => sum + (Array.isArray(item.requests) ? item.requests.length : 0), 0),
                },
                admin_sessions: activeSessions.map(doc => ({
                    id_prefix: String(doc._id).slice(0, 12),
                    created_at: doc.created_at ?? null,
                    expires_at: doc.expires_at,
                    current: doc._id === currentId,
                })),
            }
        });
    });

    app.post('/api/admin/sessions/revoke-others', requireAdmin, async (req, res) => {
        const currentId = getRequestAdminSessionId(req);
        const deleted = await adminSessions.deleteMany({_id: {$ne: currentId}});
        await recordAdminAudit(db, 'admin.revoke_other_sessions', 'admin_sessions', {
            deleted_count: deleted.deletedCount
        });
        res.json({ok: true, deleted_count: deleted.deletedCount});
    });

    app.get('/api/admin/audit-logs', requireAdmin, async (req, res) => {
        const page = Number(req.query.page ?? 1);
        const offset = (page - 1) * auditPageSize;
        if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(offset)) {
            throw badInput('页码无效。');
        }
        const [total, rows] = await Promise.all([
            auditLogs.countDocuments(),
            auditLogs.find({}).sort({created_at: -1, _id: -1}).skip(offset).limit(auditPageSize + 1).toArray(),
        ]);
        res.json({
            total,
            page,
            has_more: rows.length > auditPageSize,
            items: rows.slice(0, auditPageSize).map(row => ({
                id: String(row._id),
                action: row.action,
                target: row.target ?? null,
                details: row.details ?? null,
                created_at: row.created_at,
            }))
        });
    });
}
