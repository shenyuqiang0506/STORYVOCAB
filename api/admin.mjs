import {randomBytes, timingSafeEqual} from 'node:crypto';
import {loadModels, usageSummary} from './ai-settings.mjs';
import {recordAdminAudit} from './admin-audit.mjs';
import {registerAdminReadings} from './admin-readings.mjs';
import {registerAdminPapers} from './admin-papers.mjs';
import {registerAdminSettings} from './admin-settings.mjs';
import {registerAdminSystem} from './admin-system.mjs';
import {adminTotp, alreadyEnrolled, limitAdminAttempts} from './admin-totp.mjs';
import {registerAdminUsers} from './admin-users.mjs';
import {cookie} from './auth.mjs';
import {clientIp, normalizeIp} from './client-ip.mjs';
import {HttpError} from './errors.mjs';
import {hash} from './maimemo.mjs';
import {generationAvailability} from './stories.mjs';
import {studyDate} from './study.mjs';

const sessionAge = 8 * 60 * 60 * 1000;
const keyPattern = /^[0-9a-f]{64}$/i;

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

    const source = req => clientIp(req, origin) ?? normalizeIp(req.ip) ?? 'unknown';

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

    app.get('/api/admin/overview', requireAdmin, async (_req, res) => {
        const now = new Date();
        const dates30 = Array.from({length: 30}, (_, index) =>
            studyDate(new Date(now.getTime() - (29 - index) * 86_400_000)));
        const todayStr = dates30[29];
        const from7Str = dates30[23];
        const cutoff30 = new Date(Date.parse(`${dates30[0]}T00:00:00+08:00`));
        const cutoff7 = new Date(Date.parse(`${from7Str}T00:00:00+08:00`));
        const cutoffToday = new Date(Date.parse(`${todayStr}T00:00:00+08:00`));
        const quotas = db.collection('daily_quotas');

        const [
            totalUsers,
            disabledUsers,
            [generationStats],
            quotaLedgerDocs,
            newUsersDaily,
            practicesDaily,
            snapshotsDaily,
            practiceSummary,
            models,
        ] = await Promise.all([
            users.countDocuments({}, {hint: '_id_'}),
            users.countDocuments({disabled_at: {$type: 'date'}}),
            generations.aggregate([
                {$facet: {
                    ai_legacy: [
                        {$match: {source: 'ai'}},
                        // Legacy stories carry their own usage. New stories count as stories
                        // only; their individual calls are already in the daily ledger.
                        {$project: {
                            model: {$ifNull: ['$model', '未记录模型']},
                            day: {$cond: [{$and: [{$not: ['$usage_accounted']}, {$eq: [{$type: '$created_at'}, 'date']}]},
                                {$dateToString: {format: '%Y-%m-%d', date: '$created_at', timezone: 'Asia/Shanghai'}}, null]},
                            stories: {$literal: 1},
                            calls: {$cond: ['$usage_accounted', 0, 1]},
                            reported: {$cond: [{$or: ['$usage_accounted', {$not: [{$isNumber: '$usage.total_tokens'}]}]}, 0, 1]},
                            prompt_tokens: {$cond: ['$usage_accounted', 0, {$ifNull: ['$usage.prompt_tokens', 0]}]},
                            completion_tokens: {$cond: ['$usage_accounted', 0, {$ifNull: ['$usage.completion_tokens', 0]}]},
                            total_tokens: {$cond: ['$usage_accounted', 0, {$ifNull: ['$usage.total_tokens', 0]}]},
                            in_7d: {$gte: ['$created_at', cutoff7]},
                            in_today: {$gte: ['$created_at', cutoffToday]},
                        }},
                        {$group: {
                            _id: {model: '$model', day: '$day'},
                            generations: {$sum: '$stories'},
                            calls: {$sum: '$calls'},
                            with_usage: {$sum: '$reported'},
                            prompt_tokens: {$sum: '$prompt_tokens'},
                            completion_tokens: {$sum: '$completion_tokens'},
                            total_tokens: {$sum: '$total_tokens'},
                            days7_prompt: {$sum: {$cond: ['$in_7d', '$prompt_tokens', 0]}},
                            days7_completion: {$sum: {$cond: ['$in_7d', '$completion_tokens', 0]}},
                            days7_all: {$sum: {$cond: ['$in_7d', '$total_tokens', 0]}},
                            today_prompt: {$sum: {$cond: ['$in_today', '$prompt_tokens', 0]}},
                            today_completion: {$sum: {$cond: ['$in_today', '$completion_tokens', 0]}},
                            today_all: {$sum: {$cond: ['$in_today', '$total_tokens', 0]}},
                        }},
                    ],
                    daily: [
                        {$match: {created_at: {$gte: cutoff30}}},
                        {$group: {
                            _id: {$dateToString: {format: '%Y-%m-%d', date: '$created_at', timezone: 'Asia/Shanghai'}},
                            stories_ai: {$sum: {$cond: [{$eq: ['$source', 'ai']}, 1, 0]}},
                            stories_import: {$sum: {$cond: [{$eq: ['$source', 'import']}, 1, 0]}},
                            stories_deep_thinking: {$sum: {$cond: [{$and: [{$eq: ['$source', 'ai']}, {$eq: ['$deep_thinking', true]}]}, 1, 0]}},
                            stories_regular: {$sum: {$cond: [{$and: [{$eq: ['$source', 'ai']}, {$ne: ['$deep_thinking', true]}]}, 1, 0]}},
                            users: {$addToSet: '$user_id'},
                        }},
                    ],
                    styles: [
                        {$group: {
                            _id: {
                                $cond: [
                                    {$and: [{$eq: [{$type: '$style'}, 'string']}, {$ne: ['$style', '']}]},
                                    '$style',
                                    {$cond: [{$eq: ['$source', 'import']}, '手动导入', '生活故事']}
                                ]
                            },
                            count: {$sum: 1},
                        }},
                        {$sort: {count: -1, _id: 1}},
                    ],
                    levels: [
                        {$group: {
                            _id: {
                                $cond: [
                                    {$and: [{$eq: [{$type: '$level'}, 'string']}, {$ne: ['$level', '']}]},
                                    '$level',
                                    {$cond: [{$eq: ['$source', 'import']}, '手动导入', '中级']}
                                ]
                            },
                            count: {$sum: 1},
                        }},
                        {$sort: {count: -1, _id: 1}},
                    ],
                    summary: [
                        {$group: {
                            _id: null,
                            total_stories: {$sum: 1},
                            ai_stories: {$sum: {$cond: [{$eq: ['$source', 'ai']}, 1, 0]}},
                            import_stories: {$sum: {$cond: [{$eq: ['$source', 'import']}, 1, 0]}},
                            avg_target_words: {$avg: {$size: {$ifNull: ['$input_words', []]}}},
                        }},
                    ],
                }},
            ]).toArray(),
            quotas.find({usage_day: {$exists: true}}, {projection: {usage_day: 1, models: 1}}).toArray(),
            users.aggregate([
                {$match: {created_at: {$gte: cutoff30}}},
                {$group: {_id: {$dateToString: {format: '%Y-%m-%d', date: '$created_at', timezone: 'Asia/Shanghai'}}, count: {$sum: 1}}},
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
            practices.aggregate([
                {
                    $group: {
                        _id: null,
                        total_practices: {$sum: 1},
                        avg_accuracy: {$avg: '$ratio'},
                    }
                }
            ]).toArray(),
            loadModels(db),
        ]);

        const summary = usageSummary(models.prices, dates30, models);
        const byModelMap = new Map();
        const ensureModel = name => {
            let entry = byModelMap.get(name);
            if (!entry) {
                entry = {_id: name, generations: 0, calls: 0, with_usage: 0, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0};
                byModelMap.set(name, entry);
            }
            return entry;
        };
        const tokenWin = {
            missing_usage_count: 0,
            total_prompt: 0, total_completion: 0, total_all: 0,
            days7_prompt: 0, days7_completion: 0, days7_all: 0,
            today_prompt: 0, today_completion: 0, today_all: 0,
        };
        for (const row of generationStats?.ai_legacy ?? []) {
            const entry = ensureModel(row._id.model);
            summary.record(entry._id, row, row._id.day);
            entry.generations += row.generations;
            entry.calls += row.calls;
            entry.with_usage += row.with_usage;
            entry.prompt_tokens += row.prompt_tokens;
            entry.completion_tokens += row.completion_tokens;
            entry.total_tokens += row.total_tokens;
            tokenWin.missing_usage_count += row.calls - row.with_usage;
            tokenWin.total_prompt += row.prompt_tokens;
            tokenWin.total_completion += row.completion_tokens;
            tokenWin.total_all += row.total_tokens;
            tokenWin.days7_prompt += row.days7_prompt;
            tokenWin.days7_completion += row.days7_completion;
            tokenWin.days7_all += row.days7_all;
            tokenWin.today_prompt += row.today_prompt;
            tokenWin.today_completion += row.today_completion;
            tokenWin.today_all += row.today_all;
        }
        for (const doc of quotaLedgerDocs) {
            const dayAt = doc.usage_day instanceof Date ? doc.usage_day : null;
            const in7d = Boolean(dayAt && dayAt >= cutoff7);
            const inToday = Boolean(dayAt && dayAt >= cutoffToday);
            for (const item of Object.values(doc.models ?? {})) {
                const entry = ensureModel(item?.model ?? '未记录模型');
                const calls = item?.calls ?? 0;
                const reported = item?.reported ?? 0;
                const prompt = item?.prompt_tokens ?? 0;
                const completion = item?.completion_tokens ?? 0;
                const total = item?.total_tokens ?? 0;
                summary.record(entry._id, item, dayAt ? studyDate(dayAt) : null);
                entry.calls += calls;
                entry.with_usage += reported;
                entry.prompt_tokens += prompt;
                entry.completion_tokens += completion;
                entry.total_tokens += total;
                tokenWin.missing_usage_count += calls - reported;
                tokenWin.total_prompt += prompt;
                tokenWin.total_completion += completion;
                tokenWin.total_all += total;
                if (in7d) {
                    tokenWin.days7_prompt += prompt;
                    tokenWin.days7_completion += completion;
                    tokenWin.days7_all += total;
                }
                if (inToday) {
                    tokenWin.today_prompt += prompt;
                    tokenWin.today_completion += completion;
                    tokenWin.today_all += total;
                }
            }
        }

        const modelStats = [...byModelMap.values()].sort((a, b) => b.generations - a.generations || a._id.localeCompare(b._id));
        const modelsHistory = modelStats
            .filter(item => item.generations && item._id !== '未记录模型')
            .map(item => ({name: item._id, generations: item.generations}));

        const storiesDaily = generationStats?.daily ?? [];
        const styleBreakdown = generationStats?.styles ?? [];
        const levelBreakdown = generationStats?.levels ?? [];
        const storySummary = generationStats?.summary ?? [];
        const newUsersMap = new Map(newUsersDaily.map(item => [item._id, item.count]));
        const storiesMap = new Map(storiesDaily.map(item => [item._id, item]));
        const practicesMap = new Map(practicesDaily.map(item => [item._id, item]));
        const snapshotsMap = new Map(snapshotsDaily.map(item => [item._id, item.users]));

        const weekly = new Set();
        const monthly = new Set();
        const daily = dates30.map(date => {
            const st = storiesMap.get(date);
            const pr = practicesMap.get(date);
            const activeSet = new Set([
                ...(st?.users ?? []),
                ...(pr?.users ?? []),
                ...(snapshotsMap.get(date) ?? []),
            ]);
            activeSet.delete(null);
            for (const id of activeSet) {
                monthly.add(String(id));
                if (date >= from7Str) weekly.add(String(id));
            }
            return {
                date,
                new_users: newUsersMap.get(date) ?? 0,
                active_users: activeSet.size,
                estimated_cost: summary.cost(date),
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
        const {mode, deep_thinking_model} = generationAvailability(models);

        res.json({
            users: {
                total: totalUsers,
                wau: weekly.size,
                mau: monthly.size,
                disabled_count: disabledUsers,
            },
            ai: {
                mode,
                model: mode === 'fixture' ? 'fixture' : models.model || null,
                fallback: models.fallback || null,
                deep_thinking_model: deep_thinking_model ?? null,
                history: modelsHistory,
            },
            ...summary.result(),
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
                    estimated_cost: summary.modelCost(item._id),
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

    registerAdminReadings(app, db, requireAdmin);
    registerAdminPapers(app, db, requireAdmin);
    registerAdminUsers(app, db, origin, requireAdmin);
    registerAdminSettings(app, db, requireAdmin);
    registerAdminSystem(app, db, requireAdmin, requestSessionId);
}
