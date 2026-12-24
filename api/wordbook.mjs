import {ObjectId} from 'mongodb';
import {isTargetWord, normalizeWord, readingSentences, segmentText} from '../shared/cloze.mjs';
import {badInput, HttpError} from './errors.mjs';
import {userReviews} from './reviews.mjs';
import {findWord} from './dictionary.mjs';

function owner({user_id, history_version}) {
    return {_id:user_id, disabled_at:null, history_version:history_version || {$in:[0,null]}};
}

function spelling(word) {
    if (typeof word !== 'string' || word.length > 60 || !isTargetWord(word)) throw badInput('请选择单个英文词。');
    return normalizeWord(word);
}

// Use the same numbering as the reader. A paragraph translation is not a sentence translation.
function lines(story) {
    return story.paragraphs.flatMap(p => p.sentences?.length ? p.sentences : readingSentences(p))
        .map(({en,zh}) => ({en,zh}));
}

function context(doc, sentences, word, sentence, allowForms = false) {
    const line = sentences[sentence-1];
    if (!line) return;
    // Multiple practiced words can share the same article. Tokenize each visited line once.
    const parts = line.parts ??= segmentText(line.en, doc.story.vocabulary, {includeWords:true});
    const hit = parts.find(p => isTargetWord(p.text) && normalizeWord(p.text) === word)
        ?? (allowForms && parts.find(p => p.group_id && normalizeWord(doc.story.vocabulary[p.group_id-1].word) === word));
    if (!hit) return;
    const entry = hit.group_id ? doc.story.vocabulary[hit.group_id-1] : undefined;
    return {
        story_id:String(doc._id), title:doc.story.title, sentence, en:line.en, zh:line.zh ?? null,
        surface:hit.text, meaning:entry?.meaning ?? null, publication:doc.story.attribution?.publication,
        source:doc.reading_id ? 'reading' : doc.source
    };
}

async function updateWord(db, session, word, origin) {
    const change = origin ? {$addToSet:{reading_words:word, reading_origins:origin}}
        : {$pull:{reading_words:word, reading_origins:{word}}};
    const saved = await db.collection('users').updateOne(owner(session), change);
    if (!saved.matchedCount) throw new HttpError(409,'history_cleared','学习数据已变更，请刷新后再试。');
}

export async function bookmarkWord(db, session, doc, body) {
    const word = spelling(body?.word);
    const {favorite, sentence} = body;
    const sentences = lines(doc.story);
    const index = sentence === undefined ? sentences.findIndex(line =>
        segmentText(line.en,[{word}]).some(p => p.group_id === 1)) + 1 : sentence;
    const match = Number.isSafeInteger(index) && context(doc,sentences,word,index,body.target === true);
    if (typeof favorite !== 'boolean' || !match) throw badInput('请选择原句中出现的单词。');
    const surface = normalizeWord(match.surface);
    const origin = {word,story_id:String(doc._id),sentence:index,...(surface !== word && {surface})};
    await updateWord(db,session,word,favorite ? origin : null);
    return {favorite, sentence:index};
}

// Resolve the first sentence on the server using the same word groups as readingTokens.
export async function bookmarkReadingWords(db, session, doc, words) {
    if (doc.source !== 'import' || (doc.history_version ?? 0) !== session.history_version) {
        throw new HttpError(404, 'story_not_found', '找不到这篇阅读文章。');
    }
    if (!Array.isArray(words) || !words.length || words.length > 1000) throw badInput('每次可收藏 1–1000 个词。');
    const pending = new Set(words.map(spelling));
    const origins = [];
    const {vocabulary} = doc.story;
    for (const [index, line] of lines(doc.story).entries()) {
        for (const {text, group_id} of segmentText(line.en, vocabulary, {includeWords:true})) {
            if (!isTargetWord(text) || text.length > 60) continue;
            const surface = normalizeWord(text);
            const word = group_id ? normalizeWord(vocabulary[group_id - 1].word) : surface;
            if (!pending.delete(word)) continue;
            origins.push({word, story_id:String(doc._id), sentence:index + 1, ...(surface !== word && {surface})});
        }
        if (!pending.size) break;
    }
    if (pending.size) throw badInput('请从本篇文章中选词。');
    const result = await db.collection('users').updateOne(owner(session), {$addToSet:{
        reading_words: {$each: origins.map(item => item.word)}, reading_origins: {$each: origins}
    }});
    if (!result.matchedCount) throw new HttpError(409,'history_cleared','学习数据已变更，请刷新后再试。');
    return {origins};
}

export async function removeWord(db, session, word) {
    await updateWord(db,session,spelling(word),null);
    return {favorite:false};
}

export function selectedWords(values) {
    if (!Array.isArray(values) || values.length < 1 || values.length > 10) throw badInput('每轮请选择 1–10 个词。');
    const keys = values.map(spelling);
    if (new Set(keys).size !== keys.length) throw badInput('请勿重复选词。');
    return keys;
}

export async function vocabulary(db, session, plainModelParagraph, requested) {
    const [user, reviews] = await Promise.all([
        db.collection('users').findOne(owner(session),{projection:{reading_words:1,reading_origins:1}}),
        userReviews(db,session.user_id)
    ]);
    const saved = new Set(user?.reading_words ?? []);
    const mastery = new Map(reviews.mastery.map(m => [m.key,m]));
    const rows = new Map();
    const keys = requested ?? new Set([...Array.from(saved).reverse(),...mastery.keys()]);
    for (const word of keys) {
        if (!saved.has(word) && !mastery.has(word)) throw badInput('请从当前账号的词库中选词。');
        const entry = findWord(word);
        rows.set(word,{word,saved:saved.has(word),headword:entry?.word ?? word,
            phonetic:entry?.phonetic,meaning:entry?.meaning,mastery:mastery.get(word),contexts:[],sources:[]});
    }
    if (!rows.size) return {items:[]};

    const stories = db.collection('generations');
    const scope = {user_id:session.user_id,history_version:session.history_version};
    const byStory = new Map();
    const linked = new Set();
    function link(origin) {
        if (!byStory.has(origin.story_id)) byStory.set(origin.story_id,[]);
        byStory.get(origin.story_id).push(origin);
        linked.add(origin.word);
    }
    for (const origin of user?.reading_origins ?? []) {
        if (rows.has(origin.word)) link(origin);
    }
    // Only load full texts for saved references and one recent example per practiced word.
    const index = stories.find(scope,{projection:{source:1,reading_id:1,input_words:1,practice_words:1}}).sort({created_at:-1,_id:-1});
    for await (const doc of index) {
        const source = doc.reading_id ? 'reading' : doc.source;
        for (const value of [...(doc.input_words ?? []),...(doc.practice_words ?? [])]) {
            const word = normalizeWord(value);
            const row = rows.get(word);
            if (!row) continue;
            if (!row.sources.includes(source)) row.sources.push(source);
            if (!linked.has(word)) link({word,story_id:String(doc._id)});
        }
    }
    const ids = Array.from(byStory.keys(),id => new ObjectId(id));
    const docs = stories.find({...scope,_id:{$in:ids}}, {projection:{source:1,reading_id:1,
        'story.title':1,'story.paragraphs':1,'story.vocabulary':1,'story.attribution.publication':1}})
        .sort({created_at:-1,_id:-1});
    for await (const doc of docs) {
        if (doc.source === 'ai') doc.story.paragraphs = doc.story.paragraphs.map(plainModelParagraph);
        const sentences = lines(doc.story);
        for (const {word,sentence} of byStory.get(String(doc._id))) {
            const row = rows.get(word);
            let match;
            if (sentence) match = context(doc,sentences,word,sentence,true);
            else {
                for (let i=1; i<=sentences.length && !match; i++) match = context(doc,sentences,word,i,true);
            }
            if (!match) continue;
            row.contexts.push({...match, pinned:!!sentence});
            if (!row.sources.includes(match.source)) row.sources.push(match.source);
        }
    }
    return {items:[...rows.values()]};
}

export function drillCard(row, chosen) {
    const segments = segmentText(chosen.en,[{word:chosen.surface}])
        .map(part => part.group_id ? {text:part.text,hit:true} : part);
    return {word:row.word,surface:chosen.surface,meaning:chosen.meaning,zh:chosen.zh,segments,
        story_id:chosen.story_id,story_title:chosen.title,sentence:chosen.sentence,
        is_due:!!row.mastery?.is_due,level:row.mastery?.level ?? null};
}
