import {HttpError} from './errors.mjs';
import {hash} from './maimemo.mjs';
import {getSiteSettings} from './site-settings.mjs';
import {studyDate} from './study.mjs';

const defaultLimits = {generation: 20, translation: 60};
const labels = {generation: 'AI 生成', translation: '逐句补译'};
const day = 86_400_000;

async function reserveBucket(quotas, _id, max, expiresAt) {
    try {
        const update = await quotas.updateOne({_id, used: {$lt: max}}, {
            $inc: {used: 1},
            $setOnInsert: {expires_at: expiresAt}
        }, {upsert: true});
        if (update.matchedCount || update.upsertedCount) return true;
    } catch (error) {
        if (error.code !== 11000) throw error;
        const update = await quotas.updateOne({_id, used: {$lt: max}}, {$inc: {used: 1}});
        if (update.matchedCount) return true;
    }
    return false;
}

export function quotaBucketId(userId, action, bucket) {
    return hash(JSON.stringify([userId, action, bucket]));
}

export async function getUserDailyQuotaUsed(db, userId, action = 'generation', now = new Date()) {
    const bucket = studyDate(now);
    const doc = await db.collection('daily_quotas').findOne({_id: quotaBucketId(userId, action, bucket)});
    return doc?.used ?? 0;
}

export async function resetUserDailyQuota(db, userId, action = 'generation', now = new Date()) {
    const bucket = studyDate(now);
    await db.collection('daily_quotas').deleteOne({_id: quotaBucketId(userId, action, bucket)});
}

export async function recordGlobalTokens(db, tokens, now = new Date()) {
    if (!Number.isSafeInteger(tokens) || tokens <= 0) return;
    const bucket = studyDate(now);
    const expiresAt = new Date(Date.parse(bucket + 'T16:00:00Z') + day);
    const _id = quotaBucketId('__site_global_tokens__', 'tokens', bucket);
    await db.collection('daily_quotas').updateOne({_id}, {
        $inc: {used: tokens},
        $setOnInsert: {expires_at: expiresAt}
    }, {upsert: true});
}

export async function reserveDailyQuota(db, userId, action, now = new Date()) {
    const bucket = studyDate(now);
    const expiresAt = new Date(Date.parse(bucket + 'T16:00:00Z') + day);
    const quotas = db.collection('daily_quotas');
    const settings = await getSiteSettings(db);

    if (settings.ai_paused) {
        throw new HttpError(503, 'ai_paused', '当前站点已临时暂停 AI 服务，仍可粘贴短文导入并继续练习。');
    }

    let userMax = defaultLimits[action] ?? 20;
    if (action === 'generation') {
        userMax = settings.daily_user_ai_limit;
        const user = await db.collection('users').findOne({_id: userId}, {projection: {daily_generation_limit: 1}});
        if (Number.isSafeInteger(user?.daily_generation_limit) && user.daily_generation_limit >= 0) {
            userMax = user.daily_generation_limit;
        }
    }

    if (userMax <= 0) {
        throw new HttpError(429, 'daily_quota_reached', `当前账号的${labels[action] ?? 'AI'}额度为 0 次。`);
    }

    if (action === 'generation' && settings.daily_global_token_limit > 0) {
        const tokenDoc = await quotas.findOne({_id: quotaBucketId('__site_global_tokens__', 'tokens', bucket)});
        if ((tokenDoc?.used ?? 0) >= settings.daily_global_token_limit) {
            throw new HttpError(429, 'global_quota_reached', '今日全站 AI Token 额度已达上限，请明日再试或粘贴短文练习。');
        }
    }

    const userBucketId = quotaBucketId(userId, action, bucket);
    if (!(await reserveBucket(quotas, userBucketId, userMax, expiresAt))) {
        const label = labels[action] ?? 'AI 调用';
        throw new HttpError(429, 'daily_quota_reached', `今日${label}已达 ${userMax} 次，额度在北京时间零点重置。`);
    }

    if (action === 'generation' && settings.daily_global_ai_limit > 0) {
        const globalBucketId = quotaBucketId('__site_global__', 'generation', bucket);
        if (!(await reserveBucket(quotas, globalBucketId, settings.daily_global_ai_limit, expiresAt))) {
            await quotas.updateOne({_id: userBucketId, used: {$gt: 0}}, {$inc: {used: -1}});
            throw new HttpError(429, 'global_quota_reached', '今日全站 AI 生成次数已达上限，请明日再试或粘贴短文练习。');
        }
    }
}
