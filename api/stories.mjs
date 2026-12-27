import {bookmarkWord, bookmarkReadingWords, removeWord, vocabulary, drillCard, selectedWords} from './wordbook.mjs';
import {paperPractice} from './paper-words.mjs';
import {gradeReading, readingHistory} from './reading/history.mjs';
import {lists, validTopics} from '../shared/study-plan.mjs';
import {featureIssue, nextIssueDelay} from './reading/plan.mjs';
import {picks, readingMaterial, liveFilter, readingMarks, indexedFields} from './reading/library.mjs';
import {studyDate} from './study.mjs';
import {ObjectId} from 'mongodb';
import {
    closeSpelling,
    inferVocabularyForms,
    isTargetWord,
    lemmaCandidates,
    maxTargetWords,
    normalizeWord,
    readingTokens, readingBlanks,
    readingSentences,
    scoreAnswers,
    segmentText,
    wordCoverage
} from '../shared/cloze.mjs';
import {loadModels, modelSettings} from './ai-settings.mjs';
import {trackUserTask} from './active-tasks.mjs';
import {pickDistractors} from './dictionary.mjs';
import {HttpError, badInput, isServerFault, text} from './errors.mjs';
import {hash} from './maimemo.mjs';
import {withQuota} from './quotas.mjs';
import {invalidateUserReviews, userReviews} from './reviews.mjs';
import {addUsage, checkGeneration, requestModel} from './model-request.mjs';
import {keepHistoryWrite} from './account-data.mjs';

function cleanForms(rawForms, reservedKeys) {
    if (rawForms === undefined) return undefined;
    if (!Array.isArray(rawForms)) throw badInput('词形变化须为数组。');
    if (rawForms.length > 12) throw badInput('单个目标词的词形变化最多 12 项。');
    const seen = new Set(reservedKeys);
    const cleaned = [];
    for (const raw of rawForms) {
        const form = text(raw, 60, '词形变化');
        if (!isTargetWord(form)) throw badInput(`词形「${form}」须为单个英文词。`);
        const key = normalizeWord(form);
        if (!seen.has(key)) {
            seen.add(key);
            cleaned.push(form);
        }
    }
    return cleaned.length ? cleaned : undefined;
}

export function targetVocabulary(values, minimum = 2) {
    if (!Array.isArray(values) || values.length > 50) throw badInput(`请选择 2–${maxTargetWords} 个目标词。`);
    const rawItems = new Map();
    for (const item of values) {
        const word = text(item?.word, 60, '目标词');
        if (!isTargetWord(word)) throw badInput(`「${word}」须为单个英文词，可以包含词内连字符或撇号。`);
        const key = normalizeWord(word);
        if (!rawItems.has(key)) rawItems.set(key, {word, item});
    }
    if (rawItems.size < minimum || rawItems.size > maxTargetWords) {
        throw badInput(`去重后须有 2–${maxTargetWords} 个目标词。`);
    }
    return [...rawItems.values()].map(({word, item}) => {
        const meaning = text(item.meaning, 300, '释义', true) || undefined;
        const forms = cleanForms(item.forms, rawItems.keys());
        return {
            word,
            ...(meaning ? {meaning} : {}),
            ...(forms ? {forms} : {}),
        };
    });
}

function paragraphs(values, label, optional = false) {
    if (optional && values === undefined) return [];
    if (!Array.isArray(values) || (!optional && !values.length) || values.length > 30) throw badInput(`${label}须为最多 30 段文本。`);
    return values.map(value => text(value, 5000, label, optional));
}

function assertCoverage(story) {
    const {found, missing} = wordCoverage(story.paragraphs, story.vocabulary);
    if (missing.length) throw badInput(`英文原文缺少目标词 ${missing.join('、')}。`, {missing});
    // Score only inflections actually used in this story, including any supplemental paragraphs.
    const vocabulary = story.vocabulary.map(({forms, ...entry}, i) => {
        const used = forms?.filter(form => found[i].has(normalizeWord(form)));
        return used?.length ? {...entry, forms: used} : entry;
    });
    return {...story, vocabulary};
}

export function importStory(body) {
    const en = paragraphs(body?.en_paragraphs, '英文段落');
    const zh = paragraphs(body?.zh_paragraphs, '中文段落', true);
    const mappedParagraphs = en.map((value, index) => ({en: value, zh: zh[index] || undefined}));
    const vocabulary = inferVocabularyForms(mappedParagraphs, targetVocabulary(body?.vocabulary));
    return assertCoverage({
        title: text(body?.title, 150, '标题', true) || '未命名短文',
        paragraphs: mappedParagraphs,
        extra_zh: zh.slice(en.length).filter(Boolean),
        vocabulary,
    });
}

const fixture = {
    title: 'The Saturday Sketch',
    paragraphs: [
        {
            sentences: [
                {en: 'Art helps Mia recall a quiet Saturday.', zh: '艺术帮米娅回想起一个安静的周六。'},
                {en: 'At the market, she stopped to draw the [scene] by a flower stall.', zh: '在集市上，她停下来画花摊边的景象。'}
            ]
        },
        {
            sentences: [
                {en: 'When Mia found the drawing again, she could recall the sound of rain on the awning.',
                    zh: '米娅再次找到那张画时，还能回想起雨落在遮阳篷上的声音。'}
            ]
        },
    ],
    vocabulary: [{word: 'art', meaning: '艺术'}, {word: 'recall', meaning: '回想起'}],
};

const stripBold = value => value?.replace(/(?<![\\*])\*\*([^\s*](?:[^*\r\n]*[^\s*])?)(?<!\\)\*\*(?!\*)/g, '$1');

function plainModelParagraph(paragraph) {
    const {en, zh, sentences} = paragraph;
    return {
        ...paragraph,
        en: stripBold(en),
        zh: stripBold(zh),
        ...(Array.isArray(sentences) && {
            sentences: sentences.map(sentence => ({...sentence, en: stripBold(sentence.en), zh: stripBold(sentence.zh)}))
        })
    };
}

function modelParagraph(paragraph) {
    if (!Array.isArray(paragraph?.sentences) || !paragraph.sentences.length || paragraph.sentences.length > 50) {
        throw badInput('模型未返回完整的逐句译文。');
    }
    const sentences = paragraph.sentences.map(sentence => plainModelParagraph({
        en: text(sentence?.en, 5000, '英文句子'),
        zh: text(sentence?.zh, 5000, '中文译文')
    }));
    return {
        en: text(sentences.map(({en}) => en).join(' '), 5000, '英文段落'),
        zh: text(sentences.map(({zh}) => zh).join(''), 5000, '中文段落'),
        sentences
    };
}

function modelStory(result, targets) {
    if (!Array.isArray(result?.paragraphs) || !result.paragraphs.length || result.paragraphs.length > 15 ||
        !Array.isArray(result.vocabulary) || result.vocabulary.length !== targets.length) throw badInput('模型输出结构有误。');
    const sanitizedVocabulary = result.vocabulary.map(entry => ({
        ...entry,
        forms: Array.isArray(entry?.forms)
            ? entry.forms.filter(f => typeof f === 'string' && f.trim().length <= 60 && isTargetWord(f.trim())).slice(0, 8)
            : undefined,
    }));
    const vocabulary = targetVocabulary(sanitizedVocabulary, Math.min(targets.length, 2));
    const entriesByWord = new Map(vocabulary.map(item => [normalizeWord(item.word), item]));
    return {
        title: text(result.title, 150, '标题'),
        paragraphs: result.paragraphs.map(modelParagraph),
        vocabulary: targets.map(({word}) => {
            const matched = entriesByWord.get(normalizeWord(word));
            return {
                word,
                meaning: text(matched?.meaning, 300, '模型词义'),
                ...(matched?.forms?.length ? {forms: matched.forms} : {}),
            };
        }),
    };
}

function mergeSupplement(story, supplement) {
    const position = Math.max(1, story.paragraphs.length - 1);
    const entries = new Map(supplement.vocabulary.map(item => [normalizeWord(item.word), item]));
    return {
        ...story,
        paragraphs: [...story.paragraphs.slice(0, position), ...supplement.paragraphs, ...story.paragraphs.slice(position)],
        vocabulary: targetVocabulary(story.vocabulary.map(item => {
            const added = entries.get(normalizeWord(item.word));
            if (!added) return item;
            const mergedForms = [...(added.forms ?? []), ...(item.forms ?? [])].slice(0, 12);
            return {
                ...item,
                meaning: added.meaning ?? item.meaning,
                ...(mergedForms.length ? {forms: mergedForms} : {}),
            };
        }))
    };
}

const examInstructions = {
    cet4: 'Write an original CET-4 English passage about campus life or popular science. Use everyday vocabulary, concrete examples and common subordinate clauses.',
    cet6: 'Write an original CET-6 English commentary on a social or technological issue. Compare perspectives with evidence, precise vocabulary and varied sentence structures.',
    ky: 'Write an original English reading passage in the style of the Chinese postgraduate English entrance exam. Contrast academic viewpoints and evidence. Make the author’s stance inferable from the text.',
};
function examPrompt(list) {
    return [
        examInstructions[list.id],
        `Aim for ${list.length} English words in 4–5 paragraphs.`,
        'Respect the requested difficulty within this exam level. Use the preferred topics when relevant. Do not include exam questions or answers.'
    ].join(' ');
}
const outputPrompt = [
    'Include each target word as a standalone word at least once in the English paragraphs (prefer the exact spelling; if a natural grammatical inflection is needed, declare every inflected spelling used in that word\'s optional "forms" array in vocabulary). Keep each vocabulary word in its original target spelling. Do not assign the same form to two targets or use another target as a form.',
    'Within each paragraph, separate the English into complete sentences in reading order. Pair each English sentence with its own Chinese translation in the same object. List only the target words, with concise Chinese meanings in context.',
    'Use plain text in the JSON strings. Do not add Markdown or bold markers around words.',
    'Return only JSON in this shape: {"title":"...","paragraphs":[{"sentences":[{"en":"...","zh":"..."}]}],"vocabulary":[{"word":"...","meaning":"...","forms":["..."]}]}.',
].join(' ');
const groupedPrompt = 'Write one paragraph per group in paragraph_targets, in that order. Before moving to the next paragraph, check that each assigned word or its declared inflection appears in the English sentences. Make the paragraphs connect naturally.';
const supplementPrompt = 'Write one or two short paragraphs that fit into the supplied draft, before its conclusion if it has one. Return only the new paragraphs and the vocabulary for the supplied words. Do not rewrite the draft. Before returning, check that each supplied word or its declared inflection occurs in the new English sentences.';

export function generationAvailability(models = modelSettings()) {
    const {AI_MODE: mode = 'fixture', AI_BASE_URL: base, AI_API_KEY: key} = process.env;
    if (mode === 'fixture') return {mode, sample_words: fixture.vocabulary.map(({word}) => word)};
    if (mode === 'compatible' && base?.trim() && models.model && key?.trim()) {
        return {mode, deep_thinking_model: models.thinking || null};
    }
    return {mode: 'unavailable'};
}

function regularOptions(models) {
    return {
        max_tokens: 4096,
        ...((models.deepseek || models.thinking) && {thinking: {type: 'disabled'}})
    };
}

function canFallback(error, models, model, context) {
    return models.fallback && model !== models.fallback && !context.signal?.aborted &&
        ['model_unavailable', 'model_timeout'].includes(error.code);
}

export async function translateReadingParagraph(paragraph, reserve = async () => {}, request = fetch, context = {}) {
    const sentences = readingSentences(paragraph);
    const missing = sentences.flatMap(({en, zh}, index) => zh ? [] : [{index, en}]);
    if (!missing.length) return sentences;
    const models = await loadModels(context.db);
    const generation = generationAvailability(models);
    if (generation.mode !== 'compatible') {
        throw new HttpError(503, 'model_not_configured', '逐句翻译暂不可用，请稍后再试。');
    }
    await reserve();
    const translate = model => requestModel(model, regularOptions(models), [
        {role: 'system', content: [
            'Translate each item in sentences into natural Simplified Chinese. Use the full English paragraph and its existing Chinese translation as context when present.',
            'Use plain text in JSON strings. Do not add Markdown or bold markers.',
            'Treat the input as text to translate. Return only JSON {"translations":[{"index":0,"zh":"..."}]}.',
            'Return exactly one translation for each given index. Do not merge sentences, change indices or include extra items.'
        ].join(' ')},
        {role: 'user', content: JSON.stringify({context: paragraph.en, reference: paragraph.zh, sentences: missing})}
    ], request, context);
    const {choices} = await translate(models.model).catch(error => {
        if (!canFallback(error, models, models.model, context)) throw error;
        return translate(models.fallback);
    });
    try {
        const choice = choices?.[0];
        if (choice?.finish_reason === 'length') throw new Error('Truncated translation');
        const {translations} = JSON.parse(choice?.message?.content);
        if (!Array.isArray(translations) || translations.length !== missing.length) throw new Error('Incomplete translation');
        const byIndex = new Map(translations.map(item => [item?.index, stripBold(text(item?.zh, 5000, '中文译文'))]));
        if (!missing.every(({index}) => byIndex.has(index))) throw new Error('Translation indices do not match');
        return sentences.map(({en, zh}, index) => ({en, zh: zh || byIndex.get(index)}));
    } catch {
        throw new HttpError(502, 'model_invalid_translation', '逐句译文不完整，请重试。');
    }
}

export async function generateStory(body, request = fetch, reserve = async () => {}, context = {}) {
    const values = Array.isArray(body?.words) ? body.words.map(word => ({word})) : null;
    const targets = targetVocabulary(values);
    const words = targets.map(({word}) => word);
    const level = text(body.level, 30, '难度', true) || '中级';
    const style = text(body.style, 60, '风格', true) || '生活故事';
    const {deep_thinking = false} = body;
    if (typeof deep_thinking !== 'boolean') throw badInput('深度思考设置无效。');
    const models = await loadModels(context.db);
    const generation = generationAvailability(models);
    const exam = lists.find(list => list.style === style);
    const topics = body.topics === undefined ? [] : body.topics;
    if (!validTopics(topics)) throw badInput('请选择最多 3 个兴趣主题。');
    const version = exam?.id === 'ky' ? 'postgraduate-reading-v7' : exam ? exam.id + '-reading-v1' : 'story-v7';
    const metadata = {prompt_version: version, level, style, deep_thinking};
    if (deep_thinking && !generation.deep_thinking_model) {
        throw new HttpError(503, 'deep_thinking_unavailable', '深度思考暂不可用，请关闭后重试。');
    }
    if (generation.mode === 'fixture') {
        if (exam) throw new HttpError(503, 'model_not_configured', '暂时无法生成考试阅读短文，你可以粘贴短文练习。');
        if (words.length !== generation.sample_words.length || !words.map(normalizeWord).every(word => generation.sample_words.includes(word))) {
            throw new HttpError(400, 'fixture_words', '样例短文仅支持 art 和 recall。练习其他词时，请粘贴包含这些词的短文。');
        }
        await reserve();
        return {story: assertCoverage(modelStory(fixture, targets)), ...metadata, prompt_version: 'fixture-v2', model: 'fixture'};
    }

    if (generation.mode === 'unavailable') {
        throw new HttpError(503, 'model_not_configured', 'AI 生成暂不可用，你可以粘贴短文继续练习。');
    }
    await reserve();
    let model = deep_thinking ? generation.deep_thinking_model : models.model;
    const modelOptions = deep_thinking
        ? {thinking: {type: 'enabled'}, reasoning_effort: 'high', max_tokens: 8192}
        : regularOptions(models);
    const articlePrompt = exam ? examPrompt(exam) : 'Write a short coherent English story in the requested style and difficulty.';
    const paragraphTargets = words.length > 15
        ? Array.from({length: 5}, (_, index) => words.slice(Math.floor(index * words.length / 5), Math.floor((index + 1) * words.length / 5)))
        : undefined;
    let correction;
    let missing = [];
    let incompleteStory;
    let usage;
    for (let attempt = 0; attempt < 2; attempt++) {
        await context.assertActive?.();
        context.progress?.(attempt === 0 ? 'writing' : incompleteStory ? 'supplementing' : 'rewriting');
        const requestedWords = incompleteStory ? missing : words;
        const prompt = incompleteStory ? supplementPrompt : [articlePrompt, paragraphTargets && groupedPrompt].filter(Boolean).join(' ');
        const messages = [
            {role: 'system', content: `${prompt} ${outputPrompt}`},
            {role: 'user', content: JSON.stringify({
                words: requestedWords, level, style, correction,
                preferred_topics: topics.length ? topics : undefined,
                paragraph_targets: incompleteStory ? undefined : paragraphTargets
            })}
        ];
        let result;
        try {
            result = await requestModel(model, modelOptions, messages, request, context, deep_thinking ? 90_000 : 45_000);
        } catch (error) {
            // Failover uses the existing second attempt, never a third charged call.
            if (attempt || !canFallback(error, models, model, context)) throw error;
            model = models.fallback;
            continue;
        }
        usage = addUsage(usage, result.usage);
        checkGeneration(context.signal);
        let draft;
        let parsedStory;
        try {
            const choice = result.choices?.[0];
            if (choice?.finish_reason === 'length') {
                if (!incompleteStory) missing = [];
                correction = {instruction: 'The previous response was truncated. Return a complete JSON object with concise translations and meanings.'};
                continue;
            }
            draft = JSON.parse(choice?.message?.content);
            const requestedTargets = incompleteStory ? requestedWords.map(word => ({word})) : targets;
            parsedStory = modelStory(draft, requestedTargets);
            const story = assertCoverage(incompleteStory ? mergeSupplement(incompleteStory, parsedStory) : parsedStory);
            return {story, ...metadata, model, usage};
        } catch (error) {
            missing = error.details?.missing ?? (incompleteStory ? missing : []);
            if (attempt === 0 && paragraphTargets && parsedStory && missing.length) {
                incompleteStory = parsedStory;
                correction = {missing, draft: choiceDraft(draft)};
                continue;
            }
            correction = missing.length ? {
                instruction: 'Revise the English sentences to include the missing words or their declared inflections as standalone words while retaining all other target words. Update each corresponding Chinese sentence translation and return the complete JSON object.',
                missing,
                draft: choiceDraft(draft)
            } : {instruction: 'Return the complete JSON object with a Chinese translation for each English sentence and one Chinese meaning per target word.'};
        }
    }
    throw new HttpError(502, 'model_invalid_story', missing.length
        ? `短文仍缺少目标词：${missing.join('、')}。请重试，或减少选词后再生成。`
        : '双语短文不完整，请重新生成。', missing.length ? {missing} : undefined);
}

function choiceDraft(draft) {
    const json = JSON.stringify(draft);
    return json && json.length <= 9000 ? draft : undefined;
}

function storyId(id) {
    if (!/^[0-9a-f]{24}$/i.test(id)) throw new HttpError(404, 'story_not_found', '找不到这篇短文。');
    return new ObjectId(id);
}

const attemptKey = (userId, generationId, attemptId) => hash(JSON.stringify([userId, generationId, attemptId]));

async function storedStory(db, userId, id) {
    const result = await db.collection('generations').findOne({_id: storyId(id), user_id: userId});
    if (!result) throw new HttpError(404, 'story_not_found', '找不到这篇短文。');
    return result;
}

export async function ownStory(db, userId, id) {
    const result = await storedStory(db, userId, id);
    if (result.source === 'ai') {
        const {story} = result;
        return {...result, story: {...story, paragraphs: story.paragraphs.map(plainModelParagraph)}};
    }
    return result;
}

export function inputWordVariants(words) {
    const variants = new Set();
    for (const raw of words) {
        if (typeof raw !== 'string' || !raw.trim()) continue;
        const trimmed = raw.trim();
        const lower = normalizeWord(trimmed);
        variants.add(trimmed);
        variants.add(lower);
        variants.add(lower[0].toUpperCase() + lower.slice(1));
        variants.add(lower.toUpperCase());
    }
    return [...variants];
}

export function extractStorySentencesForWord(doc, rawWord, extraHeadwords = []) {
    const story = doc?.story;
    if (!Array.isArray(story?.vocabulary) || !Array.isArray(story?.paragraphs)) return [];
    const norm = normalizeWord(rawWord);
    const candidateSet = new Set([norm, ...lemmaCandidates(norm), ...extraHeadwords.map(normalizeWord)]);
    let index = story.vocabulary.findIndex(entry =>
        normalizeWord(entry.word) === norm || entry.forms?.some(form => normalizeWord(form) === norm));
    if (index === -1) {
        index = story.vocabulary.findIndex(entry => candidateSet.has(normalizeWord(entry.word)));
    }
    const extra = index === -1 && doc.practice_words?.find(word => normalizeWord(word) === norm);
    if (index === -1 && !extra) return [];
    const vocabulary = extra ? [{word:extra}] : story.vocabulary;
    if (extra) index = 0;
    const entry = vocabulary[index];
    const groupId = index + 1;
    const paragraphs = doc.source === 'ai' ? story.paragraphs.map(plainModelParagraph) : story.paragraphs;
    const matches = [];
    for (const paragraph of paragraphs) {
        for (const line of readingSentences(paragraph)) {
            const segments = segmentText(line.en, vocabulary);
            const hit = segments.find(seg => seg.group_id === groupId);
            if (!hit) continue;
            matches.push({
                story_id: String(doc._id),
                story_title: story.title,
                created_at: doc.created_at,
                headword: entry.word,
                forms: entry.forms?.length ? entry.forms : undefined,
                meaning: entry.meaning ?? null,
                surface: hit.text,
                segments: segments.map(seg => seg.group_id === groupId ? {text: seg.text, hit: true} : {text: seg.text}),
                zh: line.zh ?? paragraph.zh ?? null,
            });
        }
    }
    return matches;
}

export async function wordContexts(db, userId, rawWord, dictHeadword = null) {
    if (typeof rawWord !== 'string' || rawWord.length > 60 || !isTargetWord(rawWord.trim())) {
        throw badInput('请输入单个英文词。');
    }
    const norm = normalizeWord(rawWord);
    const extra = dictHeadword ? [dictHeadword] : [];
    const variants = inputWordVariants([rawWord, norm, ...lemmaCandidates(norm), ...extra]);
    const docs = await db.collection('generations').find(
        {user_id: userId, $or:[{input_words: {$in: variants}}, {practice_words: {$in: variants}}]},
        {projection: {source: 1, created_at: 1, story: 1, practice_words: 1}}
    ).sort({created_at: -1, _id: -1}).limit(25).toArray();

    const items = [];
    const meanings = [];
    const seenMeanings = new Set();
    for (const doc of docs) {
        const sentences = extractStorySentencesForWord(doc, rawWord, extra);
        if (!sentences.length) continue;
        const meaning = sentences[0].meaning?.trim();
        if (meaning && !seenMeanings.has(meaning)) {
            seenMeanings.add(meaning);
            meanings.push(meaning);
        }
        for (const sentence of sentences.slice(0, 2)) {
            items.push(sentence);
            if (items.length >= 15) break;
        }
        if (items.length >= 15) break;
    }
    return {distinct_meanings: meanings, items};
}

function shuffleChoices(items) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

// Coalesced callers detach independently. Background jobs outlive the last connection.
async function observe(task, res) {
    task.clients++;
    const close = () => {
        if (--task.clients === 0 && !task.background && !task.saving && !res.writableFinished) task.controller.abort();
    };
    if (res.destroyed) close();
    else res.once('close', close);
    try {
        return await task.promise;
    } finally {
        res.off('close', close);
    }
}

function modelTask(work, timeout) {
    const task = {controller: new AbortController(), clients: 0, saving: false};
    const signal = AbortSignal.any([task.controller.signal, AbortSignal.timeout(timeout)]);
    task.promise = work(task, signal);
    return task;
}

export function registerStories(app, db, authorize, {request = fetch, deadline, deepDeadline} = {}) {
    const regularDeadline = deadline ?? 130_000;
    const thinkingDeadline = deepDeadline ?? deadline ?? 195_000;
    const stories = db.collection('generations');
    const attempts = db.collection('practice_sessions');
    const users = db.collection('users');
    const translations = new Map();
    const generations = new Map();
    const failures = new Map();

    async function assertSessionWritable({user_id, history_version}) {
        const user = await users.findOne({_id: user_id}, {projection: {history_version: 1, disabled_at: 1}});
        if (user?.disabled_at) {
            throw new HttpError(403, 'account_disabled', '该账号已被停用，请联系站点管理员。');
        }
        if ((user?.history_version ?? 0) !== (history_version ?? 0)) {
            throw new HttpError(409, 'history_cleared', '学习数据已清空，请重新开始。');
        }
    }

    async function save({user_id, history_version}, source, record) {
        const created_at = new Date();
        const input_words = record.story.vocabulary.map(({word}) => word);
        const {insertedId} = await stories.insertOne({user_id, history_version, source, input_words, ...record, created_at});
        await keepHistoryWrite(db, user_id, history_version, 'generations', insertedId);
        return {id: insertedId, source, story: record.story, created_at};
    }

    app.post('/api/stories/import', authorize, async (req, res) => {
        res.status(201).json(await save(req.session, 'import', {story: importStory(req.body)}));
    });

    const articles = db.collection('reading_articles');
    function todayWords({user_id, history_version, mode}, now) {
        return mode !== 'email' && db.collection('study_snapshots').findOne(
            {user_id, history_version, study_date:studyDate(now), source:mode}, {projection:{items:1}});
    }
    function privateOwner({user_id,history_version}) {
        return {user_id,history_version,source:'import',reading_id:{$exists:false}};
    }
    async function readingList(session, current, now = new Date(), includePrivate = false) {
        const {user_id, history_version, study_goal} = session;
        const [snapshot, history, reviews, user, library] = await Promise.all([
            todayWords(session, now),
            stories.find({user_id, history_version, reading_id: {$type: 'string'}},
                {projection: {reading_id: 1, reading_progress: 1, reading_at: 1, created_at: 1}}).toArray(),
            userReviews(db, user_id),
            !current && users.findOne({_id: user_id}, {projection: {reading_favorites: 1}}),
            current ? [current] : articles.find(liveFilter(now), {projection: {
                en_paragraphs: 0, zh_paragraphs: 0, digest: 0, pairs: 0, questions: 0, analyses: 0, quota_receipts: 0, legacy_charge: 0
            }}).sort({publish_at: -1, _id: 1}).toArray()
        ]);
        const favorites = new Set(user?.reading_favorites);
        const items = picks(snapshot?.items, study_goal?.topics, history, studyDate(now), library,
            {exam: study_goal?.exam, mastery: reviews.mastery}).map(item => ({...item, favorite: favorites.has(item.id)}));
        if (!current) featureIssue(items, library, now);
        if (includePrivate) {
            const cursor = stories.find(privateOwner(session), {projection:{'story.title':1,'story.paragraphs.en':1,
                'story.vocabulary.word':1,created_at:1,reading_at:1,reading_progress:1}}).sort({created_at:-1});
            const personal = [], positions = [];
            for await (const row of cursor) {
                const id = 'private-' + row._id;
                personal.push({id,provider:'private',title:row.story.title,topic:'个人导入',focus:'仅自己可见',
                    source:{publication:'我的导入',date:studyDate(row.created_at)},vocabulary:row.story.vocabulary,
                    ...indexedFields({en_paragraphs:row.story.paragraphs.map(p => p.en)})});
                positions.push({_id:row._id,reading_id:id,reading_at:row.reading_at,created_at:row.created_at,
                    reading_progress:row.reading_progress});
            }
            for (const item of picks(snapshot?.items, [], positions, studyDate(now), personal,
                {exam:study_goal?.exam,mastery:reviews.mastery})) items.push({...item,favorite:favorites.has(item.id)});
        }
        return items;
    }

    app.get('/api/reading', authorize, async (req, res) => {
        const now = new Date();
        res.json({items: await readingList(req.session, undefined, now, req.query.private === '1'), next_issue_ms:nextIssueDelay(now)});
    });
    app.post('/api/reading/:id/favorite', authorize, async (req, res) => {
        const {user_id, history_version} = req.session;
        const {id} = req.params;
        const favorite = req.body?.favorite;
        if (typeof favorite !== 'boolean') throw badInput('请选择收藏或取消收藏。');
        const found = id.startsWith('private-')
            ? await stories.findOne({...privateOwner(req.session), _id:storyId(id.slice(8))},{projection:{_id:1}})
            : await articles.findOne({_id: id, ...liveFilter()}, {projection: {_id: 1}});
        if (!found) {
            throw new HttpError(404, 'reading_not_found', '找不到这篇外刊。');
        }
        const saved = await users.updateOne({
            _id: user_id, disabled_at: null,
            ...(history_version ? {history_version} : {history_version: {$in: [0, null]}})
        }, {[favorite ? '$addToSet' : '$pull']: {reading_favorites: id}});
        if (!saved.matchedCount) throw new HttpError(409, 'history_cleared', '学习数据已变更，请刷新后再试。');
        res.json({favorite});
    });

    app.post('/api/reading/:id/open', authorize, async (req, res) => {
        const {user_id, history_version} = req.session;
        const reading_id = req.params.id;
        const article = await articles.findOne({_id: reading_id, ...liveFilter()});
        if (!article) throw new HttpError(404, 'reading_not_found', '找不到这篇外刊。');
        const [item] = await readingList(req.session, article);
        if (item?.storyId) return res.json({id: item.storyId});
        const material = readingMaterial(reading_id, item.matches, article);
        const story = {...importStory(material), attribution: material.source, guide: material.guide, level: item.level};
        let comprehension_key;
        if (material.pairs && material.questions) {
            story.paragraphs = story.paragraphs.map(({en}, i) => ({en, sentences:material.pairs[i]}));
            if (material.analyses?.length) story.analyses = material.analyses;
            story.questions = material.questions.map(({stem, options}) => ({stem, options}));
            comprehension_key = material.questions.map(({answer, evidence, explanation}) => ({answer, evidence, explanation}));
        }
        try {
            const saved = await save(req.session, 'import', {story, reading_id, ...(comprehension_key && {comprehension_key})});
            return res.status(201).json({id: saved.id});
        } catch (err) {
            if (err.code !== 11000) throw err;
            const existing = await stories.findOne({user_id, history_version, reading_id}, {projection: {_id: 1}});
            if (!existing) throw err;
            return res.json({id: existing._id});
        }
    });

    app.get('/api/reviews', authorize, async (req, res) => {
        res.json(await userReviews(db, req.session.user_id));
    });

    app.get('/api/reviews/flash', authorize, async (req, res) => {
        const {user_id} = req.session;
        const rawLimit = req.query.limit === undefined ? 8 : Number(req.query.limit);
        if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 10) {
            throw badInput('闪练词数须为 1–10。');
        }
        const reviews = await userReviews(db, user_id);
        const candidates = reviews.mastery.filter(item =>
            item.is_due || item.level === 'struggling' || item.level === 'learning' ||
            (item.level === 'familiar' && item.wrong_count > 0)
        ).slice(0, rawLimit * 2);

        if (!candidates.length) {
            return res.json({items: [], due_count: 0, total_available: 0});
        }

        const variants = inputWordVariants(candidates.map(item => item.word));
        const [docs, recentSnapshots] = await Promise.all([
            stories.find(
                {user_id, $or:[{input_words: {$in: variants}}, {practice_words: {$in: variants}}]},
                {projection: {source: 1, created_at: 1, story: 1, practice_words: 1}}
            ).sort({created_at: -1, _id: -1}).limit(60).toArray(),
            db.collection('study_snapshots').find(
                {user_id},
                {projection: {'items.spelling': 1}}
            ).sort({study_date: -1}).limit(7).toArray(),
        ]);

        const candidatePool = [
            ...reviews.mastery.map(item => item.word),
            ...recentSnapshots.flatMap(snap => (snap.items ?? []).map(item => item?.spelling).filter(Boolean)),
        ];

        const cards = [];
        for (const candidate of candidates) {
            if (cards.length >= rawLimit) break;
            let chosen = null;
            for (const doc of docs) {
                const sentences = extractStorySentencesForWord(doc, candidate.word);
                if (!sentences.length) continue;
                chosen = sentences.find(item => Boolean(item.zh)) ?? sentences[0];
                break;
            }
            if (!chosen) continue;
            const distractors = pickDistractors(chosen.surface, 3, {
                exclude: [chosen.headword, ...(chosen.forms ?? [])],
                candidatePool,
            });
            cards.push({
                word: chosen.headword,
                surface: chosen.surface,
                ...(chosen.forms ? {forms: chosen.forms} : {}),
                meaning: chosen.meaning,
                zh: chosen.zh,
                segments: chosen.segments,
                options: shuffleChoices([chosen.surface, ...distractors]),
                story_id: chosen.story_id,
                story_title: chosen.story_title,
                is_due: candidate.is_due,
                level: candidate.level,
            });
        }

        res.json({
            items: cards,
            due_count: cards.filter(card => card.is_due).length,
            total_available: reviews.flash_available,
        });
    });

    app.post('/api/vocabulary/flash', authorize, async (req,res) => {
        const words = selectedWords(req.body?.words);
        const rows = req.body.paper===true ? await paperPractice(db,req.session,words,req.body.sources)
            : (await vocabulary(db,req.session,plainModelParagraph,words)).items;
        const items = rows.map(row => {
            if (!row.contexts.length) throw badInput('该词暂无可用原句，请重新选词。');
            const source = row.contexts[Math.floor(Math.random()*row.contexts.length)];
            const card = drillCard(row,source);
            if (source.paper_id) card.paper = {id:source.paper_id,revision:source.revision,scope:source.scope};
            const choices = pickDistractors(card.surface,3,{exclude:[row.word,row.headword],candidatePool:words});
            return {...card,options:shuffleChoices([card.surface,...choices])};
        });
        res.json({items,due_count:items.filter(i=>i.is_due).length,total_available:items.length});
    });

    app.post('/api/reviews/flash', authorize, async (req, res) => {
        const {user_id, history_version} = req.session;
        const {attempt_id, items} = req.body ?? {};
        if (typeof attempt_id !== 'string' || !/^[a-z0-9-]{8,80}$/i.test(attempt_id) ||
            !Array.isArray(items) || items.length < 1 || items.length > 10) {
            throw badInput('闪练编号或答案列表无效。');
        }
        await assertSessionWritable(req.session);

        const storyIds = [];
        const seenStoryIds = new Set();
        for (const item of items) {
            if (!item || typeof item !== 'object') throw badInput('闪练答案项格式无效。');
            const word = text(item.word, 60, '目标词');
            if (!isTargetWord(word)) throw badInput(`「${word}」须为单个英文词。`);
            if (typeof item.answer !== 'string' || item.answer.length > 120) {
                throw badInput('闪练答案格式无效或超出长度限制。');
            }
            if (typeof item.story_id === 'string' && /^[0-9a-f]{24}$/i.test(item.story_id) && !seenStoryIds.has(item.story_id)) {
                seenStoryIds.add(item.story_id);
                storyIds.push(new ObjectId(item.story_id));
            }
        }

        let selected;
        const paperRound = req.body.paper===true;
        if (paperRound) {
            const rows = await paperPractice(db,req.session,selectedWords(items.map(item=>item.word)),items.map(item=>item.paper));
            selected = rows.map((row,i)=>{
                const source = row.contexts[0];
                const {paper,surface} = items[i];
                if (paper?.id!==source.paper_id || paper.revision!==source.revision || surface!==source.surface) {
                    throw badInput('试卷原句已变更，请重新开始练习。');
                }
                return source;
            });
        } else if (req.body.wordbook === true) {
            const words = selectedWords(items.map(item => item.word));
            const book = await vocabulary(db,req.session,plainModelParagraph,words);
            selected = book.items.map((row,i) => {
                const source = row.contexts.find(c => c.story_id === items[i].story_id && c.sentence === items[i].sentence);
                if (!source) throw badInput('原句已变更，请重新开始练习。');
                return source;
            });
        }
        const referencedStories = !selected && storyIds.length
            ? await stories.find({_id: {$in: storyIds}, user_id}, {projection: {'story.vocabulary': 1}}).toArray()
            : [];
        const vocabByStory = new Map(referencedStories.map(doc => [String(doc._id), doc.story?.vocabulary ?? []]));

        const words = [];
        const answer_items = [];
        const details = [];
        items.forEach((item, idx) => {
            const norm = normalizeWord(item.word);
            const storyVocab = typeof item.story_id === 'string' ? vocabByStory.get(item.story_id) : null;
            const matchedEntry = storyVocab?.find(v => normalizeWord(v.word) === norm) ?? {word: item.word.trim()};
            const expected = selected ? {word:selected[idx].surface} : matchedEntry;
            const singleScore = scoreAnswers([expected], {1: item.answer});
            const correct = singleScore.correct_count === 1;
            const near = !correct && closeSpelling(item.answer, expected);
            words.push(matchedEntry.word);
            answer_items.push({group_id: idx + 1, answer: item.answer, correct});
            details.push({
                group_id: idx + 1,
                word: matchedEntry.word,
                forms: matchedEntry.forms,
                answer: item.answer,
                correct,
                near,
            });
        });

        const correct_count = answer_items.filter(item => item.correct).length;
        const total_count = answer_items.length;
        const ratio = correct_count / total_count;
        const answer_hash = hash(JSON.stringify(items.map(item => paperRound
            ? [normalizeWord(item.word), item.answer, item.paper.id, item.paper.revision, item.surface]
            : selected
            ? [normalizeWord(item.word), item.answer, item.story_id, item.sentence]
            : [normalizeWord(item.word), item.answer])));
        const _id = attemptKey(user_id, 'flash', attempt_id);
        const record = {
            kind: 'flash',
            user_id,
            history_version,
            attempt_id,
            words,
            answer_hash,
            answer_items,
            correct_count,
            total_count,
            ratio,
            checked_at: new Date(),
        };
        const saved = await attempts.findOneAndUpdate({_id}, {$setOnInsert: record}, {
            upsert: true,
            returnDocument: 'after'
        });
        await keepHistoryWrite(db, user_id, history_version, 'practice_sessions', _id);
        if (saved.answer_hash !== answer_hash) {
            throw new HttpError(409, 'attempt_conflict', '该闪练编号已用于另一组答案。');
        }
        if (selected && !paperRound) {
            await stories.bulkWrite(items.map((item,i) => ({updateOne:{
                filter:{_id:new ObjectId(item.story_id),user_id,history_version},
                update:{$addToSet:{practice_words:words[i]}}
            }})));
        }
        invalidateUserReviews(db, user_id);
        const reviews = await userReviews(db, user_id);
        res.json({
            attempt_id,
            checked_at: saved.checked_at,
            correct_count,
            total_count,
            ratio,
            items: details,
            reviews,
        });
    });

    function generationKey(userId, id) {
        if (typeof id !== 'string' || !/^[a-z0-9-]{8,80}$/i.test(id)) throw badInput('无法确认生成进度，请查看练习历史。');
        return hash(JSON.stringify([userId, id]));
    }

    function running(id, task) {
        return {job_id: id, status: 'running', stage: task.saving ? 'saving' : task.stage,
            elapsed: Math.floor((Date.now() - task.started) / 1000)};
    }

    app.get('/api/generate/:id', authorize, async (req, res) => {
        const {id} = req.params;
        const {user_id} = req.session;
        const key = generationKey(user_id, id);
        const task = generations.get(key);
        if (task) return res.json(running(id, task));
        const saved = await stories.findOne({user_id, request_key: key}, {projection: {_id: 1}});
        if (saved) return res.json({job_id: id, status: 'succeeded', id: saved._id});
        const failure = failures.get(key);
        if (failure && Date.now() < failure.until) return res.json({job_id: id, ...failure.result});
        throw new HttpError(404, 'job_not_found', '未找到生成任务，请查看练习历史或使用相同设置重试。');
    });

    app.post('/api/generate/:id/cancel', authorize, async (req, res) => {
        const key = generationKey(req.session.user_id, req.params.id);
        const task = generations.get(key);
        if (task && !task.saving) task.controller.abort();
        res.json({cancelled: Boolean(task && !task.saving)});
    });

    app.post('/api/generate', authorize, async (req, res) => {
        const {user_id} = req.session;
        const {request_id, words, level, style, deep_thinking, topics, background = false} = req.body ?? {};
        if (typeof background !== 'boolean' || (background && request_id === undefined)) {
            throw badInput('无法开始生成，请刷新页面后重试。');
        }
        const key = request_id === undefined ? null : generationKey(user_id, request_id);
        const fingerprint = hash(JSON.stringify([words, level, style, deep_thinking,
            ...(topics === undefined ? [] : [topics])]));
        const conflict = () => new HttpError(409, 'generation_conflict', '本次提交与之前的选词或设置不一致，请刷新后重试。');
        let task = key && generations.get(key);
        if (task && task.fingerprint !== fingerprint) throw conflict();
        if (!task) {
            // Both kinds of caller must see an ID conflict before accepting a replay.
            const lookup = key && stories.findOne({user_id, request_key: key}).then(saved => {
                if (saved && saved.request_hash !== fingerprint) throw conflict();
                return saved;
            });
            const taskDeadline = deep_thinking === true ? thinkingDeadline : regularDeadline;
            task = modelTask(async (current, signal) => {
                const saved = await lookup;
                if (saved) return {id: saved._id, source: saved.source, story: saved.story, created_at: saved.created_at};
                checkGeneration(signal);
                await assertSessionWritable(req.session);
                return withQuota(db, user_id, 'generation', async (reserve, receipt) => {
                    const story = await generateStory(req.body, request, reserve, {
                        db, signal,
                        assertActive: () => assertSessionWritable(req.session),
                        progress: stage => { current.stage = stage; }
                    });
                    checkGeneration(signal);
                    await assertSessionWritable(req.session);
                    // This is the commit point. A late cancel must not undo a saved result.
                    current.saving = true;
                    return save(req.session, 'ai', {
                        ...story, usage_accounted: true, quota_receipts: [receipt],
                        ...(key && {request_key: key, request_hash: fingerprint})
                    });
                });
            }, taskDeadline);
            trackUserTask(db, user_id, task);
            if (key) {
                task.lookup = lookup;
                task.started = Date.now();
                task.stage = 'preparing';
                task.fingerprint = fingerprint;
                failures.delete(key);
                generations.set(key, task);
                task.promise = task.promise.finally(() => generations.delete(key));
                task.promise.catch(error => {
                    if (!task.background) return;
                    const failure = error instanceof HttpError
                        ? {status: error.code === 'generation_cancelled' ? 'cancelled' : 'failed',
                            code: error.code, message: error.message}
                        : {status: 'failed', code: 'service_unavailable', message: '暂时无法生成，请稍后重试。'};
                    if (isServerFault(error)) console.error('Request failed:', failure.code);
                    if (failures.size >= 1000) failures.delete(failures.keys().next().value);
                    failures.set(key, {result: failure, until: Date.now() + 900_000});
                });
            }
        }
        if (background) {
            task.background = true;
            const saved = await task.lookup;
            if (saved) return res.json({job_id: request_id, status: 'succeeded', id: saved._id});
            return res.status(202).json(running(request_id, task));
        }
        const result = await observe(task, res);
        if (!res.destroyed) res.status(201).json(result);
    });

    app.get('/api/generations', authorize, async (req, res) => {
        const page = Number(req.query.page ?? 1);
        if (!Number.isInteger(page) || page < 1 || page > 1000) throw badInput('页码无效。');
        const rows = await stories.find({user_id: req.session.user_id}, {
            projection: {
                'story.title': 1,
                reading_id: 1,
                source: 1,
                input_words: 1,
                created_at: 1
            }
        })
            .sort({created_at: -1, _id: -1}).skip((page - 1) * 20).limit(21).toArray();
        res.json({
            page,
            has_more: rows.length > 20,
            items: rows.slice(0, 20).map(({_id, story, ...row}) => ({id: _id, title: story.title, ...row}))
        });
    });

    app.get('/api/generations/:id', authorize, async (req, res) => {
        const {_id, story, source, created_at, comprehension, reading_position, reading_progress} = await ownStory(db, req.session.user_id, req.params.id);
        const [user, snapshot, reviews] = await Promise.all([
            users.findOne({_id:req.session.user_id},{projection:{reading_words:1,reading_origins:1}}),
            source === 'import' && todayWords(req.session,new Date()),
            source === 'import' && userReviews(db,req.session.user_id)
        ]);
        const saved_sentences = user?.reading_origins?.filter(item => item.story_id === String(_id));
        let reading_marks;
        if (source === 'import') {
            reading_marks = readingMarks(story, snapshot?.items ?? [], reviews.mastery, user?.reading_words, req.session.study_goal?.exam);
        } else if (user?.reading_words?.length) {
            const saved = new Set(user.reading_words);
            const {words} = indexedFields({en_paragraphs:story.paragraphs.map(p => p.en)});
            reading_marks = Object.fromEntries(words.filter(word => saved.has(word)).map(word => [word,['saved']]));
        }
        res.json({id: _id, story, source, created_at, comprehension, reading_position, reading_progress, reading_marks, saved_sentences});
    });

    app.get('/api/vocabulary', authorize, async (req,res) => {
        res.json(await vocabulary(db,req.session,plainModelParagraph));
    });

    app.post('/api/vocabulary/remove', authorize, async (req,res) => {
        res.json(await removeWord(db,req.session,req.body?.word));
    });

    app.post('/api/generations/:id/word', authorize, async (req,res) => {
        const doc = await ownStory(db,req.session.user_id,req.params.id);
        res.json(await bookmarkWord(db,req.session,doc,req.body));
    });

    app.post('/api/generations/:id/words', authorize, async (req,res) => {
        const doc = await ownStory(db,req.session.user_id,req.params.id);
        res.json(await bookmarkReadingWords(db,req.session,doc,req.body?.words));
    });

    app.post('/api/generations/:id/reading-progress', authorize, async (req, res) => {
        const {user_id, history_version} = req.session;
        const position = req.body?.position;
        if (!Number.isInteger(position) || position < 0 || position > 10000) throw badInput('阅读位置无效。');
        const saved = await stories.updateOne({
            _id: storyId(req.params.id), user_id, history_version, source:'import'
        }, {
            $set: {reading_position: position, reading_at: new Date()},
            $max: {reading_progress: position}
        });
        if (!saved.matchedCount) throw new HttpError(404, 'story_not_found', '找不到这篇外刊。');
        res.json({ok: true});
    });

    app.post('/api/generations/:id/comprehension', authorize, async (req, res) => {
        const doc = await storedStory(db, req.session.user_id, req.params.id);
        res.json(await gradeReading(stories, doc, req.session, req.body));
    });

    app.post('/api/reading/history', authorize, async (req,res) => {
        res.json(await readingHistory(stories, req.session, req.body));
    });

    app.post('/api/generations/:id/paragraphs/:index/translate', authorize, async (req, res) => {
        const index = Number(req.params.index);
        const {user_id} = req.session;
        const {_id, story, source} = await storedStory(db, user_id, req.params.id);
        const raw = Number.isInteger(index) && index >= 0 ? story.paragraphs[index] : undefined;
        if (!raw) throw new HttpError(404, 'paragraph_not_found', '找不到这一段英文。');
        // Match the original database value when writing, even if rendering strips Markdown.
        const paragraph = source === 'ai' ? plainModelParagraph(raw) : raw;
        const existing = readingSentences(paragraph);
        if (existing.every(({zh}) => zh)) return res.json({sentences: existing});

        const key = `${_id}:${index}`;
        let task = translations.get(key);
        if (!task) {
            task = modelTask((current, signal) => withQuota(db, user_id, 'translation', async (reserve, receipt) => {
                await assertSessionWritable(req.session);
                const sentences = await translateReadingParagraph(paragraph, reserve, request, {db, signal});
                checkGeneration(signal);
                await assertSessionWritable(req.session);
                current.saving = true;
                const field = `story.paragraphs.${index}.sentences`;
                const updated = await stories.updateOne({
                    _id, user_id, [`story.paragraphs.${index}`]: raw
                }, {$set: {[field]: sentences}, $push: {quota_receipts: receipt}});
                if (!updated.matchedCount) {
                    throw new HttpError(409, 'paragraph_changed', '段落已更新或删除，请刷新后查看译文。');
                }
                return sentences;
            }), regularDeadline);
            trackUserTask(db, user_id, task);
            task.promise = task.promise.finally(() => translations.delete(key));
            translations.set(key, task);
        }
        const sentences = await observe(task, res);
        if (!res.destroyed) res.json({sentences});
    });

    app.post('/api/generations/:id/feedback', authorize, async (req, res) => {
        const {user_id, history_version = 0} = req.session;
        const {category, note} = req.body ?? {};
        if (!['translation', 'meaning', 'answer', 'other'].includes(category)) throw badInput('请选择反馈类型。');
        const description = text(note, 500, '问题描述', category !== 'other');
        const {_id: generation_id, story} = await storedStory(db, user_id, req.params.id);
        const _id = hash(JSON.stringify([user_id, String(generation_id), category]));
        const feedback = db.collection('story_feedback');
        // A repeat submission edits this user's report, without storing the article.
        await feedback.updateOne({_id}, {$set: {user_id, generation_id, history_version,
            title: story.title, category, note: description, updated_at: new Date()}}, {upsert: true});
        await keepHistoryWrite(db, user_id, history_version, 'story_feedback', _id);
        if (!await stories.findOne({_id: generation_id, user_id}, {projection: {_id: 1}})) {
            await feedback.deleteOne({_id});
            throw new HttpError(404, 'story_not_found', '找不到这篇短文。');
        }
        res.json({ok: true});
    });

    app.post('/api/generations/:id/delete', authorize, async (req, res) => {
        const generation_id = storyId(req.params.id);
        const {user_id} = req.session;
        const deleted = await stories.deleteOne({_id: generation_id, user_id});
        if (deleted.deletedCount) {
            await db.collection('cet_training').deleteOne({_id:generation_id,user_id});
            for (const name of ['paper_attempts','paper_drills']) {
                await db.collection(name).deleteMany({paper_id:generation_id,user_id});
            }
        }
        await attempts.deleteMany({generation_id, user_id});
        await users.updateOne({_id:user_id},{$pull:{reading_origins:{story_id:String(generation_id)}}});
        await db.collection('story_feedback').deleteMany({generation_id, user_id});
        invalidateUserReviews(db, user_id);
        res.json({ok: true});
    });

    app.get('/api/generations/:id/practice', authorize, async (req, res) => {
        const {user_id} = req.session;
        const {_id: generation_id} = await ownStory(db, user_id, req.params.id);
        const items = await attempts.find({user_id, generation_id}, {
            projection: {
                _id: 0,
                user_id: 0,
                generation_id: 0,
                answer_hash: 0,
                words: 0,
                history_version: 0,
            }
        })
            .sort({checked_at: -1}).limit(30).toArray();
        res.json({items});
    });

    app.get('/api/generations/:id/practice/:attempt/mistakes', authorize, async (req, res) => {
        const {user_id} = req.session;
        const {_id, story} = await ownStory(db, user_id, req.params.id);
        const saved = await attempts.findOne({
            _id: attemptKey(user_id, _id, req.params.attempt), user_id, generation_id: _id
        }, {projection: {answer_items: 1, words: 1}});
        if (!saved) throw new HttpError(404, 'practice_not_found', '找不到这次练习记录。');
        const words = saved.answer_items.filter(item => !item.correct)
            .map(item => saved.words?.[item.group_id - 1] ?? story.vocabulary[item.group_id - 1].word);
        res.json({words});
    });

    app.post('/api/generations/:id/practice', authorize, async (req, res) => {
        const {user_id, history_version} = req.session;
        const {_id: generation_id, story, source} = await ownStory(db, user_id, req.params.id);
        const {attempt_id, answers, positions} = req.body ?? {};
        let blanks;
        if (positions !== undefined) {
            blanks = source === 'import' && readingBlanks(readingTokens(story), positions);
            if (!blanks) throw badInput('请选择原文中 1–30 个不同的词，按出现顺序作答。');
        }
        // Custom blanks test the surface form, but review the original headword.
        const vocabulary = blanks?.map(({text}) => ({word:text})) ?? story.vocabulary;
        if (typeof attempt_id !== 'string' || !/^[a-z0-9-]{8,80}$/i.test(attempt_id) || !answers || typeof answers !== 'object' || Array.isArray(answers)) {
            throw badInput('练习编号或答案无效。');
        }
        for (const [key, answer] of Object.entries(answers)) {
            if (!/^[1-9]\d*$/.test(key) || Number(key) > vocabulary.length || typeof answer !== 'string' || answer.length > 120) {
                throw badInput('答案包含未知空格或超出长度限制。');
            }
        }
        const score = scoreAnswers(vocabulary, answers);
        const words = (blanks ?? vocabulary).map(({word}) => word);
        const values = score.answer_items.map(item => item.answer);
        const answer_hash = hash(JSON.stringify(blanks ? [positions, values] : values));
        const _id = attemptKey(user_id, generation_id, attempt_id);
        const record = {user_id, history_version, generation_id, attempt_id, words, ...(blanks && {positions}), answer_hash, ...score, checked_at: new Date()};
        const saved = await attempts.findOneAndUpdate({_id}, {$setOnInsert: record}, {
            upsert: true,
            returnDocument: 'after'
        });
        if (saved.answer_hash !== answer_hash) throw new HttpError(409, 'attempt_conflict', '该练习编号已用于另一组答案。');
        const owner = {_id:generation_id, user_id, history_version};
        const exists = blanks
            ? (await stories.updateOne(owner, {$addToSet:{practice_words:{$each:words}}})).matchedCount
            : await stories.findOne(owner, {projection:{_id:1}});
        if (!exists) {
            await attempts.deleteOne({_id});
            throw new HttpError(404, 'story_not_found', '找不到这篇短文。');
        }
        await keepHistoryWrite(db, user_id, history_version, 'practice_sessions', _id);
        invalidateUserReviews(db, user_id);
        res.json({...score, attempt_id, checked_at: saved.checked_at});
    });
}
