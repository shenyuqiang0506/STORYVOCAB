import {randomUUID} from 'node:crypto';
import {billingCounts} from './deepseek-pricing.mjs';
import {HttpError} from './errors.mjs';
import {hash} from './maimemo.mjs';
import {getSiteSettings} from './site-settings.mjs';
import {studyDate} from './study.mjs';

const day = 86_400_000;
const retryWindow = 5 * 60_000;
const reservationLifetime = 180_000;
const activeReservations = new Set();
const paused = () => new HttpError(503, 'ai_paused', '当前站点已临时暂停 AI 服务，仍可粘贴短文导入并继续练习。');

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

function settleBucket(quotas, _id, id, success) {
    const field = 'pending.' + id;
    return quotas.updateOne({_id, [field]: {$exists: true}}, {
        $unset: {[field]: ''}, ...(!success && {$inc: {used: -1}})
    });
}

async function hasReceipt(db, id) {
    const options = {projection: {_id: 1}};
    return Boolean(await db.collection('generations').findOne({quota_receipts: id}, options) ||
        await db.collection('reading_articles').findOne({quota_receipts: id}, options));
}

// A receipt is written atomically with the story or translation. If the process
// stopped between that write and settlement, keep the charge on both buckets.
export async function recoverDailyQuotas(db, now = new Date()) {
    const quotas = db.collection('daily_quotas');
    const unresolved = new Map();
    for await (const {_id, pending} of quotas.find({pending: {$gt: {}}}, {projection: {pending: 1}})) {
        for (const [id, until] of Object.entries(pending)) {
            // Older reservations only stored true and had no receipt.
            if (activeReservations.has(id) || (until !== true && !(until instanceof Date && until <= now))) continue;
            if (!unresolved.has(id)) unresolved.set(id, []);
            unresolved.get(id).push(_id);
        }
    }
    for (const [id, buckets] of unresolved) {
        const saved = await hasReceipt(db, id);
        for (const bucket of buckets) await settleBucket(quotas, bucket, id, saved);
    }
}

// Only the owner of a reservation can settle it, even after a quota reset or midnight.
export async function reserveDailyQuota(db, userId, action, now = new Date(), id = randomUUID()) {
    const bucket = studyDate(now);
    const expiresAt = new Date(Date.parse(bucket + 'T16:00:00Z') + day);
    const quotas = db.collection('daily_quotas');
    const settings = await getSiteSettings(db);
    if (settings.ai_paused) throw paused();

    let userMax = 60;
    if (action === 'generation') {
        userMax = settings.daily_user_ai_limit;
        const user = await db.collection('users').findOne({_id: userId}, {projection: {daily_generation_limit: 1}});
        if (Number.isSafeInteger(user?.daily_generation_limit) && user.daily_generation_limit >= 0) {
            userMax = user.daily_generation_limit;
        }
    }

    const until = new Date(now.getTime() + reservationLifetime);
    const held = [];
    async function reserve(_id, max, error) {
        if (max <= 0) throw error;
        const filter = {_id, used: {$lt: max}};
        const update = {$inc: {used: 1}, $set: {['pending.' + id]: until}, $setOnInsert: {expires_at: expiresAt}};
        try {
            await quotas.updateOne(filter, update, {upsert: true});
        } catch (e) {
            if (e.code !== 11000) throw e;
            if (!(await quotas.updateOne(filter, update)).matchedCount) throw error;
        }
        held.push(_id);
    }

    // Successful requests and unrelated concurrent reservations do not consume retries.
    const window = Math.floor(now.getTime() / retryWindow);
    const rateId = quotaBucketId(userId, 'ai-retries', window);
    if (await quotas.findOne({_id: rateId, used: {$gte: 12}}, {projection: {_id: 1}})) {
        throw new HttpError(429, 'ai_retry_limit', '短时间内失败或取消的 AI 请求过多，请 5 分钟后再试。');
    }
    async function settle(success, attempted) {
        const [user] = await Promise.all(held.map(_id => settleBucket(quotas, _id, id, success)));
        if (!success && attempted && user?.modifiedCount) {
            await quotas.updateOne({_id: rateId}, {
                $inc: {used: 1}, $setOnInsert: {expires_at: new Date((window + 1) * retryWindow)}
            }, {upsert: true});
        }
    }

    try {
        const label = action === 'generation' ? 'AI 生成' : action === 'reading' ? '外刊加工' : '逐句补译';
        await reserve(quotaBucketId(userId, action, bucket), userMax,
            new HttpError(429, 'daily_quota_reached', `今日${label}已达 ${userMax} 次，额度在北京时间零点重置。`));
        if (action === 'generation' || action === 'reading') {
            await reserve(quotaBucketId('__site_global__', 'generation', bucket),
                settings.daily_global_ai_limit || Number.MAX_SAFE_INTEGER,
                new HttpError(429, 'global_quota_reached', '今日全站 AI 生成次数已达上限，请明日再试或粘贴短文练习。'));
        }
    } catch (error) {
        await settle(false, false);
        throw error;
    }
    return {commit: () => settle(true, true), release: (attempted = true) => settle(false, attempted)};
}

export async function withQuota(db, userId, action, work) {
    const id = randomUUID();
    let ticket;
    const reserve = async () => {
        ticket = await reserveDailyQuota(db, userId, action, new Date(), id);
    };
    let result;
    activeReservations.add(id);
    try {
        result = await work(reserve, id);
    } catch (error) {
        // A write can have succeeded even if its acknowledgement was lost.
        if (ticket && await hasReceipt(db, id)) await ticket.commit();
        else await ticket?.release(error.code !== 'global_quota_reached' && error.code !== 'ai_paused');
        throw error;
    } finally {
        activeReservations.delete(id);
    }
    // A saved result must never be refunded because of a cleanup or response error.
    await ticket?.commit();
    return result;
}

// Per-call cost is independent of whether a story is valid, saved or later deleted.
// Keep daily model totals and reading-specific usage, never prompts, credentials or user identifiers.
export async function reserveModelTokens(db, model, messages, maxTokens, now = new Date(), readingId) {
    const settings = await getSiteSettings(db);
    if (settings.ai_paused) throw paused();
    const limit = settings.daily_global_token_limit;
    const bucket = studyDate(now);
    const _id = quotaBucketId('__site_global_tokens__', 'tokens', bucket);
    const quotas = db.collection('daily_quotas');
    const ticket = randomUUID();
    const prefix = 'models.' + hash(model);
    // Allow for UTF-8 prompt bytes and chat framing as well as the output ceiling.
    const budget = Buffer.byteLength(JSON.stringify(messages)) + 128 + maxTokens;
    const holds = {$filter: {input: {$ifNull: ['$holds', []]}, as: 'h', cond: {$gt: ['$$h.until', now]}}};
    const available = {$lte: [{$add: [{$ifNull: ['$used', 0]}, {$sum: {$map: {
        input: holds, as: 'h', in: '$$h.amount'
    }}}, budget]}, limit]};
    await quotas.updateOne({_id}, {$setOnInsert: {used: 0}}, {upsert: true});
    const reserved = await quotas.updateOne({_id, ...(limit && {$expr: available})}, [
        {$set: {holds: {$concatArrays: [holds, [{ticket, amount: budget, until: new Date(now.getTime() + 150_000)}]]}}}
    ]);
    if (!reserved.matchedCount) {
        throw new HttpError(429, 'global_quota_reached', '今日全站剩余 AI 额度不足，请稍后再试或粘贴短文练习。');
    }
    return async (usage, dispatched = true, timing) => {
        if (!dispatched) {
            await quotas.updateOne({_id}, {$pull: {holds: {ticket}}});
            return;
        }
        const counts = {[prefix + '.calls']: 1, used: usage?.total_tokens ?? 0,
            ...billingCounts(prefix, model, usage, now)};
        for (const [field, value] of Object.entries(usage ?? {})) counts[prefix + '.' + field] = value;
        if (usage) {
            counts[prefix + '.reported'] = 1;
            if (usage.prompt_tokens == null || usage.completion_tokens == null) counts[prefix + '.incomplete'] = 1;
        }
        if (timing) {
            counts[prefix + '.measured'] = 1;
            counts[prefix + '.duration_ms'] = timing.ms;
            if (timing.failure) counts[prefix + '.failures.' + timing.failure] = 1;
        }
        // Preserve this small aggregate for the historical dashboard. Existing daily
        // counters from before the upgrade still contribute to the admission limit.
        await quotas.updateOne({_id, 'holds.ticket': ticket}, {
            $pull: {holds: {ticket}}, $inc: counts, $unset: {expires_at: ''},
            $set: {usage_day: now, [prefix + '.model']: model},
            // One settlement, one entry even when the response later fails editorial validation.
            ...(readingId && {$push: {reading_calls: {article: readingId, model, at: now, usage: usage ?? null}}})
        });
    };
}
