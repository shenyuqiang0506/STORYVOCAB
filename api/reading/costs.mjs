import {chargingPeriod, deepSeekModel, microRate, tariffs, yuan} from '../deepseek-pricing.mjs';
import {loadModels} from '../ai-settings.mjs';
import {studyDate} from '../study.mjs';
import {legacyCharge} from './worker.mjs';

function bucket() {
    return {articles: new Set(), calls: 0, unknown: 0, cache_unknown: 0, hit: 0, miss: 0, output: 0,
        hit_cost: 0n, miss_cost: 0n, output_cost: 0n, saved: 0n};
}

function finish(row) {
    const {articles, hit_cost, miss_cost, output_cost, saved, ...counts} = row;
    return {...counts, articles: articles.size, hit_cost: yuan(hit_cost), miss_cost: yuan(miss_cost),
        output_cost: yuan(output_cost), saved: yuan(saved),
        amount: row.unknown && row.unknown === row.calls ? null : yuan(hit_cost + miss_cost + output_cost)};
}

// Each record is the reading subset of a request already counted in the site ledger.
// Keep all charges integral until the final sum, including sub-cent requests.
export function readingCosts(records, settings, now = new Date()) {
    const today = studyDate(now);
    const from = studyDate(new Date(+now - 6 * 86400000));
    const rates = settings.deepseek_rates ?? tariffs;
    const totals = bucket(), week = bucket(), daily = bucket();
    const articles = new Map();
    let unknownCalendar = false;
    for (const {at, article, usage, model} of records) {
        if (!(at instanceof Date) || at > now) continue;
        const day = studyDate(at);
        const {period, calendarKnown} = chargingPeriod(at);
        unknownCalendar ||= !calendarKnown;
        const rate = rates.find(r => r.model === deepSeekModel(model) && r.period === period);
        const flat = !rate && settings.prices?.find(r => r.model === model);
        if (!articles.has(article)) articles.set(article, bucket());
        const targets = [totals, articles.get(article)];
        if (day >= from) targets.push(week);
        if (day === today) targets.push(daily);
        const {prompt_tokens:input, completion_tokens:output, prompt_cache_hit_tokens:hit,
            prompt_cache_miss_tokens:miss} = usage ?? {};
        const valid = n => Number.isSafeInteger(n) && n >= 0;
        const known = valid(hit) && valid(miss) && hit + miss === input;
        for (const row of targets) {
            row.calls++;
            row.articles.add(article);
            if (!valid(input) || !valid(output) || (!rate && !flat)) {
                row.unknown++;
                continue;
            }
            const hits = known ? hit : 0;
            const missRate = microRate(rate ? rate.miss : flat.input);
            const hitRate = rate ? microRate(rate.hit) : missRate;
            row.hit += hits;
            row.miss += known ? miss : 0;
            row.cache_unknown += known ? 0 : input;
            row.output += output;
            row.hit_cost += BigInt(hits) * hitRate;
            row.miss_cost += BigInt(input - hits) * missRate;
            row.output_cost += BigInt(output) * microRate((rate || flat).output);
            row.saved += BigInt(hits) * (missRate - hitRate);
        }
    }
    return {today:finish(daily), days_7:finish(week), total:finish(totals), unknown_calendar:unknownCalendar,
        by_article:Object.fromEntries([...articles].map(([id, row]) => [id, finish(row)]))};
}

export async function readingCostReport(db) {
    const [settings, ledger, old] = await Promise.all([
        loadModels(db),
        db.collection('daily_quotas').find({'reading_calls.0': {$exists:true}},
            {projection:{reading_calls:1}}).toArray(),
        db.collection('reading_articles').find({$or:[{legacy_charge:{$exists:true}},
            {'ai.tracked':{$ne:true},'ai.usage':{$exists:true}}]}, {projection:{legacy_charge:1,ai:1}}).toArray()
    ]);
    const legacy = old.map(legacyCharge).filter(Boolean);
    return {...readingCosts([...ledger.flatMap(doc => doc.reading_calls), ...legacy], settings), legacy:legacy.length};
}
