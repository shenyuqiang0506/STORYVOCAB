import {loadModels, modelSettings, validateModels} from './ai-settings.mjs';
import {ObjectId} from 'mongodb';
import {randomBytes} from 'node:crypto';
import {recordAdminAudit} from './admin-audit.mjs';
import {HttpError, badInput, text} from './errors.mjs';
import {hash} from './maimemo.mjs';
import {quotaBucketId} from './quotas.mjs';
import {defaultSiteSettings, getSiteSettings, normalizeInviteCode} from './site-settings.mjs';
import {studyDate} from './study.mjs';

const registrationModes = new Set(['open', 'invite', 'closed']);

function generateInviteCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = randomBytes(12);
    const chars = Array.from(bytes, byte => alphabet[byte % alphabet.length]);
    return `SV-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}`;
}

function maskInviteCode(code) {
    if (code.length <= 8) return `${code.slice(0, 2)}****${code.slice(-2)}`;
    return `${code.slice(0, 7)}-****-${code.slice(-4)}`;
}

export function registerAdminSettings(app, db, requireAdmin) {
    const settingsCollection = db.collection('site_settings');
    const invites = db.collection('invite_codes');
    const quotas = db.collection('daily_quotas');

    app.get('/api/admin/models', requireAdmin, async (_req, res) => {
        res.json(await loadModels(db));
    });

    app.post('/api/admin/models', requireAdmin, async (req, res) => {
        const update = validateModels(req.body);
        await settingsCollection.updateOne({_id: 'ai'}, {$set: update}, {upsert: true});
        await recordAdminAudit(db, 'models.update', 'models', {
            model: update.model, thinking: update.thinking, fallback: update.fallback, price_count: update.prices.length,
            custom_deepseek_rates: Boolean(update.deepseek_rates)
        });
        res.json(modelSettings(update));
    });

    app.get('/api/admin/settings', requireAdmin, async (_req, res) => {
        const bucket = studyDate();
        const [effective, defaults, globalCalls, globalTokens] = await Promise.all([
            getSiteSettings(db),
            Promise.resolve(defaultSiteSettings()),
            quotas.findOne({_id: quotaBucketId('__site_global__', 'generation', bucket)}),
            quotas.findOne({_id: quotaBucketId('__site_global_tokens__', 'tokens', bucket)}),
        ]);
        res.json({
            settings: {
                registration_mode: effective.registration_mode,
                daily_user_ai_limit: effective.daily_user_ai_limit,
                daily_global_ai_limit: effective.daily_global_ai_limit,
                daily_global_token_limit: effective.daily_global_token_limit,
                ai_paused: effective.ai_paused,
                announcement: effective.raw_announcement ?? effective.announcement,
                active_announcement: effective.announcement,
                announcement_expires_at: effective.announcement_expires_at,
            },
            defaults,
            today_usage: {
                study_date: bucket,
                global_ai_calls: globalCalls?.used ?? 0,
                global_tokens: globalTokens?.used ?? 0,
            }
        });
    });

    app.post('/api/admin/settings', requireAdmin, async (req, res) => {
        const body = req.body ?? {};
        if (Object.keys(body).some(key => !['registration_mode', 'daily_user_ai_limit', 'daily_global_ai_limit',
            'daily_global_token_limit', 'ai_paused', 'announcement', 'announcement_expires_at'].includes(key))) {
            throw badInput('包含不支持的设置。');
        }
        const mode = body.registration_mode;
        if (!registrationModes.has(mode)) throw badInput('注册模式无效。');

        const userLimit = Number(body.daily_user_ai_limit);
        if (!Number.isSafeInteger(userLimit) || userLimit < 1 || userLimit > 500) {
            throw badInput('单用户每日 AI 生成上限须为 1–500。');
        }
        const globalLimit = Number(body.daily_global_ai_limit ?? 0);
        if (!Number.isSafeInteger(globalLimit) || globalLimit < 0 || globalLimit > 100_000) {
            throw badInput('全站每日 AI 调用上限须为 0–100000（0 表示不限）。');
        }
        const globalTokenLimit = Number(body.daily_global_token_limit ?? 0);
        if (!Number.isSafeInteger(globalTokenLimit) || globalTokenLimit < 0 || globalTokenLimit > 100_000_000) {
            throw badInput('全站每日 Token 上限须为 0–100000000（0 表示不限）。');
        }
        if (typeof body.ai_paused !== 'boolean') throw badInput('AI 维护开关设置无效。');

        const announcement = text(body.announcement ?? '', 300, '站点公告', true);
        let expiresAt = null;
        if (body.announcement_expires_at) {
            const parsed = new Date(String(body.announcement_expires_at));
            if (Number.isNaN(parsed.getTime())) throw badInput('公告过期时间格式无效。');
            expiresAt = parsed;
        }

        const update = {
            registration_mode: mode,
            daily_user_ai_limit: userLimit,
            daily_global_ai_limit: globalLimit,
            daily_global_token_limit: globalTokenLimit,
            ai_paused: body.ai_paused,
            announcement,
            announcement_expires_at: expiresAt,
            updated_at: new Date(),
        };
        await settingsCollection.updateOne({_id: 'default'}, {$set: update}, {upsert: true});
        await recordAdminAudit(db, 'settings.update', 'site_settings', {
            registration_mode: mode,
            daily_user_ai_limit: userLimit,
            daily_global_ai_limit: globalLimit,
            daily_global_token_limit: globalTokenLimit,
            ai_paused: body.ai_paused,
            has_announcement: Boolean(announcement),
        });
        const effective = await getSiteSettings(db);
        res.json({
            ok: true,
            settings: {
                registration_mode: effective.registration_mode,
                daily_user_ai_limit: effective.daily_user_ai_limit,
                daily_global_ai_limit: effective.daily_global_ai_limit,
                daily_global_token_limit: effective.daily_global_token_limit,
                ai_paused: effective.ai_paused,
                announcement: effective.raw_announcement ?? effective.announcement,
                active_announcement: effective.announcement,
                announcement_expires_at: effective.announcement_expires_at,
            }
        });
    });

    app.get('/api/admin/invites', requireAdmin, async (_req, res) => {
        const rows = await invites.find({}).sort({created_at: -1, _id: -1}).limit(100).toArray();
        res.json({
            items: rows.map(row => ({
                id: String(row._id),
                code_hint: row.code_hint ?? 'SV-****',
                note: row.note ?? '',
                max_uses: row.max_uses ?? 1,
                used_count: row.used_count ?? 0,
                expires_at: row.expires_at ?? null,
                revoked_at: row.revoked_at ?? null,
                last_used_at: row.last_used_at ?? null,
                created_at: row.created_at ?? null,
            }))
        });
    });

    app.post('/api/admin/invites', requireAdmin, async (req, res) => {
        const body = req.body ?? {};
        const maxUses = Number(body.max_uses ?? 1);
        if (!Number.isSafeInteger(maxUses) || maxUses < 1 || maxUses > 1000) {
            throw badInput('邀请码可用次数须为 1–1000。');
        }
        const note = text(body.note ?? '', 80, '备注', true);
        let expiresAt = null;
        if (body.expires_in_days !== undefined && body.expires_in_days !== null && body.expires_in_days !== '') {
            const days = Number(body.expires_in_days);
            if (!Number.isSafeInteger(days) || days < 1 || days > 365) {
                throw badInput('有效期天数须为 1–365 天。');
            }
            expiresAt = new Date(Date.now() + days * 86_400_000);
        } else if (body.expires_at) {
            const parsed = new Date(String(body.expires_at));
            if (Number.isNaN(parsed.getTime()) || parsed <= new Date()) {
                throw badInput('过期时间须晚于当前时间。');
            }
            expiresAt = parsed;
        }

        const customCode = body.custom_code ? normalizeInviteCode(body.custom_code) : '';
        if (customCode && !/^[A-Z0-9-]{6,40}$/.test(customCode)) {
            throw badInput('自定义邀请码须为 6–40 位字母、数字或连字符。');
        }
        const code = customCode || generateInviteCode();
        const code_hash = hash(`invite:${code}`);
        const code_hint = maskInviteCode(code);
        const now = new Date();
        let insertedId;
        try {
            const inserted = await invites.insertOne({
                code_hash,
                code_hint,
                note,
                max_uses: maxUses,
                used_count: 0,
                expires_at: expiresAt,
                revoked_at: null,
                created_at: now,
            });
            insertedId = inserted.insertedId;
        } catch (error) {
            if (error.code === 11000) throw new HttpError(409, 'invite_exists', '该邀请码已存在，请更换。');
            throw error;
        }

        await recordAdminAudit(db, 'invite.create', code_hint, {max_uses: maxUses, expires_at: expiresAt, note});
        res.status(201).json({
            code,
            item: {
                id: String(insertedId),
                code_hint,
                note,
                max_uses: maxUses,
                used_count: 0,
                expires_at: expiresAt,
                revoked_at: null,
                last_used_at: null,
                created_at: now,
            }
        });
    });

    app.post('/api/admin/invites/revoke', requireAdmin, async (req, res) => {
        const id = String(req.body?.id ?? '');
        if (!/^[0-9a-f]{24}$/i.test(id)) throw badInput('邀请码编号无效。');
        const updated = await invites.findOneAndUpdate(
            {_id: new ObjectId(id), revoked_at: null},
            {$set: {revoked_at: new Date()}},
            {returnDocument: 'after'}
        );
        if (!updated) throw new HttpError(404, 'invite_not_found', '找不到该有效邀请码。');
        await recordAdminAudit(db, 'invite.revoke', updated.code_hint ?? id);
        res.json({ok: true, revoked_at: updated.revoked_at});
    });
}
