import express from 'express';
import {ObjectId} from 'mongodb';
import {isDeepStrictEqual} from 'node:util';
import {hasAnswerMarker, paperKinds, paperSolutions, splitExamDocument, studentSections} from '../shared/exam-paper.mjs';
import {pageSize, paperInput, paperQuery} from './paper-input.mjs';
import {keepHistoryWrite} from './account-data.mjs';
import {badInput, HttpError, text} from './errors.mjs';

const collection = 'private_papers';
const owner = ({user_id,history_version})=>({user_id,history_version});
const missing = ()=>new HttpError(404,'private_paper_missing','找不到这份私密试卷。');
const stale = ()=>new HttpError(409,'private_paper_changed','这份私密试卷已更新，请重新打开后再操作。');
const summary = {title:1,edition:1,exam:1,year:1,revision:1,private:1,published_count:1};

// Never load the editable originals into a student attempt or the mistake book.
export function privatePaper(db,session,_id,revision,withImages) {
    return db.collection(collection).findOne({
        ...owner(session),_id,ready:true,...(revision!==undefined && {revision})
    },{projection:{...summary,sheet:1,keys:1,solutions:1,...(withImages && {'images.number':1,'images.data':1})}});
}

export function privateMistakes(db,session,ids) {
    return db.collection(collection).find({...owner(session),ready:true,_id:{$in:ids}},
        {projection:{...summary,'sheet.title':1,'sheet.kind':1,'sheet.questions.number':1,'sheet.questions.stem':1}}).toArray();
}

function prepare(body,current) {
    const doc = splitExamDocument(text(body.source,60000,'原文与题目'));
    if (doc.answers && text(body.answers,12000,'参考答案',true)) throw badInput('题面和答案栏都有答案，请只保留一份。');
    const {fields,parsed} = paperInput({...body,source:doc.source,answers:doc.answers || body.answers},current);
    const ready = body.ready===true;
    const kinds = new Set(parsed.sections.map(s=>s.kind ?? 'reading'));
    if (kinds.has('writing') && kinds.has('translation')) kinds.add('whole');
    for (const section of parsed.sections) if (section.mode) kinds.add(section.mode);
    const data = {...fields,ready,private:true,kinds:[...kinds],updated_at:new Date()};
    if (!ready) return data;
    if (!parsed.count || parsed.issues.length) throw badInput('请先处理预览中的校对问题，或保存为草稿。');
    if ([fields.title,fields.edition].some(hasAnswerMarker)) throw badInput('试卷名称或卷别疑似包含答案，请检查。');
    const indices = parsed.sections.map((_,i)=>i);
    const keys = {};
    for (const section of parsed.sections) {
        if (section.kind==='writing' || section.kind==='translation') continue;
        for (const q of section.questions) keys[q.number]=q.answer;
    }
    return {...data,published_count:parsed.count,sheet:studentSections(parsed.sections,indices),
        keys,solutions:paperSolutions(parsed.sections,indices,true,true)};
}

export function registerPrivatePapers(app,db,authorize,training) {
    const papers = db.collection(collection);
    const base = '/api/private-papers';
    app.get(base,authorize,async (req,res)=>{
        const {filter,page} = paperQuery(req.query);
        const {kind} = req.query;
        if (kind) {
            if (typeof kind!=='string' || !Object.hasOwn(paperKinds,kind)) throw badInput('请选择题型。');
            filter.kinds=kind;
        }
        const mine = owner(req.session);
        const query = {...mine,...filter};
        const projection = {...summary,version:1,ready:1,kinds:1,issues:1,count:1,answered:1,updated_at:1};
        const [items,total,years] = await Promise.all([
            papers.find(query,{projection}).sort({updated_at:-1,_id:-1}).skip((page-1)*pageSize).limit(pageSize).toArray(),
            papers.countDocuments(query),papers.distinct('year',mine)
        ]);
        await training.addProgress(req.session,items.filter(item=>item.ready));
        res.json({items,total,pages:Math.ceil(total/pageSize),years:years.sort((a,b)=>b-a)});
    });

    async function original(session,id) {
        if (typeof id!=='string' || !ObjectId.isValid(id)) throw missing();
        const item = await papers.findOne({...owner(session),_id:new ObjectId(id)},
            {projection:{user_id:0,history_version:0,sheet:0,solutions:0,keys:0,digest:0}});
        if (!item) throw missing();
        return item;
    }

    app.get(base+'/:id',authorize,async (req,res)=>{
        const paper = await original(req.session,req.params.id);
        if (paper.ready) await training.requireInactive(req.session,paper);
        res.json(paper);
    });

    app.post(base,authorize,express.json({limit:'9mb'}),async (req,res)=>{
        const body = req.body ?? {};
        const {action,id,version} = body;
        if (!['create','save','delete'].includes(action)) throw badInput('请选择有效的私密试卷操作。');
        const mine = owner(req.session);
        const current = action==='create' ? null : await original(req.session,id);
        if (current && version!==current.version) throw stale();
        const filter = current && {...mine,_id:current._id,version};
        if (action==='delete') {
            if (body.confirmed!==true) throw badInput('请确认删除试卷和全部作答记录。');
            if (!(await papers.deleteOne(filter)).deletedCount) throw stale();
            await Promise.all(['paper_attempts','paper_drills','paper_word_lists'].map(name=>
                db.collection(name).deleteMany({...mine,paper_id:current._id})));
            return res.json({ok:true});
        }
        if (current?.ready) await training.requireInactive(req.session,current);
        const data = prepare(body,current);
        // Metadata edits use a separate version so renaming never loses a score.
        const changed = current && ['ready','exam','source','answers','images'].some(k=>!isDeepStrictEqual(current[k],data[k]));
        const paper = {...mine,...data,_id:current?._id ?? new ObjectId(),created_at:current?.created_at ?? data.updated_at,
            version:(current?.version ?? 0)+1,revision:current ? current.revision+Number(changed) : 1};
        try {
            if (!current) await papers.insertOne(paper);
            else if (!(await papers.replaceOne(filter,paper)).matchedCount) throw stale();
        } catch (err) {
            if (err.code===11000) throw new HttpError(409,'private_paper_duplicate','你的私密题库已有相同题面，请打开原卷编辑。');
            throw err;
        }
        await keepHistoryWrite(db,mine.user_id,mine.history_version,collection,paper._id);
        if (changed) await db.collection('paper_word_lists').deleteMany({...mine,paper_id:paper._id,revision:{$lt:paper.revision}});
        res.json({id:paper._id,version:paper.version,revision:paper.revision,ready:paper.ready});
    });
}
