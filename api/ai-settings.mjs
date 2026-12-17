import {createMeter, microRate, officialEndpoint, tariffs, yuan} from './deepseek-pricing.mjs';
import {badInput} from './errors.mjs';
import {hash} from './maimemo.mjs';

const validName = name => typeof name === 'string' && /^[\w][\w.:+-]*(?:\/[\w][\w.:+-]*)*$/.test(name) && name.length <= 128;
const validPrice = value => typeof value === 'number' && value >= 0 && value <= 1_000_000 &&
    Number(value.toFixed(6)) === value;
const fields = ['model', 'thinking', 'fallback', 'prices', 'deepseek_rates'];

// Only server configuration determines the provider and the selectable names.
export function modelSettings(saved = {}) {
    const base = process.env.AI_BASE_URL?.trim() ?? '';
    const model = process.env.AI_MODEL?.trim() || '';
    const official = officialEndpoint(base);
    const thinking = official ? 'deepseek-v4-pro' : '';
    const names = (process.env.AI_ALLOWED_MODELS ?? '').split(/[\s,]+/);
    const allowed = [...new Set([model, thinking, ...names].filter(validName))];
    const current = saved.provider === hash(base) ? saved : {};
    const select = (key, fallback) => allowed.includes(current[key]) ? current[key] : fallback;
    return {
        allowed,
        model: select('model', model),
        thinking: current.thinking === '' ? '' : select('thinking', thinking),
        fallback: select('fallback', ''),
        prices: saved.prices ?? [],
        deepseek: official,
        deepseek_rates: saved.deepseek_rates ?? null,
        default_rates: tariffs,
    };
}

export async function loadModels(db) {
    const saved = db && await db.collection('site_settings').findOne({_id: 'ai'});
    return modelSettings(saved ?? {});
}

export function validateModels(body) {
    const {allowed} = modelSettings();
    if (!body || Object.keys(body).some(key => !fields.includes(key)) ||
        !(allowed.includes(body.model) || (!allowed.length && body.model === '')) ||
        ![body.thinking, body.fallback].every(name => name === '' || allowed.includes(name))) {
        throw badInput('只能选择服务器允许的模型。');
    }
    if (body.fallback && body.fallback === body.model) throw badInput('备用模型须与常规模型不同。');
    const seen = new Set();
    if (!Array.isArray(body.prices) || body.prices.length > 100) throw badInput('最多设置 100 个模型的单价。');
    const prices = body.prices.map(row => {
        if (!row || Object.keys(row).some(key => !['model', 'input', 'output'].includes(key)) ||
            !validName(row.model) || seen.has(row.model) || !validPrice(row.input) || !validPrice(row.output)) {
            throw badInput('请检查模型名称及单价。单价范围为 0–1000000，最多六位小数，模型不可重复。');
        }
        seen.add(row.model);
        return {model: row.model, input: row.input, output: row.output};
    });
    const overrides = body.deepseek_rates ?? null;
    if (overrides !== null) {
        if (!Array.isArray(overrides) || overrides.length !== tariffs.length) throw badInput('请填写完整的分时价格。');
        for (const [i, row] of overrides.entries()) {
            if (!row || row.model !== tariffs[i].model || row.period !== tariffs[i].period ||
                Object.keys(row).some(key => !['model', 'period', 'hit', 'miss', 'output'].includes(key)) ||
                ![row.hit, row.miss, row.output].every(validPrice) || row.hit > row.miss) {
                throw badInput('分时单价须为非负数，缓存命中价不能高于未命中价。');
            }
        }
    }
    return {model: body.model, thinking: body.thinking, fallback: body.fallback, prices, deepseek_rates: overrides,
        provider: hash(process.env.AI_BASE_URL?.trim() ?? '')};
}

// Sum integer millionths of a yuan per million tokens before converting to yuan.
export function usageSummary(prices, dates, settings = modelSettings()) {
    const meter = createMeter(settings, dates);
    const rates = new Map(prices.map(row => [row.model, {
        input: microRate(row.input), output: microRate(row.output)
    }]));
    const totals = new Map();
    const chartDays = new Set(dates);
    const recent = new Set(dates.slice(-7));
    const unpriced = new Set();
    const unknown = new Set();
    let incomplete = false;
    let measured = 0;
    let duration = 0;
    const failures = new Map();
    // A missing rate or token split is not a zero-price request.
    const cost = key => !totals.has(key) && unknown.has(key) ? null : yuan(totals.get(key) ?? 0n);
    function record(name, item, day) {
        const rate = rates.get(name);
        const input = Number.isSafeInteger(item.prompt_tokens) && item.prompt_tokens >= 0 ? item.prompt_tokens : 0;
        const output = Number.isSafeInteger(item.completion_tokens) && item.completion_tokens >= 0 ? item.completion_tokens : 0;
        const missing = Boolean(item.incomplete) || item.total_tokens > input + output ||
            item.calls > (item.reported ?? item.with_usage ?? 0);
        incomplete ||= missing;
        const keys = ['total', 'model:' + name];
        if (chartDays.has(day)) keys.push(day);
        if (recent.has(day)) keys.push('days_7');
        const flat = meter.measure(name, item, day, keys, input, output);
        const hasTokens = flat.input > 0 || flat.output > 0;
        if (!rate && hasTokens) unpriced.add(name);
        let amount = flat.amount;
        if (rate && hasTokens) {
            amount = (amount ?? 0n) + BigInt(flat.input) * rate.input + BigInt(flat.output) * rate.output;
        }
        for (const key of keys) {
            if (missing || (!rate && hasTokens)) unknown.add(key);
            if (amount !== null) totals.set(key, (totals.get(key) ?? 0n) + amount);
        }
        if (!recent.has(day)) return;
        measured += item.measured ?? 0;
        duration += item.duration_ms ?? 0;
        for (const [reason, count] of Object.entries(item.failures ?? {})) {
            failures.set(reason, (failures.get(reason) ?? 0) + count);
        }
    }
    return {
        cost, record, modelCost: name => cost('model:' + name),
        result() {
            return {
                deepseek_usage: meter.result(),
                costs: {today: cost(dates.at(-1)), days_7: cost('days_7'), total: cost('total'),
                    unpriced: [...unpriced], incomplete},
                requests_7d: {measured, avg_ms: measured ? Math.round(duration / measured) : null,
                    failures: Object.fromEntries(failures)}
            };
        }
    };
}
