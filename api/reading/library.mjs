import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {isTargetWord, normalizeWord, segmentText} from '../../shared/cloze.mjs';
import {studyDate} from '../study.mjs';
import {HttpError} from '../errors.mjs';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const selected = read('./selected.json');
const initial = read('./catalog.json');
const feeds = ['github', 'plos', 'owid'];

// Catalog refresh is independent of article extraction. Only reviewed drafts can go live.
export function readingSources(db, fetchFeed = async name => (await import('./feeds.mjs')).readFeed(name), afterRefresh) {
    const cache = db.collection('reading_sources');
    let running;
    async function update(name) {
        let items;
        try {
            items = await fetchFeed(name);
            await cache.updateOne({_id: name}, {$set: {items, date: studyDate(), checked: new Date()},
                $unset: {failed: 1}}, {upsert: true});
        } catch (error) {
            const reason = /^HTTP [0-9]{3}$/.test(error.message) ? error.message : error.cause?.code ?? error.code ?? error.name;
            console.warn('Reading source unavailable:', name, reason);
            await cache.updateOne({_id: name}, {$set: {failed: new Date()}}, {upsert: true});
            return;
        }
        if (afterRefresh && name !== 'github') await afterRefresh(name, items);
    }
    async function catalog() {
        const records = await cache.find({_id: {$in: feeds}}).toArray();
        return Object.fromEntries(feeds.map(name => {
            const stored = records.find(item => item._id === name);
            return [name, {items: stored?.items ?? initial[name], date: stored?.date ?? initial.date,
                checked: stored?.checked, batch: stored?.batch, stale: !!stored?.failed}];
        }));
    }
    async function refreshAll(only) {
        const records = await cache.find({_id: {$in: feeds}}).toArray();
        for (const name of feeds) {
            if (only && !only.includes(name)) continue;
            const row = records.find(item => item._id === name);
            const last = row?.failed ?? row?.checked;
            if (!only && last && Date.now() - last.getTime() < (row.failed ? 1 : 6) * 3600_000) continue;
            await update(name);
        }
    }
    function refresh(only) {
        running ??= refreshAll(only).finally(() => {running = undefined;});
        return running;
    }
    return {catalog, refresh};
}

export function startReadingSync(db) {
    const {refresh} = readingSources(db, undefined, async (provider, items) => {
        const {collectBatch} = await import('./pipeline.mjs');
        await collectBatch(db, provider, items);
    });
    const run = () => refresh().catch(err => console.warn('Reading sync failed:', err.name));
    const timer = setInterval(run, 30 * 60_000).unref();
    const start = setTimeout(run, 15_000).unref();
    return () => {clearTimeout(start); clearInterval(timer);};
}

export function indexedFields(article) {
    const body = article.en_paragraphs.join(' ');
    const words = segmentText(body, [], {includeWords: true})
        .map(part => part.text).filter(isTargetWord).map(normalizeWord);
    return {
        word_count: words.length, words: [...new Set(words)],
        digest: createHash('sha256').update(body.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex')
    };
}

export async function initializeReadings(db) {
    const articles = db.collection('reading_articles');
    await articles.createIndex({quota_receipts: 1}, {sparse: true});
    await articles.createIndex({digest: 1}, {unique: true});
    await articles.createIndex({'source.url': 1}, {unique: true, partialFilterExpression: {'source.url': {$gt: ''}}});
    await articles.createIndex({state: 1, publish_at: -1});
    const now = new Date();
    await articles.bulkWrite(selected.map(article => ({updateOne: {
        filter: {_id: article.id}, upsert: true,
        update: {$setOnInsert: {...article, ...indexedFields(article), revision: 1,
            state: 'approved', publish_at: now, updated_at: now}}
    }})));
}

export const liveFilter = () => ({state: 'approved', publish_at: {$lte: new Date()}});
const builtins = selected.map(article => ({...article, ...indexedFields(article)}));

export function picks(items = [], topics = [], existing = [], today = studyDate(), articles = builtins) {
    const weak = new Map();
    for (const {first_response, spelling} of items) {
        if (typeof spelling !== 'string' || !['FORGET', 'VAGUE'].includes(first_response)) continue;
        const word = normalizeWord(spelling);
        weak.set(word, Math.max(weak.get(word) ?? 0, first_response === 'FORGET' ? 3 : 2));
    }
    const day = Math.floor(Date.parse(today) / 86400000);
    return articles.map((article, i) => {
        const words = new Set(article.words);
        const {id, title, topic, focus, guide, word_count, source, vocabulary} = article;
        const matches = [...weak.keys()].filter(w => words.has(w)).sort((a, b) => weak.get(b) - weak.get(a)).slice(0, 5);
        const storyId = existing.find(x => x.reading_id === id)?._id;
        const score = matches.reduce((sum, w) => sum + weak.get(w), 0) + Number(topics.includes(topic));
        return {id, provider: article.provider, level: article.level, title, topic, focus, guide, word_count, publication: source.publication, date: source.date,
            preview: vocabulary.map(v => v.word), matches, storyId, score, offset: (i + day) % articles.length};
    }).sort((a, b) => Number(!!a.storyId) - Number(!!b.storyId) || b.score - a.score || a.offset - b.offset)
        .map(({score, offset, ...info}) => info);
}

export function readingMaterial(id, matches, article = builtins.find(entry => entry.id === id)) {
    if (!article) throw new HttpError(404, 'reading_not_found', '找不到这篇外刊。');
    const words = new Set(article.words);
    const vocabulary = new Map(article.vocabulary.map(v => [v.word, v]));
    for (const word of matches) if (words.has(word) && !vocabulary.has(word)) vocabulary.set(word, {word});
    return {...article, vocabulary: [...vocabulary.values()]};
}
