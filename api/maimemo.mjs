import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {HttpError} from './errors.mjs';

export const tokenPage = 'https://open.maimemo.com/open/api/v1/tokens/openapi';
export const todayPath = '/api/v1/memo/study/get_today_items';
export const hash = value => createHash('sha256').update(value).digest('hex');

export function markjiGrammarVersion() {
    const value = process.env.MARKJI_GRAMMAR_VERSION ?? '';
    const version = Number(value);
    return process.env.MARKJI_WRITE_ENABLED === 'true' && /^-?\d+$/.test(value) && Number.isSafeInteger(version) ? version : null;
}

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

async function reserveRequest(token, path) {
    const now = new Date();
    const _id = hash(token);
    const markji = path.startsWith('/api/v1/markji/');
    const recent = (duration, categoryOnly = false) => ({
        $filter: {
            input: '$requests', as: 'request', cond: {
                $and: [
                    {$gt: ['$$request.at', new Date(now.getTime() - duration)]},
                    ...(categoryOnly ? [{$eq: ['$$request.markji', markji]}] : []),
                ]
            }
        }
    });
    const windows = [[10_000, 20], [60_000, 40], [fiveHours, markji ? 8000 : 2000, true]];
    const expires_at = new Date(now.getTime() + fiveHours);
    await rateStore.updateOne({_id}, {$setOnInsert: {requests: [], expires_at}}, {upsert: true});
    const reservation = await rateStore.updateOne({
        _id, $expr: {
            $and: windows.map(([duration, limit, categoryOnly]) =>
                ({$lt: [{$size: recent(duration, categoryOnly)}, limit]}))
        }
    }, [{
        $set: {
            requests: {$concatArrays: [recent(fiveHours), [{at: now, markji}]]}, expires_at,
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

async function markjiErrorCode(response) {
    const reader = response.body?.getReader();
    if (!reader) return;
    const decoder = new TextDecoder();
    let json = '';
    let bytes = 0;
    try {
        for (;;) {
            const {done, value} = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > 8192) return;
            json += decoder.decode(value, {stream: true});
        }
        const code = JSON.parse(json + decoder.decode())?.errors?.[0]?.code;
        // Do not surface upstream messages or metadata, which may contain user content.
        if (typeof code === 'string' && /^[a-z][a-z0-9_]{1,63}$/.test(code)) return code;
    } catch {
        // The status still carries enough information if the response body is not usable.
    } finally {
        await reader.cancel().catch(() => {});
    }
}

export async function maimemoRequest(token, path, {method = 'GET', body, write = false} = {}) {
    const base = (process.env.MAIMEMO_BASE_URL || 'https://open.maimemo.com/open').replace(/\/$/, '');
    for (let attempt = 0; attempt < (write ? 1 : 3); attempt++) {
        await reserveRequest(token, path);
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
            if (!write && attempt < 2) {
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
                throw new HttpError(502, 'maimemo_invalid_response', '墨墨返回的数据格式无法识别。');
            }
        }
        const status = response.status;
        const wait = retryDelay(response.headers.get('retry-after'), 350 * (attempt + 1));
        const readMarkjiError = write && path.startsWith('/api/v1/markji/') && status >= 400 && status < 500;
        const upstreamCode = readMarkjiError ? await markjiErrorCode(response) : undefined;
        if (!readMarkjiError) await response.body?.cancel().catch(() => {});
        if (!write && attempt < 2 && (status === 429 || status >= 500) && wait <= 3000) {
            await delay(wait);
            continue;
        }
        if (status === 401 || status === 403) {
            throw new HttpError(status, 'maimemo_credentials', '墨墨 Token 已失效，或当前账号没有接口权限。');
        }
        if (status === 429) throw new HttpError(429, 'maimemo_rate_limit', '墨墨请求达到频率上限，请稍后刷新。');
        const localStatus = status >= 500 ? 502 : 422;
        if (path.startsWith('/api/v1/markji/')) {
            const operation = write ? '建卡' : '读取记忆卡数据';
            const uncertain = status >= 500 || (write && [408, 409].includes(status));
            throw new HttpError(localStatus, uncertain ? 'markji_upstream' : 'markji_rejected',
                `墨墨记忆卡${operation}失败（HTTP ${status}${upstreamCode ? `，${upstreamCode}` : ''}）。${uncertain ? '请稍后查看任务状态。' : '请检查目标章节、写入权限和卡片内容。'}`);
        }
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
        throw new HttpError(502, 'maimemo_invalid_response', '墨墨今日词汇的格式与接口文档不符。');
    }
    const items = new Map();
    for (const item of todayItems) {
        if (!item || typeof item.voc_id !== 'string' || !item.voc_id || typeof item.voc_spelling !== 'string' ||
            !Number.isInteger(item.order) || typeof item.is_new !== 'boolean' || typeof item.is_finished !== 'boolean' ||
            (item.first_response != null && typeof item.first_response !== 'string')) {
            throw new HttpError(502, 'maimemo_invalid_response', '墨墨今日词汇的格式与接口文档不符。');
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
