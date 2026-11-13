import {HttpError} from './errors.mjs';
import {hash} from './maimemo.mjs';
import {studyDate} from './study.mjs';

const limits = {generation: 20, markji: 10};
const day = 86_400_000;

export async function reserveDailyQuota(db, userId, action, now = new Date()) {
    const bucket = studyDate(now);
    const max = limits[action];
    const quotas = db.collection('daily_quotas');
    const _id = hash(JSON.stringify([userId, action, bucket]));
    try {
        const update = await quotas.updateOne({_id, used: {$lt: max}}, {
            $inc: {used: 1},
            $setOnInsert: {expires_at: new Date(Date.parse(bucket + 'T16:00:00Z') + day)}
        }, {upsert: true});
        if (update.matchedCount || update.upsertedCount) return;
    } catch (error) {
        if (error.code !== 11000) throw error;
        // A simultaneous first request may have created the bucket.
        const update = await quotas.updateOne({_id, used: {$lt: max}}, {$inc: {used: 1}});
        if (update.matchedCount) return;
    }
    const label = action === 'generation' ? 'AI 生成' : 'Markji 写卡';
    throw new HttpError(429, 'daily_quota_reached', `今日${label}已达 ${max} 次，额度在北京时间零点重置。`);
}
