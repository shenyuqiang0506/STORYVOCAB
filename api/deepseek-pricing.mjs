// CNY per million tokens. Verified 2026-12-17 against
// https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
export const tariffs = [
    {model: 'deepseek-flash', period: 'offpeak', hit: 0.02, miss: 1, output: 4},
    {model: 'deepseek-flash', period: 'peak', hit: 0.04, miss: 2, output: 8},
    {model: 'deepseek-v4-pro', period: 'offpeak', hit: 0.15, miss: 4.5, output: 13.5},
    {model: 'deepseek-v4-pro', period: 'peak', hit: 0.30, miss: 9, output: 27}
];

export function deepSeekModel(name) {
    if (['deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'].includes(name)) return 'deepseek-flash';
    return name === 'deepseek-v4-pro' ? name : null;
}

export function officialEndpoint(base = process.env.AI_BASE_URL) {
    return Boolean(base && URL.canParse(base) && new URL(base).origin === 'https://api.deepseek.com');
}

// State Council schedules 国办发明电〔2025〕7号 and 〔2026〕10号.
// Weekends always receive off-peak rates, even on a make-up workday.
const holidays = {
    2026: [[101, 103], [215, 223], [404, 406], [501, 505], [619, 621], [925, 927], [1001, 1007]],
    2027: [[101, 103], [205, 213], [403, 405], [501, 505], [609, 609], [915, 915], [1001, 1007]]
};
const beijing = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23'
});

export function chargingPeriod(now) {
    const {year, month, day, hour} = Object.fromEntries(beijing.formatToParts(now).map(p => [p.type, Number(p.value)]));
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    const date = month * 100 + day;
    const holiday = holidays[year]?.some(([start, end]) => start <= date && date <= end);
    const busyHour = (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18);
    const peak = busyHour && weekday >= 1 && weekday <= 5 && !holiday;
    return {period: peak ? 'peak' : 'offpeak', calendarKnown: Boolean(holidays[year])};
}

// Preserve the period and provider at reservation time. usage_day alone cannot
// distinguish morning and evening requests sharing the same quota document.
export function billingCounts(prefix, model, usage, now) {
    if (!deepSeekModel(model) || !usage) return {};
    const {period, calendarKnown} = chargingPeriod(now);
    const group = officialEndpoint() ? period : 'other';
    const key = prefix + '.billing.' + group + '.';
    const counts = {};
    const input = usage.prompt_tokens;
    const output = usage.completion_tokens;
    if (input != null) {
        counts[key + 'input'] = input;
        if (usage.prompt_cache_hit_tokens + usage.prompt_cache_miss_tokens === input) {
            counts[key + 'hit'] = usage.prompt_cache_hit_tokens;
            counts[key + 'miss'] = usage.prompt_cache_miss_tokens;
        }
    }
    if (output != null) counts[key + 'output'] = output;
    if (!calendarKnown && group !== 'other') counts[key + 'unknown_calendar'] = 1;
    return counts;
}

// Integer millionths of a yuan per million tokens. Keep all arithmetic integral
// until the dashboard serializes a complete day or time window.
export const microRate = price => BigInt(Math.round(price * 1e6));
export const yuan = amount => Number(amount) / 1e12;

export function createMeter(settings, dates) {
    const rates = new Map((settings.deepseek_rates ?? tariffs).map(rate => [
        rate.model + ':' + rate.period,
        {hit: microRate(rate.hit), miss: microRate(rate.miss), output: microRate(rate.output)}
    ]));
    const windows = new Map(['total', 'days_7', dates.at(-1)].map(key =>
        [key, {hit: 0, miss: 0, saved: 0n, estimated: false}]));
    let unknownCalendar = false;
    let historical = false;
    let missingCache = false;

    function measure(name, item, day, keys, input, output) {
        const model = deepSeekModel(name);
        let amount = null;
        if (!model) return {input, output, amount};

        function charge(period, row, legacy = false) {
            const hit = row.hit ?? 0;
            const miss = row.miss ?? 0;
            const unclassified = row.input - hit - miss;
            if (!row.input && !row.output) return;
            const price = rates.get(model + ':' + period);
            const savings = BigInt(hit) * (price.miss - price.hit);
            amount = (amount ?? 0n) + BigInt(row.input) * price.miss - savings + BigInt(row.output) * price.output;
            historical ||= legacy;
            missingCache ||= unclassified > 0;
            unknownCalendar ||= Boolean(row.unknown_calendar);
            for (const key of keys) {
                const stats = windows.get(key);
                if (!stats) continue;
                stats.hit += hit;
                stats.miss += miss;
                stats.saved += savings;
                stats.estimated ||= legacy || unclassified > 0 || Boolean(row.unknown_calendar);
            }
        }

        // Only requests to the official host qualify, even when another
        // provider uses the same model ID on the same day.
        for (const period of ['peak', 'offpeak']) {
            const row = item.billing?.[period];
            if (!row) continue;
            const billedInput = row.input ?? 0;
            const billedOutput = row.output ?? 0;
            input -= billedInput;
            output -= billedOutput;
            charge(period, {...row, input: billedInput, output: billedOutput});
        }
        if (settings.deepseek) {
            const other = item.billing?.other;
            const previousInput = Math.max(0, input - (other?.input ?? 0));
            const previousOutput = Math.max(0, output - (other?.output ?? 0));
            if (previousInput || previousOutput) {
                // Old ledgers lack per-call timestamps. Estimate at the highest
                // applicable rate for the day; never impute a cache hit.
                const period = day ? chargingPeriod(new Date(day + 'T10:00:00+08:00')).period : 'peak';
                charge(period, {input: previousInput, output: previousOutput}, true);
                input -= previousInput;
                output -= previousOutput;
            }
        }
        return {input, output, amount};
    }
    function windowStats(key) {
        const {hit, miss, saved, estimated} = windows.get(key);
        return {hit, miss, saved: yuan(saved), estimated};
    }
    return {
        measure,
        result: () => ({
            today: windowStats(dates.at(-1)), days_7: windowStats('days_7'), total: windowStats('total'),
            historical, missing_cache: missingCache, unknown_calendar: unknownCalendar,
            custom: Boolean(settings.deepseek_rates), current: chargingPeriod(new Date())
        })
    };
}
