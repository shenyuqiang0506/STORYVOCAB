import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {isTargetWord, normalizeWord} from '../shared/cloze.mjs';
import {badInput, HttpError} from './errors.mjs';

export const tokenPage = 'https://open.maimemo.com/open/api/v1/tokens/openapi';
export const todayPath = '/api/v1/memo/study/get_today_items';
const progressPath = '/api/v1/memo/study/get_study_progress';
const recordsPath = '/api/v1/memo/study/query_study_records';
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

export async function maimemoRequest(token, path, {method = 'GET', body, write = false} = {}) {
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
                throw new HttpError(502, 'maimemo_invalid_response', '暂时无法读取墨墨数据，请稍后重试。');
            }
        }
        const status = response.status;
        const wait = retryDelay(response.headers.get('retry-after'), 350 * (attempt + 1));
        await response.body?.cancel().catch(() => {});
        if (!write && attempt < 2 && (status === 429 || status >= 500) && wait <= 3000) {
            await delay(wait);
            continue;
        }
        if (status === 401) throw new HttpError(status, 'maimemo_credentials', '墨墨身份验证失败，请在账号页重新连接墨墨。');
        if (status === 403) throw new HttpError(status, 'maimemo_credentials', '墨墨权限不足，请检查当前账号是否已授权此操作。');
        if (status === 429) throw new HttpError(429, 'maimemo_rate_limit', '墨墨请求达到频率上限，请稍后刷新。');
        if (write && (status === 408 || status >= 500)) {
            throw new HttpError(502, 'maimemo_unreachable', '墨墨没有确认写入结果，请先核对。');
        }
        if (write) throw new HttpError(422, 'maimemo_rejected', '墨墨未接受本次操作。');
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

export function feedbackValue(value) {
    return value === 'STUDY_RESPONSE_UNSPECIFIED' ? null : value ?? null;
}

export async function readToday(token, mode, spellings) {
    const response = mode === 'fixture' ? {today_items: studyFixture} :
        await maimemoRequest(token, todayPath, {method: 'POST', body: {limit: 1000, spellings}});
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
            first_response: feedbackValue(item.first_response), is_new: item.is_new, is_finished: item.is_finished,
        });
    }
    return {
        items: [...items.values()].sort((a, b) => a.order - b.order),
        possibly_incomplete: todayItems.length === 1000
    };
}

const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
const invalidStudyData = () => new HttpError(502, 'maimemo_invalid_response', '墨墨学习数据格式异常，请稍后重试。');

export async function readProgress(token, mode) {
    const data = mode === 'fixture' ? {progress: {
        finished: studyFixture.filter(item => item.is_finished).length, total: studyFixture.length, study_time: 114514
    }} : await maimemoRequest(token, progressPath, {method: 'POST', body: {}});
    const {finished, total, study_time} = data?.progress ?? {};
    if (![finished, total, study_time].every(nonnegative)) throw invalidStudyData();
    // An uninitialized app can return a zero or outdated daily target.
    return {finished, total: total > 0 && total >= finished ? total : null, study_time_ms: study_time};
}

export function studySpellings(values) {
    if (!Array.isArray(values) || !values.length || values.length > 1000 ||
        values.some(word => typeof word !== 'string' || word.length > 60 || !isTargetWord(word.trim()))) {
        throw badInput('请提供 1–1000 个英文单词，每词最多 60 个字符。');
    }
    return [...new Set(values.map(normalizeWord))];
}

const dateFormat = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Shanghai'});
function recordDate(value) {
    if (value == null) return null;
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d(?:T.*(?:Z|[+-]\d\d:\d\d))?$/.test(value) ||
        !Number.isFinite(Date.parse(value)) || new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10)) {
        throw invalidStudyData();
    }
    return dateFormat.format(new Date(value));
}

function fixtureRecords(words) {
    const day = offset => new Date(Date.now() + offset * 86400000).toISOString();
    return studyFixture.filter(item => words.has(item.voc_spelling)).map(item => ({
        ...item, add_date: day(-7), study_count: item.is_new ? 0 : 4,
        first_study_date: item.is_new ? null : day(-6), last_study_date: item.is_new ? null : day(0),
        last_response: item.first_response, next_study_date: day(item.is_new ? 0 : 1)
    }));
}

export async function readStudyRecords(token, mode, spellings) {
    const words = new Set(spellings);
    const data = mode === 'fixture' ? {records: fixtureRecords(words)} :
        await maimemoRequest(token, recordsPath, {method: 'POST', body: {spellings, limit: 1000}});
    if (!Array.isArray(data?.records) || data.records.length > 1000) throw invalidStudyData();
    return data.records.map(item => {
        if (typeof item?.voc_spelling !== 'string' || !words.has(normalizeWord(item.voc_spelling)) ||
            !nonnegative(item.study_count) || !item.add_date ||
            (item.last_response != null && typeof item.last_response !== 'string')) throw invalidStudyData();
        return {
            spelling: normalizeWord(item.voc_spelling), study_count: item.study_count,
            add_date: recordDate(item.add_date), first_study_date: recordDate(item.first_study_date),
            last_study_date: recordDate(item.last_study_date), next_study_date: recordDate(item.next_study_date),
            last_response: feedbackValue(item.last_response)
        };
    });
}

// A missing record is not evidence that a word has never been studied.
export async function readWordStatuses(token, mode, values) {
    const spellings = studySpellings(values).sort();
    const records = await readStudyRecords(token, mode, spellings);
    // A just-added word can already have study_count=1 before the first answer.
    const pending = records.filter(r => r.study_count === 1 && !r.last_response &&
        r.first_study_date === r.add_date && r.last_study_date === r.add_date);
    const today = new Map();
    if (pending.length) {
        const {items} = await readToday(token, mode, pending.map(r => r.spelling));
        for (const item of items) today.set(normalizeWord(item.spelling), item);
    }
    const states = new Map();
    for (const record of records) {
        let status = record.study_count > 0 ? 'learned' :
            record.first_study_date || record.last_study_date || record.last_response ? 'unknown' : 'unlearned';
        if (pending.includes(record)) {
            const item = today.get(record.spelling);
            if (!item) status = 'unknown';
            else if (item.is_new && !item.is_finished && !item.first_response) status = 'unlearned';
        }
        const previous = states.get(record.spelling);
        states.set(record.spelling, previous && previous !== status ? 'unknown' : status);
    }
    return {source: mode, items: spellings.map(spelling => ({spelling, status: states.get(spelling) ?? 'unknown'}))};
}
