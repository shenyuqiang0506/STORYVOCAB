import {randomBytes, timingSafeEqual} from 'node:crypto';
import {recordAdminAudit} from './admin-audit.mjs';
import {registerAdminSettings} from './admin-settings.mjs';
import {registerAdminSystem} from './admin-system.mjs';
import {adminTotp, alreadyEnrolled, limitAdminAttempts} from './admin-totp.mjs';
import {registerAdminUsers} from './admin-users.mjs';
import {cookie} from './auth.mjs';
import {HttpError, badInput} from './errors.mjs';
import {hash} from './maimemo.mjs';
import {generationAvailability} from './stories.mjs';
import {studyDate} from './study.mjs';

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
    const generations = db.collection('generations');
    const practices = db.collection('practice_sessions');
    const snapshots = db.collection('study_snapshots');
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

    async function requireAdmin(req, _res, next) {
        if (!(await adminSession(req)).authenticated) {
            throw new HttpError(401, 'admin_required', '请登录管理后台。');
        }
        next();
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
        const enrolling = req.body?.challenge !== undefined;
        const factor_version = await totp.verify(req.body ?? {}, source(req));
        const previous = requestSessionId(req);
        const value = randomBytes(32).toString('base64url');
        const now = new Date();
        await sessions.insertOne({
            _id: sessionId(value),
            factor_version,
            created_at: now,
            expires_at: new Date(now.getTime() + sessionAge),
        });
        if (previous) await sessions.deleteOne({_id: previous});
        await recordAdminAudit(db, enrolling ? 'admin.enroll' : 'admin.login', 'admin');
        res.cookie(sessionCookie, value, {...cookieOptions, maxAge: sessionAge});
        res.json({ok: true});
    });

    app.post('/api/admin/logout', async (req, res) => {
        const id = requestSessionId(req);
        if (id) {
            const deleted = await sessions.deleteOne({_id: id});
            if (deleted.deletedCount) await recordAdminAudit(db, 'admin.logout', 'admin');
        }
        res.clearCookie(sessionCookie, cookieOptions);
        res.json({ok: true});
    });

    app.get('/api/admin/overview', requireAdmin, async (req, res) => {
        const page = Number(req.query.page ?? 1);
        const offset = (page - 1) * pageSize;
        if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(offset)) {
            throw badInput('页码无效。');
        }

        const now = new Date();
        const dates30 = Array.from({length: 30}, (_, index) =>
            studyDate(new Date(now.getTime() - (29 - index) * 86_400_000)));
        const todayStr = dates30[29];
        const from7Str = dates30[23];
        const cutoff30 = new Date(Date.parse(`${dates30[0]}T00:00:00+08:00`));
        const cutoff7 = new Date(Date.parse(`${from7Str}T00:00:00+08:00`));
        const cutoffToday = new Date(Date.parse(`${todayStr}T00:00:00+08:00`));

        const [
            totalUsers,
            disabledUsers,
            records,
            [tokenStats],
            newUsersDaily,
            storiesDaily,
            practicesDaily,
            snapshotsDaily,
            styleBreakdown,
            levelBreakdown,
            storySummary,
            practiceSummary,
        ] = await Promise.all([
            users.countDocuments({}, {hint: '_id_'}),
            users.countDocuments({disabled_at: {$type: 'date'}}),
            users.find({}, {projection: {_id: 1, created_at: 1, email: 1}})
                .sort({created_at: -1, _id: -1}).skip(offset).limit(pageSize + 1).toArray(),
            generations.aggregate([
                {$match: {source: 'ai'}},
                // Legacy stories carry their own usage. New stories count as stories
                // only; their individual calls are already in the daily ledger.
                {$project: {
                    model: 1, created_at: 1, stories: {$literal: 1},
                    calls: {$cond: ['$usage_accounted', 0, 1]},
                    usage: {$cond: ['$usage_accounted', {}, '$usage']},
                    reported: {$cond: [{$or: ['$usage_accounted', {$not: [{$isNumber: '$usage.total_tokens'}]}]}, 0, 1]}
                }},
                {$unionWith: {coll: 'daily_quotas', pipeline: [
                    {$match: {usage_day: {$exists: true}}},
                    {$project: {usage_day: 1, models: {$objectToArray: '$models'}}},
                    {$unwind: '$models'},
                    {$project: {
                        model: '$models.v.model', created_at: '$usage_day', usage: '$models.v',
                        calls: '$models.v.calls', reported: {$ifNull: ['$models.v.reported', 0]}
                    }},
                ]}},
                {$facet: {
                    models: [
                        {$group: {
                            _id: {$ifNull: ['$model', '未记录模型']},
                            generations: {$sum: '$stories'}, calls: {$sum: '$calls'}, with_usage: {$sum: '$reported'},
                            prompt_tokens: {$sum: '$usage.prompt_tokens'},
                            completion_tokens: {$sum: '$usage.completion_tokens'},
                            total_tokens: {$sum: '$usage.total_tokens'},
                        }},
                        {$sort: {generations: -1, _id: 1}},
                    ],
                    totals: [{$group: {
                        _id: null,
                        missing_usage_count: {$sum: {$subtract: ['$calls', '$reported']}},
                        total_prompt: {$sum: {$ifNull: ['$usage.prompt_tokens', 0]}},
                        total_completion: {$sum: {$ifNull: ['$usage.completion_tokens', 0]}},
                        total_all: {$sum: {$ifNull: ['$usage.total_tokens', 0]}},
                        days7_prompt: {$sum: {$cond: [{$gte: ['$created_at', cutoff7]}, {$ifNull: ['$usage.prompt_tokens', 0]}, 0]}},
                        days7_completion: {$sum: {$cond: [{$gte: ['$created_at', cutoff7]}, {$ifNull: ['$usage.completion_tokens', 0]}, 0]}},
                        days7_all: {$sum: {$cond: [{$gte: ['$created_at', cutoff7]}, {$ifNull: ['$usage.total_tokens', 0]}, 0]}},
                        today_prompt: {$sum: {$cond: [{$gte: ['$created_at', cutoffToday]}, {$ifNull: ['$usage.prompt_tokens', 0]}, 0]}},
                        today_completion: {$sum: {$cond: [{$gte: ['$created_at', cutoffToday]}, {$ifNull: ['$usage.completion_tokens', 0]}, 0]}},
                        today_all: {$sum: {$cond: [{$gte: ['$created_at', cutoffToday]}, {$ifNull: ['$usage.total_tokens', 0]}, 0]}},
                    }}]
                }},
            ]).toArray(),
            users.aggregate([
                {$match: {created_at: {$gte: cutoff30}}},
                {$group: {_id: {$dateToString: {format: '%Y-%m-%d', date: '$created_at', timezone: 'Asia/Shanghai'}}, count: {$sum: 1}}},
            ]).toArray(),
            generations.aggregate([
                {$match: {created_at: {$gte: cutoff30}}},
                {
                    $group: {
                        _id: {$dateToString: {format: '%Y-%m-%d', date: '$created_at', timezone: 'Asia/Shanghai'}},
                        stories_ai: {$sum: {$cond: [{$eq: ['$source', 'ai']}, 1, 0]}},
                        stories_import: {$sum: {$cond: [{$eq: ['$source', 'import']}, 1, 0]}},
                        stories_deep_thinking: {$sum: {$cond: [{$and: [{$eq: ['$source', 'ai']}, {$eq: ['$deep_thinking', true]}]}, 1, 0]}},
                        stories_regular: {$sum: {$cond: [{$and: [{$eq: ['$source', 'ai']}, {$ne: ['$deep_thinking', true]}]}, 1, 0]}},
                        users: {$addToSet: '$user_id'},
                    }
                },
            ]).toArray(),
            practices.aggregate([
                {$match: {checked_at: {$gte: cutoff30}}},
                {
                    $group: {
                        _id: {$dateToString: {format: '%Y-%m-%d', date: '$checked_at', timezone: 'Asia/Shanghai'}},
                        practice_count: {$sum: 1},
                        avg_accuracy: {$avg: '$ratio'},
                        users: {$addToSet: '$user_id'},
                    }
                },
            ]).toArray(),
            snapshots.aggregate([
                {$match: {study_date: {$gte: dates30[0], $lte: todayStr}}},
                {$group: {_id: '$study_date', users: {$addToSet: '$user_id'}}},
            ]).toArray(),
            generations.aggregate([
                {
                    $group: {
                        _id: {
                            $cond: [
                                {$and: [{$eq: [{$type: '$style'}, 'string']}, {$ne: ['$style', '']}]},
                                '$style',
                                {$cond: [{$eq: ['$source', 'import']}, '手动导入', '生活故事']}
                            ]
                        },
                        count: {$sum: 1},
                    }
                },
                {$sort: {count: -1, _id: 1}},
            ]).toArray(),
            generations.aggregate([
                {
                    $group: {
                        _id: {
                            $cond: [
                                {$and: [{$eq: [{$type: '$level'}, 'string']}, {$ne: ['$level', '']}]},
                                '$level',
                                {$cond: [{$eq: ['$source', 'import']}, '手动导入', '中级']}
                            ]
                        },
                        count: {$sum: 1},
                    }
                },
                {$sort: {count: -1, _id: 1}},
            ]).toArray(),
            generations.aggregate([
                {
                    $group: {
                        _id: null,
                        total_stories: {$sum: 1},
                        ai_stories: {$sum: {$cond: [{$eq: ['$source', 'ai']}, 1, 0]}},
                        import_stories: {$sum: {$cond: [{$eq: ['$source', 'import']}, 1, 0]}},
                        avg_target_words: {$avg: {$size: {$ifNull: ['$input_words', []]}}},
                    }
                }
            ]).toArray(),
            practices.aggregate([
                {
                    $group: {
                        _id: null,
                        total_practices: {$sum: 1},
                        avg_accuracy: {$avg: '$ratio'},
                    }
                }
            ]).toArray(),
        ]);

        const modelStats = tokenStats.models;
        const modelsHistory = modelStats
            .filter(item => item.generations && item._id !== '未记录模型')
            .map(item => ({name: item._id, generations: item.generations}));

        const tokenWin = tokenStats.totals[0] ?? {};
        const newUsersMap = new Map(newUsersDaily.map(item => [item._id, item.count]));
        const storiesMap = new Map(storiesDaily.map(item => [item._id, item]));
        const practicesMap = new Map(practicesDaily.map(item => [item._id, item]));
        const snapshotsMap = new Map(snapshotsDaily.map(item => [item._id, item.users]));

        const daily = dates30.map(date => {
            const st = storiesMap.get(date);
            const pr = practicesMap.get(date);
            const activeSet = new Set([
                ...(st?.users ?? []),
                ...(pr?.users ?? []),
                ...(snapshotsMap.get(date) ?? []),
            ]);
            return {
                date,
                new_users: newUsersMap.get(date) ?? 0,
                active_users: activeSet.size,
                stories_ai: st?.stories_ai ?? 0,
                stories_import: st?.stories_import ?? 0,
                stories_regular: st?.stories_regular ?? 0,
                stories_deep_thinking: st?.stories_deep_thinking ?? 0,
                practice_count: pr?.practice_count ?? 0,
                avg_accuracy: typeof pr?.avg_accuracy === 'number' ? Math.round(pr.avg_accuracy * 1000) / 1000 : null,
            };
        });

        const stSum = storySummary[0] ?? {};
        const prSum = practiceSummary[0] ?? {};
        const {mode, deep_thinking_model} = generationAvailability();

        res.json({
            users: {
                total: totalUsers,
                disabled_count: disabledUsers,
                page,
                has_more: records.length > pageSize,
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
                history: modelsHistory,
            },
            tokens: {
                today: {
                    prompt_tokens: tokenWin.today_prompt ?? 0,
                    completion_tokens: tokenWin.today_completion ?? 0,
                    total_tokens: tokenWin.today_all ?? 0,
                },
                days_7: {
                    prompt_tokens: tokenWin.days7_prompt ?? 0,
                    completion_tokens: tokenWin.days7_completion ?? 0,
                    total_tokens: tokenWin.days7_all ?? 0,
                },
                total: {
                    prompt_tokens: tokenWin.total_prompt ?? 0,
                    completion_tokens: tokenWin.total_completion ?? 0,
                    total_tokens: tokenWin.total_all ?? 0,
                },
                missing_usage_count: tokenWin.missing_usage_count ?? 0,
                by_model: modelStats.map(item => ({
                    model: item._id,
                    generations: item.generations,
                    calls: item.calls,
                    with_usage: item.with_usage,
                    prompt_tokens: item.prompt_tokens,
                    completion_tokens: item.completion_tokens,
                    total_tokens: item.total_tokens,
                    avg_tokens: item.with_usage > 0 ? Math.round(item.total_tokens / item.with_usage) : 0,
                })),
            },
            trends: {
                daily,
            },
            preferences: {
                total_stories: stSum.total_stories ?? 0,
                ai_stories: stSum.ai_stories ?? 0,
                import_stories: stSum.import_stories ?? 0,
                avg_target_words: typeof stSum.avg_target_words === 'number'
                    ? Math.round(stSum.avg_target_words * 10) / 10 : 0,
                total_practices: prSum.total_practices ?? 0,
                overall_accuracy: typeof prSum.avg_accuracy === 'number'
                    ? Math.round(prSum.avg_accuracy * 1000) / 1000 : null,
                by_style: styleBreakdown.map(item => ({style: item._id, count: item.count})),
                by_level: levelBreakdown.map(item => ({level: item._id, count: item.count})),
            },
        });
    });

    registerAdminUsers(app, db, origin, requireAdmin);
    registerAdminSettings(app, db, requireAdmin);
    registerAdminSystem(app, db, requireAdmin, requestSessionId);
}
