import {readingDifficulty, indexedFields} from './library.mjs';
import {readingSentences} from '../../shared/cloze.mjs';
import {studyDate} from '../study.mjs';
import {HttpError, badInput} from '../errors.mjs';

function mistakes(doc) {
    const errors = {...doc.reading_errors};
    doc.comprehension?.items.forEach(({selected, answer}, i) => {
        if (selected !== answer) errors[i] = {selected, at:doc.comprehension.checked_at};
    });
    return errors;
}

export async function gradeReading(stories, doc, session, body) {
    const {user_id, history_version} = session;
    const {_id, comprehension_key:key, comprehension:prior} = doc;
    if (!key?.length) throw new HttpError(404, 'questions_missing', '该篇文章暂无阅读理解题。');
    const retry = body?.retry !== undefined;
    const indexes = key.map((_,i) => i).filter(i => !retry || prior?.items[i].selected !== key[i].answer);
    if (retry && (!prior || !indexes.length || body.retry !== prior.checked_at.toISOString())) {
        throw new HttpError(409, 'score_changed', '作答记录已更新，请刷新后重试。');
    }
    const answers = body?.answers;
    if (!Array.isArray(answers) || answers.length !== indexes.length || !answers.every(a => ['A','B','C','D'].includes(a))) {
        throw badInput('请完成所有阅读理解题。');
    }
    const items = key.map((q,i) => ({...q,selected:prior?.items[i].selected}));
    indexes.forEach((n,i) => {items[n].selected = answers[i];});
    const checked_at = new Date(Math.max(Date.now(), prior ? +prior.checked_at + 1 : 0));
    const comprehension = {items, correct:items.filter(q => q.selected === q.answer).length, checked_at};
    // Promote pre-V6 mistakes before replacing the last grade.
    const reading_errors = mistakes({comprehension, reading_errors:mistakes(doc)});
    const saved = await stories.updateOne({_id, user_id, history_version,
        'comprehension.checked_at':prior?.checked_at ?? {$exists:false}},
        {$set:{comprehension, reading_errors}});
    if (!saved.matchedCount) throw new HttpError(409, 'score_changed', '作答记录已更新，请刷新后重试。');
    return comprehension;
}

export async function readingHistory(stories, {user_id,history_version}, body = {}) {
    const {q='', date='', level='', difficulty='', mistakes:onlyErrors=false, page=1} = body ?? {};
    if (typeof q !== 'string' || q.length > 100 || typeof date !== 'string' || (date && !/^\d{4}-\d\d-\d\d$/.test(date)) ||
        !['','基础','进阶','挑战'].includes(difficulty) || typeof level !== 'string' || level.length > 20 || typeof onlyErrors !== 'boolean' || !Number.isSafeInteger(page) || page < 1) {
        throw badInput('请检查阅读筛选条件。');
    }
    const filter = {user_id,history_version,source:'import'};
    if (onlyErrors) filter.comprehension = {$exists:true};
    if (level) filter['story.level'] = level === '未分级' ? {$in:[null,'']} : level;
    const needle = q.trim().toLowerCase();
    const contains = text => text?.toLowerCase().includes(needle);
    const limit = 12;
    let skip = (page-1)*limit;
    const items = [];
    // Search only the reader's saved copies. Never return an ungraded answer key.
    const cursor = stories.aggregate([
        {$match:filter},
        {$project:{'story.title':1,'story.attribution':1,'story.level':1,'story.paragraphs':1,
            'story.questions':1,comprehension:1,reading_errors:1,at:{$ifNull:['$reading_at','$created_at']}}},
        {$sort:{at:-1,_id:-1}}
    ],{allowDiskUse:true});
    for await (const doc of cursor) {
        const day = studyDate(doc.at);
        if (date && date !== day) continue;
        const errors = Object.entries(mistakes(doc));
        if (onlyErrors && !errors.length) continue;
        const {title,level,attribution,paragraphs,questions} = doc.story;
        const publication = attribution?.publication || '我的导入';
        const lines = paragraphs.flatMap(p => p.sentences?.length ? p.sentences : readingSentences(p));
        const sentence = needle ? lines.findIndex(line => contains(line.en)) + 1 : 0;
        if (needle && !sentence && ![title,attribution?.original_title,publication].some(contains)) continue;
        const band = readingDifficulty(indexedFields({en_paragraphs:paragraphs.map(p => p.en)}).words);
        if (difficulty && difficulty !== band) continue;
        if (skip > 0) { skip--; continue; }
        if (items.length === limit) return {items,has_more:true};
        items.push({id:String(doc._id), title, publication, level, difficulty:band, date:day, sentence, excerpt:lines[sentence-1]?.en,
            errors:errors.map(([i,wrong]) => {
                const item = doc.comprehension.items[i];
                return {...questions[i], number:Number(i)+1, ...wrong, answer:item.answer, explanation:item.explanation,
                    evidence:item.evidence, quote:lines[item.evidence-1]?.en, resolved:item.selected === item.answer};
            })});
    }
    return {items,has_more:false};
}
