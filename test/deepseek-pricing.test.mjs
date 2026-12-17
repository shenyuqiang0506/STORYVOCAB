import test from 'node:test';
import assert from 'node:assert/strict';
import {chargingPeriod, officialEndpoint, tariffs} from '../api/deepseek-pricing.mjs';
import {modelSettings, usageSummary, validateModels} from '../api/ai-settings.mjs';
import {studyDate} from '../api/study.mjs';
import {reserveModelTokens} from '../api/quotas.mjs';
import {requestModel} from '../api/model-request.mjs';
import {MongoClient} from 'mongodb';
import {randomUUID} from 'node:crypto';

const date = '2026-12-17';
const flash = 'deepseek-flash';
const settings = {deepseek: true};
const instant = time => new Date(date + 'T' + time + '+08:00');

test('Shanghai billing boundaries, weekends, holiday breaks and midnight are independent of machine TZ', () => {
    for (const [time, period] of Object.entries({
        '08:59:59': 'offpeak', '09:00:00': 'peak', '11:59:59': 'peak', '12:00:00': 'offpeak',
        '13:59:59': 'offpeak', '14:00:00': 'peak', '17:59:59': 'peak', '18:00:00': 'offpeak'
    })) assert.equal(chargingPeriod(instant(time)).period, period, time);
    assert.equal(chargingPeriod(new Date('2026-12-17T01:00:00Z')).period, 'peak');
    assert.equal(studyDate(new Date('2026-12-16T15:59:59Z')), '2026-12-16');
    assert.equal(studyDate(new Date('2026-12-16T16:00:00Z')), date);
    for (const d of ['2026-10-01', '2026-10-10', '2026-12-19', '2027-01-01', '2027-02-10',
        '2027-02-14', '2027-04-05', '2027-05-05', '2027-06-09', '2027-09-15', '2027-10-07']) {
        assert.equal(chargingPeriod(new Date(d + 'T02:00:00Z')).period, 'offpeak', d);
    }
    assert.equal(chargingPeriod(new Date('2027-10-08T02:00:00Z')).period, 'peak');
    assert.equal(chargingPeriod(new Date('2028-01-03T02:00:00Z')).calendarKnown, false);
});

test('official aliases and Pro rates use both periods and avoid double counting the cache', () => {
    for (const [name, cost, savings] of [[flash, 4.53, 1.47], ['deepseek-v4-flash', 4.53, 1.47],
        ['deepseek-v4-flash-vision-exp', 4.53, 1.47], ['deepseek-v4-pro', 17.1, 6.525]]) {
        const report = usageSummary([], [date], settings);
        const row = {input: 1_000_000, hit: 500_000, miss: 500_000, output: 250_000};
        report.record(name, {prompt_tokens: 2_000_000, completion_tokens: 500_000,
            billing: {peak: row, offpeak: row}}, date);
        const result = report.result();
        assert.equal(result.costs.total, cost);
        assert.equal(result.costs.today, cost);
        assert.equal(result.costs.days_7, cost);
        assert.equal(report.cost(date), cost);
        assert.deepEqual(result.deepseek_usage.today, {hit: 1_000_000, miss: 1_000_000, saved: savings, estimated: false});
    }
});

test('same-day legacy and missing cache splits are flagged and excluded from hit rate', () => {
    const report = usageSummary([], [date], settings);
    report.record(flash, {prompt_tokens: 1500, completion_tokens: 200,
        billing: {offpeak: {input: 1000, hit: 200, miss: 500, output: 100}}}, date);
    const {costs, deepseek_usage: usage} = report.result();
    assert.equal(costs.today, 0.003004);
    assert.equal(usage.today.hit, 200);
    assert.equal(usage.today.miss, 500);
    assert.equal(usage.today.estimated, true);
    assert.equal(usage.historical, true);
    assert.equal(usage.missing_cache, true);
});

test('rates can be overridden safely without extending the model allowlist or affecting third parties', () => {
    assert.equal(officialEndpoint('https://api.deepseek.com/v1'), true);
    assert.equal(officialEndpoint('https://api.deepseek.com.example.test'), false);
    const body = {model: modelSettings().allowed[0] ?? '', thinking: '', fallback: '', prices: []};
    const rates = tariffs.map(row => ({...row, hit: 0, miss: 3, output: 5}));
    const custom = validateModels({...body, deepseek_rates: rates});
    const report = usageSummary([{model: flash, input: 7, output: 1}], [date], {...settings, ...custom});
    report.record(flash, {prompt_tokens: 2000, completion_tokens: 1000, billing: {
        peak: {input: 1000, hit: 500, miss: 500, output: 1000}, other: {input: 1000}
    }}, date);
    assert.equal(report.cost('total'), 0.0135);
    for (const extra of [{model: 'unlisted'}, {hit: -1}, {hit: 5}, {output: '1'}, {AI_BASE_URL: 'bad'}]) {
        assert.throws(() => validateModels({...body, deepseek_rates: [{...rates[0], ...extra}, ...rates.slice(1)]}),
            {code: 'invalid_input'});
    }
});

test('real ledger separates same-day rates and normalizes both API cache formats', {
    skip: !process.env.TEST_MONGODB_URI
}, async t => {
    const client = new MongoClient(process.env.TEST_MONGODB_URI);
    const db = client.db('pricing_' + randomUUID());
    const old = process.env.AI_BASE_URL;
    process.env.AI_BASE_URL = 'https://api.deepseek.com/v1';
    t.after(async () => {
        if (old === undefined) delete process.env.AI_BASE_URL;
        else process.env.AI_BASE_URL = old;
        try { await db.dropDatabase(); } finally { await client.close(); }
    });
    for (const [time, usage] of [['09:00', {prompt_cache_hit_tokens: 100, prompt_cache_miss_tokens: 900}],
        ['12:00', {prompt_tokens_details: {cached_tokens: 400}}], ['19:00', {prompt_cache_hit_tokens: 3000}]]) {
        const result = await requestModel(flash, {max_tokens: 100}, [], async () => Response.json({
            usage: {...usage, prompt_tokens: 1000, completion_tokens: 100},
            choices: [{message: {content: '{}'}}]
        }));
        const settle = await reserveModelTokens(db, flash, [], 100, instant(time));
        await settle(result.usage);
    }
    const doc = await db.collection('daily_quotas').findOne({usage_day: {$exists: true}});
    assert.equal(doc.used, 3300);
    const row = Object.values(doc.models)[0];
    assert.deepEqual(row.billing.peak, {input: 1000, hit: 100, miss: 900, output: 100});
    assert.deepEqual(row.billing.offpeak, {input: 2000, hit: 400, miss: 600, output: 200});
    const report = usageSummary([], [date], settings);
    report.record(flash, row, date);
    assert.equal(report.cost(date), 0.005012);
    assert.equal(report.result().deepseek_usage.total.saved, 0.000588);
});
