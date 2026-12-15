import {randomBytes, timingSafeEqual} from 'node:crypto';
import {adminTotp, alreadyEnrolled, limitAdminAttempts} from './admin-totp.mjs';
import {cookie} from './auth.mjs';
import {HttpError, badInput} from './errors.mjs';
import {hash} from './maimemo.mjs';
import {generationAvailability} from './stories.mjs';

const sessionAge = 8 * 60 * 60 * 1000;
const pageSize = 25;
const keyPattern = /^[0-9a-f]{64}$/i;
const accountTypes = new Set(['guest', 'fixture', 'token', 'oidc', 'email']);

export function registerAdmin(app, db, origin) {
    const accessKey = process.env.ADMIN_ACCESS_KEY ?? '';
    const enabled = keyPattern.test(accessKey);
    const totp = adminTotp(db, accessKey, origin.hostname);
    const sessions = db.collection('admin_sessions');
    const users = db.collection('users');
    const sessionCookie = `${process.env.SESSION_COOKIE_PREFIX || 'sv'}_admin`;
    const cookieOptions = {httpOnly: true, sameSite: 'strict', secure: origin.protocol === 'https:', path: '/api/admin'};
    const sessionId = value => hash(`admin-mfa:${accessKey}:${value}`);

    function requestSessionId(req) {
        const value = cookie(req, sessionCookie);
        return enabled && value ? sessionId(value) : null;
    }

    const source = req => (origin.protocol === 'https:' && req.get('X-Real-IP')) || req.ip;

    async function adminSession(req) {
        const version = enabled && await totp.activeVersion();
        const id = requestSessionId(req);
        const authenticated = Boolean(id && version && await sessions.findOne({
            _id: id, factor_version: version, expires_at: {$gt: new Date()}
        }, {projection: {_id: 1}}));
        return {enabled, enrolled: Boolean(version), authenticated};
    }

    app.get('/api/admin/session', async (req, res) => {
        res.json(await adminSession(req));
    });

    app.post('/api/admin/challenge', async (req, res) => {
        if (!enabled) throw new HttpError(503, 'admin_disabled', '管理后台尚未启用。');
        if (await totp.activeVersion()) throw alreadyEnrolled();
        await limitAdminAttempts(db, `admin-key:${source(req)}`, 15);
        const supplied = req.body?.access_key;
        if (typeof supplied !== 'string' || !keyPattern.test(supplied) ||
            !timingSafeEqual(Buffer.from(supplied, 'hex'), Buffer.from(accessKey, 'hex'))) {
            throw new HttpError(401, 'admin_credentials', '管理员密钥不正确。');
        }
        res.json(await totp.begin());
    });

    app.post('/api/admin/login', async (req, res) => {
        if (!enabled) throw new HttpError(503, 'admin_disabled', '管理后台尚未启用。');
        const factor_version = await totp.verify(req.body ?? {}, source(req));
        const previous = requestSessionId(req);
        const value = randomBytes(32).toString('base64url');
        await sessions.insertOne({_id: sessionId(value), factor_version, expires_at: new Date(Date.now() + sessionAge)});
        if (previous) await sessions.deleteOne({_id: previous});
        res.cookie(sessionCookie, value, {...cookieOptions, maxAge: sessionAge});
        res.json({ok: true});
    });

    app.post('/api/admin/logout', async (req, res) => {
        const id = requestSessionId(req);
        if (id) await sessions.deleteOne({_id: id});
        res.clearCookie(sessionCookie, cookieOptions);
        res.json({ok: true});
    });

    app.get('/api/admin/overview', async (req, res) => {
        if (!(await adminSession(req)).authenticated) {
            throw new HttpError(401, 'admin_required', '请登录管理后台。');
        }
        const page = Number(req.query.page ?? 1);
        const offset = (page - 1) * pageSize;
        if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(offset)) {
            throw badInput('页码无效。');
        }
        const [total, records, models] = await Promise.all([
            users.countDocuments({}, {hint: '_id_'}),
            users.find({}, {projection: {_id: 1, created_at: 1, email: 1}})
                .sort({created_at: -1, _id: -1}).skip(offset).limit(pageSize + 1).toArray(),
            db.collection('generations').aggregate([
                {$match: {source: 'ai', model: {$type: 'string', $ne: ''}}},
                {$group: {_id: '$model', generations: {$sum: 1}}},
                {$sort: {generations: -1, _id: 1}},
                {$project: {_id: 0, name: '$_id', generations: 1}},
            ]).toArray(),
        ]);
        const {mode, deep_thinking_model} = generationAvailability();
        res.json({
            users: {
                total, page, has_more: records.length > pageSize,
                items: records.slice(0, pageSize).map(record => {
                    const id = String(record._id);
                    const type = record.email ? 'email' : id.split(':', 1)[0];
                    return {
                        id: hash(id),
                        type: accountTypes.has(type) ? type : 'other',
                        created_at: record.created_at instanceof Date ? record.created_at : null,
                    };
                }),
            },
            ai: {
                mode,
                model: mode === 'fixture' ? 'fixture' : process.env.AI_MODEL?.trim() || null,
                deep_thinking_model: deep_thinking_model ?? null,
                history: models,
            },
        });
    });
}
