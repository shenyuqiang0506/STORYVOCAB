import {HttpError} from './errors.mjs';
import {reserveModelTokens} from './quotas.mjs';

const usageKeys = ['prompt_tokens', 'completion_tokens', 'total_tokens'];

function reportedUsage(raw) {
    const usage = {};
    for (const key of usageKeys) {
        if (Number.isSafeInteger(raw?.[key]) && raw[key] >= 0) usage[key] = raw[key];
    }
    const valid = value => Number.isSafeInteger(value) && value >= 0;
    let hit = raw?.prompt_cache_hit_tokens ?? raw?.prompt_tokens_details?.cached_tokens;
    let miss = raw?.prompt_cache_miss_tokens;
    if (valid(hit) && valid(miss) && valid(hit + miss)) usage.prompt_tokens ??= hit + miss;
    if (usage.prompt_tokens !== undefined) {
        if (hit == null && valid(miss)) hit = usage.prompt_tokens - miss;
        if (miss == null && valid(hit)) miss = usage.prompt_tokens - hit;
        if (valid(hit) && valid(miss) && hit + miss === usage.prompt_tokens) {
            usage.prompt_cache_hit_tokens = hit;
            usage.prompt_cache_miss_tokens = miss;
        }
    }
    if (usage.total_tokens === undefined) {
        if (usage.prompt_tokens === undefined || usage.completion_tokens === undefined) return;
        usage.total_tokens = usage.prompt_tokens + usage.completion_tokens;
    }
    return usage;
}

export function addUsage(total, usage) {
    if (!usage) return total;
    const sum = {...total};
    for (const [key, value] of Object.entries(usage)) sum[key] = (sum[key] ?? 0) + value;
    return sum;
}

export function checkGeneration(signal) {
    if (!signal?.aborted) return;
    if (signal.reason?.name === 'TimeoutError') {
        throw new HttpError(504, 'model_timeout', '生成超时，请稍后重试或减少目标词。');
    }
    throw new HttpError(409, 'generation_cancelled', '已取消本次生成。');
}

export async function requestModel(model, options, messages, request, {db, signal, readingId} = {}, timeout = 45_000) {
    const {AI_API_KEY: key, AI_BASE_URL: base} = process.env;
    checkGeneration(signal);
    const settle = db && await reserveModelTokens(db, model, messages, options.max_tokens, new Date(), readingId);
    const single = AbortSignal.timeout(timeout);
    const combined = signal ? AbortSignal.any([signal, single]) : single;
    let usage;
    let dispatched = false;
    let failure = 'network';
    const started = performance.now();
    try {
        checkGeneration(combined);
        dispatched = true;
        const response = await request(`${base.replace(/\/$/, '')}/chat/completions`, {
            method: 'POST', redirect: 'error', signal: combined,
            headers: {Authorization: `Bearer ${key}`, 'Content-Type': 'application/json'},
            body: JSON.stringify({model, ...options, response_format: {type: 'json_object'}, messages})
        });
        failure = response.status === 429 ? 'rate_limited' : response.status >= 500 ? 'provider' :
            !response.ok ? 'rejected' : 'invalid_response';
        // Read the body while the same deadline is active. Even invalid completions can report usage.
        const result = await response.json().catch(error => {
            if (error instanceof SyntaxError) return null;
            throw error;
        });
        usage = reportedUsage(result?.usage);
        checkGeneration(combined);
        if (!response.ok) throw new HttpError(502, 'model_unavailable', '这次生成未能完成，请稍后重试。');
        const choice = result?.choices?.[0];
        if (choice?.finish_reason === 'length') failure = 'truncated';
        else if (typeof choice?.message?.content === 'string') {
            try {
                JSON.parse(choice.message.content);
                failure = null;
            } catch {
                // The caller still decides whether to retry a malformed response.
            }
        }
        return {choices: result?.choices, usage};
    } catch (error) {
        checkGeneration(combined);
        if (error instanceof HttpError) throw error;
        throw new HttpError(502, 'model_unavailable', '暂时无法连接 AI 服务，请稍后重试。');
    } finally {
        if (combined.aborted) failure = combined.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled';
        await settle?.(usage, dispatched, {ms: Math.round(performance.now() - started), failure});
    }
}
