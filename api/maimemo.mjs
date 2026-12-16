import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {HttpError} from './errors.mjs';

export const tokenPage = 'https://open.maimemo.com/open/api/v1/tokens/openapi';
export const todayPath = '/api/v1/memo/study/get_today_items';
export const hash = value => createHash('sha256').update(value).digest('hex');

export const feedbackNames = {
    FORGET: '忘记',
    VAGUE: '模糊',
    FAMILIAR: '认识',
    WELL_FAMILIAR: '熟知',
    CANCEL_WELL_FAMILIAR: '取消熟知',
};

const fiveHours = 5 * 60 * 60 * 1000;
let rateStore;

export function configureMaimemo(db) {
    rateStore = db.collection('upstream_rates');
}

async function reserveRequest(token) {
    const now = new Date();
    const _id = hash(token);
    const recent = duration => ({
        $filter: {
            input: '$requests', as: 'request', cond: {$gt: ['$$request.at', new Date(now.getTime() - duration)]}
        }
    });
    const windows = [[10_000, 20], [60_000, 40], [fiveHours, 2000]];
    const expires_at = new Date(now.getTime() + fiveHours);
    await rateStore.updateOne({_id}, {$setOnInsert: {requests: [], expires_at}}, {upsert: true});
    const reservation = await rateStore.updateOne({
        _id, $expr: {
            $and: windows.map(([duration, limit]) => ({$lt: [{$size: recent(duration)}, limit]}))
        }
    }, [{
        $set: {
            requests: {$concatArrays: [recent(fiveHours), [{at: now}]]}, expires_at,
        }
    }]);
    if (!reservation.matchedCount) {
        throw new HttpError(429, 'maimemo_rate_limit', '墨墨请求达到频率上限，请稍后刷新。');
    }
}

function retryDelay(value, fallback) {
    if (!value) return fallback;
    const seconds = Number(value);
    const milliseconds = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now();
    return Number.isFinite(milliseconds) ? Math.max(0, milliseconds) : fallback;
}

export async function maimemoRequest(token, path, {method = 'GET', body} = {}) {
    const base = (process.env.MAIMEMO_BASE_URL || 'https://open.maimemo.com/open').replace(/\/$/, '');
    for (let attempt = 0; attempt < 3; attempt++) {
        await reserveRequest(token);
        let response;
        try {
            response = await fetch(base + path, {
                method,
                redirect: 'error',
                signal: AbortSignal.timeout(8000),
                headers: {
                    Accept: 'application/json',
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: body === undefined ? undefined : JSON.stringify(body),
            });
        } catch {
            if (attempt < 2) {
                await delay(350 * (attempt + 1));
                continue;
            }
            throw new HttpError(502, 'maimemo_unreachable', '暂时无法连接墨墨，请稍后重试。');
        }

        if (response.ok) {
            try {
                const payload = await response.json();
                return payload?.data ?? payload;
            } catch {
                throw new HttpError(502, 'maimemo_invalid_response', '暂时无法读取墨墨数据，请稍后重试。');
            }
        }
        const status = response.status;
        const wait = retryDelay(response.headers.get('retry-after'), 350 * (attempt + 1));
        await response.body?.cancel().catch(() => {});
        if (attempt < 2 && (status === 429 || status >= 500) && wait <= 3000) {
            await delay(wait);
            continue;
        }
        if (status === 401 || status === 403) {
            throw new HttpError(status, 'maimemo_credentials', '墨墨授权已失效或权限不足，请重新连接墨墨。');
        }
        if (status === 429) throw new HttpError(429, 'maimemo_rate_limit', '墨墨请求达到频率上限，请稍后刷新。');
        const localStatus = status >= 500 ? 502 : 422;
        throw new HttpError(localStatus, 'maimemo_error', '墨墨暂未完成请求。请确认 App 已开启自动同步并在今天打开过。');
    }
}

const studyFixture = [
    {voc_id: 'sample-art', voc_spelling: 'art', order: 1, first_response: 'FORGET', is_finished: true, is_new: false},
    {
        voc_id: 'sample-recall',
        voc_spelling: 'recall',
        order: 2,
        first_response: 'VAGUE',
        is_finished: true,
        is_new: false
    },
    {
        voc_id: 'sample-scene',
        voc_spelling: 'scene',
        order: 3,
        first_response: 'FAMILIAR',
        is_finished: true,
        is_new: false
    },
    {voc_id: 'sample-sketch', voc_spelling: 'sketch', order: 4, is_finished: false, is_new: true},
    {
        voc_id: 'sample-detail',
        voc_spelling: 'detail',
        order: 5,
        first_response: 'WELL_FAMILIAR',
        is_finished: true,
        is_new: false
    },
];

export async function readToday(token, mode) {
    const response = mode === 'fixture' ? {today_items: studyFixture} :
        await maimemoRequest(token, todayPath, {method: 'POST', body: {limit: 1000}});
    const todayItems = response?.today_items;
    if (!Array.isArray(todayItems) || todayItems.length > 1000) {
        throw new HttpError(502, 'maimemo_invalid_response', '暂时无法读取墨墨的今日词汇，请稍后重试。');
    }
    const items = new Map();
    for (const item of todayItems) {
        if (!item || typeof item.voc_id !== 'string' || !item.voc_id || typeof item.voc_spelling !== 'string' ||
            !Number.isInteger(item.order) || typeof item.is_new !== 'boolean' || typeof item.is_finished !== 'boolean' ||
            (item.first_response != null && typeof item.first_response !== 'string')) {
            throw new HttpError(502, 'maimemo_invalid_response', '暂时无法读取墨墨的今日词汇，请稍后重试。');
        }
        items.set(item.voc_id, {
            voc_id: item.voc_id, spelling: item.voc_spelling, order: item.order,
            first_response: item.first_response ?? null, is_new: item.is_new, is_finished: item.is_finished,
        });
    }
    return {
        items: [...items.values()].sort((a, b) => a.order - b.order),
        possibly_incomplete: todayItems.length === 1000
    };
}
