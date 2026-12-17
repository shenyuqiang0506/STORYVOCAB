import {randomBytes} from 'node:crypto';
import {abortUserGenerations} from './active-tasks.mjs';
import {recordAdminAudit} from './admin-audit.mjs';
import {validSessionModes} from './auth.mjs';
import {normalizeIp} from './client-ip.mjs';
import {HttpError, badInput} from './errors.mjs';
import {hash} from './maimemo.mjs';
import {quotaBucketId, resetUserDailyQuota} from './quotas.mjs';
import {getSiteSettings} from './site-settings.mjs';
import {studyDate} from './study.mjs';

const pageSize = 20;
const accountTypes = new Set(['guest', 'fixture', 'token', 'oidc', 'email']);
const maimemoFilters = new Set(['all', 'token', 'oidc', 'fixture', 'none']);
const statusFilters = new Set(['all', 'active', 'disabled']);
const resetTokenAge = 30 * 60 * 1000;

function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function classifyUser(record) {
    const rawId = String(record._id);
    const prefix = rawId.split(':', 1)[0];
    const type = record.email ? 'email' : (accountTypes.has(prefix) ? prefix : 'other');
    const maimemo = record.email
        ? (['token', 'oidc', 'fixture'].includes(record.maimemo_mode) ? record.maimemo_mode : 'none')
        : (['token', 'oidc', 'fixture'].includes(type) ? type : 'none');
    return {type, maimemo};
}

export function registerAdminUsers(app, db, origin, requireAdmin) {
    const users = db.collection('users');
    const sessions = db.collection('sessions');
    const generations = db.collection('generations');
    const practices = db.collection('practice_sessions');
    const quotas = db.collection('daily_quotas');
    const resetTokens = db.collection('password_reset_tokens');

    async function requireUser(uid) {
        if (typeof uid !== 'string' || !uid || uid.length > 200) throw badInput('用户标识无效。');
        const user = await users.findOne({_id: uid});
        if (!user) throw new HttpError(404, 'user_not_found', '找不到该用户。');
        return user;
    }

    app.get('/api/admin/users/shared-ips', requireAdmin, async (req, res) => {
        const page = Number(req.query.page ?? 1);
        if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000) throw badInput('页码无效。');
        const rows = await users.aggregate([
            {$match: {last_active_ip: {$type: 'string', $ne: ''}}},
            {$group: {_id: '$last_active_ip', count: {$sum: 1}}},
            {$match: {count: {$gt: 1}}},
            {$sort: {count: -1, _id: 1}},
            {$skip: (page - 1) * 8}, {$limit: 9}
        ]).toArray();
        res.json({items: rows.slice(0, 8).map(row => ({ip: row._id, count: row.count})), has_more: rows.length > 8});
    });

    app.get('/api/admin/users', requireAdmin, listUsers);
    // Keep the dashboard's searches out of reverse-proxy URL logs.
    app.post('/api/admin/users/search', requireAdmin, listUsers);

    async function listUsers(req, res) {
        const page = Number(req.query.page ?? 1);
        const offset = (page - 1) * pageSize;
        if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(offset)) {
            throw badInput('页码无效。');
        }
        const query = req.method === 'POST' ? req.body?.q : req.query.q;
        const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
        if (q.length > 254) throw badInput('搜索词过长。');
        const typeFilter = typeof req.query.type === 'string' && req.query.type ? req.query.type : 'all';
        const maimemoFilter = typeof req.query.maimemo === 'string' && req.query.maimemo ? req.query.maimemo : 'all';
        const statusFilter = typeof req.query.status === 'string' && req.query.status ? req.query.status : 'all';
        if (typeFilter !== 'all' && !accountTypes.has(typeFilter) && typeFilter !== 'other') throw badInput('账户类型筛选无效。');
        if (!maimemoFilters.has(maimemoFilter)) throw badInput('墨墨连接筛选无效。');
        if (!statusFilters.has(statusFilter)) throw badInput('账号状态筛选无效。');

        const conditions = [];
        if (statusFilter === 'active') conditions.push({$or: [{disabled_at: null}, {disabled_at: {$exists: false}}]});
        if (statusFilter === 'disabled') conditions.push({disabled_at: {$type: 'date'}});

        if (typeFilter === 'email') conditions.push({email: {$type: 'string'}});
        else if (accountTypes.has(typeFilter)) {
            conditions.push({email: {$exists: false}, _id: {$regex: `^${escapeRegex(typeFilter)}:`}});
        }

        if (maimemoFilter !== 'all') {
            if (maimemoFilter === 'none') {
                conditions.push({
                    $or: [
                        {email: {$type: 'string'}, maimemo_mode: {$nin: ['token', 'oidc', 'fixture']}},
                        {email: {$exists: false}, _id: {$not: /^(?:token|oidc|fixture):/}},
                    ]
                });
            } else {
                conditions.push({
                    $or: [
                        {email: {$type: 'string'}, maimemo_mode: maimemoFilter},
                        {email: {$exists: false}, _id: {$regex: `^${escapeRegex(maimemoFilter)}:`}},
                    ]
                });
            }
        }

        const ip = normalizeIp(q);
        if (ip) {
            conditions.push({last_active_ip: ip});
        } else if (q) {
            const baseFilter = conditions.length === 0 ? {} : conditions.length === 1 ? conditions[0] : {$and: [...conditions]};
            const regex = escapeRegex(q);
            const orClauses = [
                {email: {$regex: regex, $options: 'i'}},
                {_id: {$regex: regex, $options: 'i'}},
            ];
            if (/^[0-9a-f]{3,64}$/.test(q)) {
                const matchedRawIds = [];
                const cursor = users.find(baseFilter, {
                    projection: {_id: 1},
                    ...(conditions.length === 0 && {hint: '_id_'}),
                });
                for await (const doc of cursor) {
                    const rawId = String(doc._id);
                    const digest = hash(rawId);
                    if (digest.startsWith(q) || digest.slice(0, 12).includes(q)) {
                        matchedRawIds.push(doc._id);
                    }
                }
                if (matchedRawIds.length) orClauses.push({_id: {$in: matchedRawIds}});
            }
            conditions.push({$or: orClauses});
        }

        const mongoFilter = conditions.length === 0 ? {} : conditions.length === 1 ? conditions[0] : {$and: conditions};
        const [total, records, siteSettings] = await Promise.all([
            users.countDocuments(mongoFilter),
            users.find(mongoFilter, {
                projection: {
                    _id: 1, email: 1, maimemo_mode: 1, created_at: 1,
                    last_active_at: 1, last_active_ip: 1, disabled_at: 1, daily_generation_limit: 1,
                }
            }).sort({created_at: -1, _id: -1}).skip(offset).limit(pageSize + 1).toArray(),
            getSiteSettings(db),
        ]);

        const pageRecords = records.slice(0, pageSize);
        const userIds = pageRecords.map(doc => doc._id);
        const bucket = studyDate();
        const quotaIds = userIds.map(uid => quotaBucketId(uid, 'generation', bucket));

        const [storyCounts, practiceCounts, quotaDocs, sessionCounts] = userIds.length ? await Promise.all([
            generations.aggregate([
                {$match: {user_id: {$in: userIds}}},
                {$group: {_id: '$user_id', count: {$sum: 1}, last_at: {$max: '$created_at'}}},
            ]).toArray(),
            practices.aggregate([
                {$match: {user_id: {$in: userIds}}},
                {$group: {_id: '$user_id', count: {$sum: 1}, last_at: {$max: '$checked_at'}}},
            ]).toArray(),
            quotas.find({_id: {$in: quotaIds}}).toArray(),
            sessions.aggregate([
                {$match: {
                    expires_at: {$gt: new Date()},
                    $or: pageRecords.map(user => ({user_id: user._id, mode: {$in: validSessionModes(user)}})),
                }},
                {$group: {_id: '$user_id', count: {$sum: 1}}},
            ]).toArray(),
        ]) : [[], [], [], []];

        const storiesByUser = new Map(storyCounts.map(item => [String(item._id), item]));
        const practicesByUser = new Map(practiceCounts.map(item => [String(item._id), item]));
        const quotasById = new Map(quotaDocs.map(doc => [String(doc._id), doc.used ?? 0]));
        const sessionsByUser = new Map(sessionCounts.map(item => [String(item._id), item.count]));

        res.json({
            total,
            page,
            page_size: pageSize,
            has_more: records.length > pageSize,
            default_daily_limit: siteSettings.daily_user_ai_limit,
            items: pageRecords.map(record => {
                const uid = String(record._id);
                const {type, maimemo} = classifyUser(record);
                const storyStat = storiesByUser.get(uid);
                const practiceStat = practicesByUser.get(uid);
                const candidates = [record.last_active_at, storyStat?.last_at, practiceStat?.last_at, record.created_at]
                    .filter(value => value instanceof Date);
                const lastActive = candidates.length
                    ? new Date(Math.max(...candidates.map(value => value.getTime())))
                    : null;
                const customLimit = Number.isSafeInteger(record.daily_generation_limit) ? record.daily_generation_limit : null;
                return {
                    uid,
                    id: hash(uid),
                    email: record.email ?? null,
                    type,
                    maimemo_status: maimemo,
                    stories_count: storyStat?.count ?? 0,
                    practices_count: practiceStat?.count ?? 0,
                    today_ai_used: quotasById.get(quotaBucketId(uid, 'generation', bucket)) ?? 0,
                    daily_generation_limit: customLimit,
                    effective_daily_limit: customLimit ?? siteSettings.daily_user_ai_limit,
                    active_sessions: sessionsByUser.get(uid) ?? 0,
                    disabled_at: record.disabled_at instanceof Date ? record.disabled_at : null,
                    last_active_at: lastActive,
                    last_active_ip: record.last_active_ip ?? null,
                    created_at: record.created_at instanceof Date ? record.created_at : null,
                };
            }),
        });
    }

    app.post('/api/admin/users/quota', requireAdmin, async (req, res) => {
        const body = req.body ?? {};
        const user = await requireUser(body.uid);
        const uid = String(user._id);
        const targetLabel = user.email ?? hash(uid).slice(0, 12);

        const currentCustomLimit = Number.isSafeInteger(user.daily_generation_limit) ? user.daily_generation_limit : null;
        if ('expected_daily_generation_limit' in body) {
            const expected = body.expected_daily_generation_limit === null || body.expected_daily_generation_limit === ''
                ? null : Number(body.expected_daily_generation_limit);
            if (expected !== currentCustomLimit) {
                throw new HttpError(409, 'quota_conflict', '该用户的每日生成上限已变更，请刷新后确认最新配置。');
            }
        }

        let customLimit = currentCustomLimit;
        if ('daily_generation_limit' in body) {
            if (body.daily_generation_limit === null || body.daily_generation_limit === '') {
                await users.updateOne({_id: uid}, {$unset: {daily_generation_limit: ''}});
                customLimit = null;
            } else {
                const limit = Number(body.daily_generation_limit);
                if (!Number.isSafeInteger(limit) || limit < 0 || limit > 500) {
                    throw badInput('自定义每日生成上限须为 0–500（留空恢复全局默认）。');
                }
                await users.updateOne({_id: uid}, {$set: {daily_generation_limit: limit}});
                customLimit = limit;
            }
        }

        if (body.reset_today === true) {
            await resetUserDailyQuota(db, uid, 'generation');
            await resetUserDailyQuota(db, uid, 'translation');
        }

        await recordAdminAudit(db, 'user.quota', targetLabel, {
            reset_today: Boolean(body.reset_today),
            daily_generation_limit: customLimit ?? 'default',
        });
        res.json({ok: true, daily_generation_limit: customLimit ?? null});
    });

    app.post('/api/admin/users/logout', requireAdmin, async (req, res) => {
        const user = await requireUser(req.body?.uid);
        const uid = String(user._id);
        const targetLabel = user.email ?? hash(uid).slice(0, 12);
        const deleted = await sessions.deleteMany({user_id: uid});
        abortUserGenerations(db, uid);
        await recordAdminAudit(db, 'user.force_logout', targetLabel, {deleted_sessions: deleted.deletedCount});
        res.json({ok: true, deleted_sessions: deleted.deletedCount});
    });

    app.post('/api/admin/users/status', requireAdmin, async (req, res) => {
        const body = req.body ?? {};
        if (typeof body.disabled !== 'boolean') throw badInput('请指定账号停用或恢复状态。');
        const user = await requireUser(body.uid);
        const uid = String(user._id);
        const targetLabel = user.email ?? hash(uid).slice(0, 12);
        const disabledAt = body.disabled ? new Date() : null;

        if (body.disabled) {
            await users.updateOne({_id: uid}, {$set: {disabled_at: disabledAt}});
            await sessions.deleteMany({user_id: uid});
            abortUserGenerations(db, uid);
        } else {
            await users.updateOne({_id: uid}, {$unset: {disabled_at: ''}});
        }
        await recordAdminAudit(db, body.disabled ? 'user.disable' : 'user.enable', targetLabel);
        res.json({ok: true, disabled_at: disabledAt});
    });

    app.post('/api/admin/users/reset-password-token', requireAdmin, async (req, res) => {
        const user = await requireUser(req.body?.uid);
        if (!user.email) {
            throw badInput('仅已绑定邮箱的账号可签发密码重置口令。');
        }
        const uid = String(user._id);
        const token = `svrst_${randomBytes(24).toString('base64url')}`;
        const now = new Date();
        const expiresAt = new Date(now.getTime() + resetTokenAge);
        await resetTokens.deleteMany({user_id: uid});
        await resetTokens.insertOne({
            _id: hash(`reset:${token}`),
            user_id: uid,
            email: user.email,
            credential_version: user.credential_version ?? 0,
            created_at: now,
            expires_at: expiresAt,
        });
        const link = `${origin.origin}/login?email=${encodeURIComponent(user.email)}&reset_token=${encodeURIComponent(token)}`;
        await recordAdminAudit(db, 'user.reset_token', user.email, {expires_at: expiresAt});
        res.status(201).json({token, link, email: user.email, expires_at: expiresAt});
    });
}
