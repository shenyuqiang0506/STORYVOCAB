import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {buildWordIndex, goalList} from '../../shared/study-plan.mjs';
import {isTargetWord, lemmaCandidates, maxTargetWords, normalizeWord, segmentText} from '../../shared/cloze.mjs';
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
    await articles.createIndex({issue_at:1}, {unique:true, partialFilterExpression:{issue_at:{$type:'date'}}});
    await articles.createIndex({state: 1, publish_at: -1});
    const now = new Date();
    await articles.bulkWrite(selected.map(article => ({updateOne: {
        filter: {_id: article.id}, upsert: true,
        update: {$setOnInsert: {...article, ...indexedFields(article), revision: 1,
            state: 'approved', publish_at: now, updated_at: now}}
    }})));
}

export const liveFilter = (now = new Date()) => ({state: 'approved', publish_at: {$lte: now}});
const builtins = selected.map(article => ({...article, ...indexedFields(article)}));

const examWords = buildWordIndex(read('../../shared/exam-words.json').groups).byWord;
const weights = {forget: 6, vague: 4, due: 3, wrong: 2, known: 0};

// Exact spellings take precedence over inferred forms. Ambiguous forms are not counted.
function headword(word, index, exact = true) {
    if (exact && index.has(word)) return word;
    const candidates = lemmaCandidates(word).filter(key => index.has(key));
    return candidates.length === 1 ? candidates[0] : word;
}

function readingProfile(items, mastery) {
    const raw = new Map();
    function add(word, type) {
        if (typeof word !== 'string' || !isTargetWord(word)) return;
        const key = normalizeWord(word);
        if (!raw.has(key) || weights[type] > weights[raw.get(key)]) raw.set(key, type);
    }
    for (const {first_response, spelling} of items) {
        const type = {FORGET:'forget', VAGUE:'vague', FAMILIAR:'known', WELL_FAMILIAR:'known'}[first_response];
        if (type) add(spelling, type);
    }
    for (const item of mastery) {
        if (item.is_due) add(item.word, 'due');
        else if (item.level === 'mastered') add(item.word, 'known');
        else if (item.wrong_count) add(item.word, 'wrong');
        else if (item.correct_count) add(item.word, 'known');
    }
    const profile = new Map();
    for (const [word, type] of raw) {
        const key = headword(word, raw, false);
        if (!profile.has(key) || weights[type] > weights[profile.get(key)]) profile.set(key, type);
    }
    return profile;
}

// Keep the exact surface form for saved words, and resolve other categories like the article cards.
export function readingMarks(story, items, mastery, saved, exam) {
    const {words} = indexedFields({en_paragraphs:story.paragraphs.map(p => p.en)});
    const profile = readingProfile(items, mastery);
    const due = new Set(mastery.filter(m => m.is_due).map(m => normalizeWord(m.word)));
    const bookmarks = new Set(saved);
    const goal = goalList(exam);
    const marks = Object.create(null);
    for (const word of words) {
        const labels = [];
        const kind = profile.get(headword(word, profile));
        if (kind === 'forget' || kind === 'vague') labels.push(kind);
        if (kind === 'due' || due.has(headword(word,due))) labels.push('due');
        if (bookmarks.has(word)) labels.push('saved');
        const tags = examWords.get(headword(word, examWords));
        if (tags && (!goal || tags.includes(goal.id))) labels.push('exam');
        if (labels.length) marks[word] = labels;
    }
    return marks;
}

export function readingDifficulty(words) {
    const density = words.filter(word => word.length >= 8).length / Math.max(1, words.length);
    return density < 0.25 ? '基础' : density < 0.38 ? '进阶' : '挑战';
}

export function picks(items = [], topics = [], existing = [], today = studyDate(), articles = builtins,
    {exam, mastery = []} = {}) {
    const profile = readingProfile(items, mastery);
    const weak_total = [...profile.values()].filter(v => v === 'forget' || v === 'vague').length;
    const goal = goalList(exam);
    const history = new Map(existing.map(item => [item.reading_id, item]));
    const day = Math.floor(Date.parse(today) / 86400000);
    return articles.map((article, i) => {
        const {id, title, topic, focus, guide, word_count, source, vocabulary, words} = article;
        const hits = {forget: [], vague: [], due: [], wrong: []};
        const seen = new Set();
        const hit_forms = Object.create(null);
        let unfamiliar = 0;
        for (const word of words) {
            const key = headword(word, profile);
            if (seen.has(key)) continue;
            seen.add(key);
            const type = profile.get(key);
            if (type && type !== 'known') {
                hits[type].push(key);
                if (key !== word) hit_forms[key] = word;
                unfamiliar++;
            } else if (!type && word.length >= 9 &&
                !examWords.get(headword(word, examWords))?.includes(goal?.id ?? 'cet4')) {
                unfamiliar++;
            }
        }
        const difficulty = readingDifficulty(words);
        const estimatedLevel = {基础:'四级', 进阶:'六级', 挑战:'考研'}[difficulty];
        const level = article.level || estimatedLevel;
        const matches = Object.values(hits).flat();
        const saved = history.get(id);
        const storyId = saved?._id;
        const progress = saved?.reading_progress ?? 0;
        const last_read = saved?.reading_at ?? saved?.created_at;
        const score = Object.entries(hits).reduce((sum, [type, list]) => sum + weights[type] * list.length, 0)
            + (topics.includes(topic) ? 2 : 0) + (goal?.label === level ? 3 : 0) + (goal?.label === estimatedLevel ? 1 : 0);
        return {id, provider: article.provider, level, difficulty, title, topic, focus, guide, word_count,
            publication: source.publication, date: source.date, minutes: Math.max(1, Math.ceil(word_count / 110)),
            unknown_percent: Math.round(100 * unfamiliar / Math.max(1, seen.size)), weak_total, hits, hit_forms,
            preview: vocabulary.map(v => v.word), matches, storyId, progress, last_read, score, offset: (i + day) % articles.length};
    }).sort((a, b) => Number(!!a.storyId) - Number(!!b.storyId) ||
        Number(a.progress === 10000) - Number(b.progress === 10000) ||
        b.score - a.score || (a.last_read && b.last_read && b.last_read - a.last_read) || a.offset - b.offset)
        .map(({score, offset, ...info}) => info);
}

export function readingMaterial(id, matches, article = builtins.find(entry => entry.id === id)) {
    if (!article) throw new HttpError(404, 'reading_not_found', '找不到这篇外刊。');
    const vocabulary = new Map(article.vocabulary.map(v => [normalizeWord(v.word), v]));
    const candidates = new Set(matches);
    const available = new Map();
    for (const form of article.words) {
        if (vocabulary.has(form) || form.length > 60) continue;
        const key = headword(form, candidates);
        // Avoid adding a headword if the form is ambiguous with an editor's existing target.
        if (key !== form && lemmaCandidates(form).some(candidate => vocabulary.has(candidate))) continue;
        if (form === key || !available.has(key)) available.set(key, form);
    }
    for (const word of matches) {
        if (vocabulary.size >= maxTargetWords) break;
        if (available.has(word) && !vocabulary.has(word)) vocabulary.set(word, {word});
    }
    return {...article, vocabulary: [...vocabulary.values()]};
}
