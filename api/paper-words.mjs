import {ObjectId} from 'mongodb';
import {examNames} from '../shared/exam-paper.mjs';
import {isTargetWord, normalizeWord} from '../shared/cloze.mjs';
import {keepHistoryWrite} from './account-data.mjs';
import {findWord} from './dictionary.mjs';
import {badInput, HttpError} from './errors.mjs';
import {mistakeHistory} from './paper-mistakes.mjs';
import {paperTerms} from './paper-terms.mjs';
import {userReviews} from './reviews.mjs';
import {originalSheets} from './training-papers.mjs';

const collection = 'paper_word_lists';
const owner = ({user_id,history_version})=>({user_id,history_version});
const unavailable = ()=>new HttpError(404,'paper_words_missing','请先交卷，或重新选择仍可访问的试卷。');
const changed = ()=>new HttpError(409,'paper_words_changed','试卷或复练清单已变更，请刷新后再试。');
const identity = (id,revision)=>id+':'+revision;

// Recheck visibility and revision on every read, including when grading a vocabulary round.
// No quotations, answers or private metadata are copied into the saved list.
async function* submitted(db,session,{scope,ids}) {
    const mine = owner(session);
    const history = await mistakeHistory(db,{...mine,...(ids && {paper_id:{$in:ids}})},{includeSubmitted:true});
    const available = [...history.values()].filter(g=>g.submittedKeys && !g.training && !g.active);
    if (!available.length) return;
    const filter = {_id:{$in:available.map(g=>g.paper_id)}};
    const projection = {title:1,edition:1,year:1,exam:1,sheet:1,revision:1,solutions:1};
    for (const source of scope==='queue' || scope==='all' || !scope ? ['public','private','training'] : [scope]) {
        const papers = source==='public' ?
            db.collection('exam_papers').find({...filter,state:'published','sheet.0':{$exists:true}},{projection}) :
            source==='private' ? db.collection('private_papers').find({...filter,...mine,ready:true},{projection}) :
            originalSheets(filter._id.$in);
        for await (const paper of papers) {
            const id = identity(paper._id,paper.revision);
            const record = history.get(id);
            if (record?.submittedKeys && !record.training && !record.active) {
                // A submitted section unlocks only its own vocabulary, never the rest of the paper.
                const visible = record.whole ? paper : {...paper,sheet:paper.sheet.filter(s=>
                    s.questions.every(q=>record.submittedNumbers?.has(q.number)))};
                yield {paper:visible,source,id,mistakes:record.questions,keys:record.submittedKeys};
            }
        }
    }
}

function filters(query) {
    const {scope='public',exam,year,paper,revision} = query;
    if (!['all','public','private','training','queue'].includes(scope)) throw badInput('请选择试卷来源。');
    if (exam && (typeof exam!=='string' || !Object.hasOwn(examNames,exam))) throw badInput('请选择考试。');
    if (year && (typeof year!=='string' || !/^(19\d\d|20\d\d|2100)$/.test(year))) throw badInput('请选择年份。');
    if (paper!==undefined || revision!==undefined) {
        if (typeof paper!=='string' || !ObjectId.isValid(paper) || typeof revision!=='string' ||
            !/^[1-9]\d*$/.test(revision)) throw badInput('请选择有效的试卷版本。');
        return {scope,ids:[new ObjectId(paper)],revision:Number(revision)};
    }
    return {scope,exam,year:Number(year)};
}

async function list(db,session,filter,requested,origins) {
    const saved = await db.collection(collection).find({...owner(session),
        ...(requested && {words:{$in:requested}}),...(filter.ids && {paper_id:{$in:filter.ids}})}).toArray();
    const lists = new Map(saved.map(s=>[identity(s.paper_id,s.revision),new Set(s.words)]));
    const queue = filter.scope==='queue';
    const ids = filter.ids ?? (queue ? saved.map(s=>s.paper_id) : undefined);
    const years = new Set();
    let paperCount=0, title;
    const rows = new Map();
    for await (const {paper,source,id,mistakes,keys} of submitted(db,session,{scope:filter.scope,ids})) {
        const {exam,year,revision} = paper;
        const selected = lists.get(id);
        if ((filter.revision && filter.revision!==revision) || (queue && !selected?.size) ||
            (filter.exam && exam!==filter.exam)) continue;
        years.add(year);
        if (filter.year && year!==filter.year) continue;
        paperCount++;
        if (filter.ids) title=paper.title;
        for (const term of paperTerms(paper,mistakes,keys).values()) {
            const {word,count,wrong,priority} = term;
            const queued = selected?.has(word) ?? false;
            if ((queue && !queued) || (requested && !requested.includes(word)) ||
                (origins && origins.get(word)!==id)) continue;
            if (!rows.has(word)) rows.set(word,{word,forms:new Set(),frequency:0,papers:0,wrong:0,pending:0,
                stats:new Map(),priority:-1,queued:false,meaning:findWord(word)?.meaning ?? null});
            const row = rows.get(word);
            for (const form of term.forms) row.forms.add(form);
            row.frequency+=count;
            row.papers++;
            row.wrong+=wrong.size;
            row.pending+=[...wrong.values()].filter(resolved=>!resolved).length;
            row.queued ||= queued;
            const key = exam+':'+year;
            if (!row.stats.has(key)) row.stats.set(key,{exam,year,count:0});
            row.stats.get(key).count+=count;
            if (priority>row.priority || (priority===row.priority && year>row.source.year)) {
                row.priority=priority;
                row.source={...term.source,scope:source,paper_id:paper._id,revision,exam,year,title:paper.title,
                    edition:paper.edition,numbers:[...wrong.keys()]};
            }
        }
    }
    if (filter.ids && !paperCount) throw unavailable();
    const items = [...rows.values()].map(({forms,stats,priority,...row})=>({...row,forms:[...forms],
        stats:[...stats.values()].sort((a,b)=>b.year-a.year || a.exam.localeCompare(b.exam))}))
        .sort((a,b)=>b.frequency-a.frequency || a.word.localeCompare(b.word));
    return {items,years:[...years].sort((a,b)=>b-a),paperCount,title};
}

export async function paperPractice(db,session,words,sources) {
    // Pin the example the student selected, including when the same word is saved in multiple years.
    let origins;
    if (sources!==undefined) {
        if (!Array.isArray(sources) || sources.length!==words.length) throw badInput('请选择对应的试卷原句。');
        origins = new Map(words.map((word,i)=>{
            const {id,revision} = sources[i] ?? {};
            if (typeof id!=='string' || !ObjectId.isValid(id) || !Number.isSafeInteger(revision)) {
                throw badInput('请选择有效的试卷版本。');
            }
            return [word,identity(id,revision)];
        }));
    }
    const {items} = await list(db,session,{scope:'queue'},words,origins);
    const reviews = await userReviews(db,session.user_id);
    const byWord = new Map(items.map(item=>[item.word,item]));
    return words.map(word=>{
        const item = byWord.get(word);
        if (!item) throw changed();
        const {source,meaning} = item;
        return {word,headword:word,mastery:reviews.mastery.find(m=>m.key===word),
            contexts:[{...source,meaning,paper_id:String(source.paper_id)}]};
    });
}

function wordKey(value) {
    if (typeof value!=='string' || value.length>60 || !isTargetWord(value)) throw badInput('请选择有效的英文词。');
    return normalizeWord(value);
}

export function registerPaperWords(app,db,authorize,training) {
    const base = '/api/paper-words';
    const lists = db.collection(collection);
    app.get(base,authorize,async (req,res)=>{
        const filter = filters(req.query);
        await training.expire(owner(req.session));
        res.json(await list(db,req.session,filter));
    });
    app.post(base,authorize,async (req,res)=>{
        const {action,items} = req.body ?? {};
        if (!Array.isArray(items) || !items.length || items.length>1000) throw badInput('每批请选择 1–1000 个词。');
        const mine = owner(req.session);
        if (action==='remove') {
            const words = [...new Set(items.map(wordKey))];
            await lists.updateMany({...mine,words:{$in:words}},{$pull:{words:{$in:words}}});
            await lists.deleteMany({...mine,words:{$size:0}});
            return res.json({ok:true});
        }
        if (action!=='add') throw badInput('请选择复练清单操作。');
        const groups = new Map();
        for (const item of items) {
            const {paper_id,revision,word} = item ?? {};
            if (typeof paper_id!=='string' || !ObjectId.isValid(paper_id) || !Number.isSafeInteger(revision)) throw badInput('请选择试卷。');
            const id = identity(paper_id,revision);
            if (!groups.has(id)) groups.set(id,{paper_id:new ObjectId(paper_id),revision,words:new Set()});
            groups.get(id).words.add(wordKey(word));
        }
        // Validate the entire batch before writing even one group.
        const ids = [...groups.values()].map(g=>g.paper_id);
        const valid = [];
        for await (const {paper,id} of submitted(db,req.session,{ids})) {
            const group = groups.get(id);
            if (!group) continue;
            const terms = paperTerms(paper);
            for (const word of group.words) if (!terms.has(word)) throw badInput('请从试卷中选择出现过的单词。');
            valid.push(group);
        }
        if (valid.length!==groups.size) throw unavailable();
        for (const {paper_id,revision,words} of valid) {
            const record = await lists.findOneAndUpdate({...mine,paper_id,revision},
                {$addToSet:{words:{$each:[...words]}}},{upsert:true,returnDocument:'after',projection:{_id:1}});
            await keepHistoryWrite(db,mine.user_id,mine.history_version,collection,record._id);
        }
        res.json({ok:true});
    });
}
