import {HttpError, badInput} from './errors.mjs';
import {hash} from './maimemo.mjs';

const registrationModes = new Set(['open', 'invite', 'closed']);

function envPositiveInt(name, fallback) {
    const raw = process.env[name]?.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    return Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

export function defaultSiteSettings() {
    const envMode = process.env.REGISTRATION_MODE?.trim().toLowerCase();
    return {
        registration_mode: registrationModes.has(envMode) ? envMode : 'open',
        daily_user_ai_limit: envPositiveInt('DAILY_USER_AI_LIMIT', 20) || 20,
        daily_global_ai_limit: envPositiveInt('DAILY_GLOBAL_AI_LIMIT', 0),
        daily_global_token_limit: envPositiveInt('DAILY_GLOBAL_TOKEN_LIMIT', 0),
        ai_paused: process.env.AI_PAUSED === 'true',
        announcement: '',
        announcement_expires_at: null,
    };
}

export async function getSiteSettings(db) {
    const defaults = defaultSiteSettings();
    if (!db) return defaults;
    const stored = await db.collection('site_settings').findOne({_id: 'default'});
    if (!stored) return defaults;
    const mode = registrationModes.has(stored.registration_mode) ? stored.registration_mode : defaults.registration_mode;
    const userLimit = Number.isSafeInteger(stored.daily_user_ai_limit) && stored.daily_user_ai_limit >= 1
        ? stored.daily_user_ai_limit : defaults.daily_user_ai_limit;
    const globalLimit = Number.isSafeInteger(stored.daily_global_ai_limit) && stored.daily_global_ai_limit >= 0
        ? stored.daily_global_ai_limit : defaults.daily_global_ai_limit;
    const globalTokenLimit = Number.isSafeInteger(stored.daily_global_token_limit) && stored.daily_global_token_limit >= 0
        ? stored.daily_global_token_limit : defaults.daily_global_token_limit;
    const expiresAt = stored.announcement_expires_at instanceof Date ? stored.announcement_expires_at : null;
    const activeAnnouncement = typeof stored.announcement === 'string' && stored.announcement.trim() &&
        (!expiresAt || expiresAt > new Date()) ? stored.announcement.trim() : '';
    return {
        registration_mode: mode,
        daily_user_ai_limit: userLimit,
        daily_global_ai_limit: globalLimit,
        daily_global_token_limit: globalTokenLimit,
        ai_paused: typeof stored.ai_paused === 'boolean' ? stored.ai_paused : defaults.ai_paused,
        announcement: activeAnnouncement,
        raw_announcement: typeof stored.announcement === 'string' ? stored.announcement : '',
        announcement_expires_at: expiresAt,
    };
}

export function normalizeInviteCode(code) {
    return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

export async function consumeRegistrationAllowance(db, inviteCode, now = new Date()) {
    const settings = await getSiteSettings(db);
    if (settings.registration_mode === 'closed') {
        throw new HttpError(403, 'registration_closed', '当前站点已关闭新用户注册。');
    }
    if (settings.registration_mode !== 'invite') return null;

    const normalized = normalizeInviteCode(inviteCode);
    if (!normalized || normalized.length > 64) {
        throw badInput('当前站点仅限邀请码注册，请输入有效邀请码。');
    }

    const envInvite = normalizeInviteCode(process.env.REGISTRATION_INVITE_CODE);
    if (envInvite && normalized === envInvite) {
        return {type: 'env'};
    }

    const codeHash = hash(`invite:${normalized}`);
    const consumed = await db.collection('invite_codes').findOneAndUpdate({
        code_hash: codeHash,
        revoked_at: null,
        $and: [
            {$or: [{expires_at: null}, {expires_at: {$exists: false}}, {expires_at: {$gt: now}}]},
            {$expr: {$lt: ['$used_count', '$max_uses']}}
        ]
    }, {
        $inc: {used_count: 1},
        $set: {last_used_at: now}
    }, {returnDocument: 'after'});

    if (!consumed) {
        throw new HttpError(403, 'invalid_invite_code', '邀请码无效、已过期或已达使用上限。');
    }
    return {type: 'db', id: consumed._id};
}

export async function rollbackInviteConsumption(db, token) {
    if (token?.type === 'db' && token.id) {
        await db.collection('invite_codes').updateOne({_id: token.id, used_count: {$gt: 0}}, {$inc: {used_count: -1}});
    }
}
