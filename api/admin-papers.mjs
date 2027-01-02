import {trainingPaper, paperInfo, registerTrainingPapers, registerPostgraduateExample} from './training-papers.mjs';
import {cetSamples} from './cet-samples.mjs';
import {cetWholeExample} from './cet-whole-example.mjs';
import {paperAttempts} from './paper-attempts.mjs';
import {ObjectId} from 'mongodb';
import express from 'express';
import {pageSize, paperInput, paperQuery} from './paper-input.mjs';
import {registerPrivatePapers} from './private-papers.mjs';
import {registerPaperWords} from './paper-words.mjs';
import {hasAnswerMarker, paperStates, parsePaper, studentSections, paperSolutions} from '../shared/exam-paper.mjs';
import {recordAdminAudit} from './admin-audit.mjs';
import {badInput, HttpError, text} from './errors.mjs';

const conflict = () => new HttpError(409, 'paper_changed', '试卷已被修改或移除，请重新打开后再操作。');
const summary = {source: 0, answers: 0, filename: 0, answer_filename: 0, digest: 0, images: 0, sheet: 0, solutions: 0, rights_note: 0, withdrawal_reason: 0};

function publication(current, body, now) {
    if (body.confirmed !== true) throw badInput('请确认题面和配图已获准向学生公开，且不含答案。');
    const rights_note = text(body.rights_note, 240, '题面和配图的授权来源');
    if ([current.title, current.edition].some(hasAnswerMarker)) throw badInput('试卷名称或卷别疑似包含答案，请恢复为草稿后核对。');
    const parsed = parsePaper(current.source, current.answers, current.images?.map(image => image.number), current.exam);
    if (!parsed.count || parsed.issues.length) throw badInput('试卷存在校对问题，请恢复为草稿并重新校对。');
    const indices = body.sections;
    if (!Array.isArray(indices) || !indices.length || indices.length > parsed.sections.length ||
        indices.some(i => !Number.isInteger(i) || i < 0 || i >= parsed.sections.length) ||
        new Set(indices).size !== indices.length) throw badInput('请选择有效的发布篇章。');
    const sheet = studentSections(parsed.sections, indices);
    return {
        state: 'published', published_at: now, rights_note, sheet,
        solutions:paperSolutions(parsed.sections,indices,body.share_explanations===true,body.share_translations===true),
        published_sections: [...indices].sort((a,b) => a-b),
        published_count: sheet.reduce((n,s) => n + s.questions.length, 0)
    };
}

const published = {state: 'published', 'sheet.0': {$exists:true}};
const studentFields = {exam:1, year:1, edition:1, title:1, revision:1, published_at:1, published_count:1};

export function registerStudentPapers(app, db, authorize) {
    const papers = db.collection('exam_papers');
    const training = paperAttempts(app, db, authorize, published);
    registerTrainingPapers(app,db,authorize,training);
    registerPrivatePapers(app,db,authorize,training);
    registerPaperWords(app,db,authorize,training);
    app.get('/api/papers', authorize, async (req,res) => {
        const {filter, page} = paperQuery(req.query);
        const visible = {...filter, ...published};
        const [items, total, years] = await Promise.all([
            papers.find(visible, {projection:studentFields}).sort({year:-1, published_at:-1, _id:-1})
                .skip((page-1)*pageSize).limit(pageSize).toArray(),
            papers.countDocuments(visible),
            papers.distinct('year', published)
        ]);
        await training.addProgress(req.session,items);
        res.json({items, total, pages:Math.ceil(total/pageSize), years:years.sort((a,b) => b-a)});
    });

    app.get('/api/papers/:id', authorize, async (req,res) => {
        const {id} = req.params;
        const {revision} = req.query;
        const paper = ObjectId.isValid(id) && (await papers.findOne({
            ...published, _id:new ObjectId(id),
            ...(revision !== undefined && {revision:Number(revision)})
        }, {projection:{...studentFields, sheet:1, solutions:1, 'images.number':1, 'images.data':1}}) ??
            await trainingPaper(db,req.session,new ObjectId(id),revision===undefined ? undefined : Number(revision),true));
        if (!paper) throw new HttpError(404, 'paper_unavailable', '试卷已下架或版本已更新，请返回试卷库。');
        const {images = [], attribution} = paper;
        const detail = await training.detail(req.session, paper, req.query);
        const numbers = new Set(detail.sections.flatMap(section => section.questions.map(q => q.number)));
        res.json({...paperInfo(paper), attribution, ...detail,
            ...(detail.focus && {minutes:undefined,published_count:numbers.size}),
            images:images.filter(image => numbers.has(image.number))});
    });
}

export function registerAdminPapers(app, db, requireAdmin) {
    const papers = db.collection('exam_papers');
    const base = '/api/admin/papers';

    registerPostgraduateExample(app,requireAdmin);
    app.get('/api/admin/cet-example',requireAdmin,(req,res)=>{
        if (req.query.type==='whole') {
            if (!['cet4','cet6'].includes(req.query.exam)) throw badInput('请选择四级或六级。');
            return res.json(cetWholeExample(req.query.exam));
        }
        const examples = cetSamples.filter(sample=>sample.exam==='cet4');
        res.json({source:examples.map(s=>s.source).join('\n\n'), answers:examples.map(s=>s.answers).join('\n')});
    });

    app.get(base, requireAdmin, async (req, res) => {
        const {filter, page} = paperQuery(req.query);
        const {state} = req.query;
        if (state) {
            if (typeof state !== 'string' || !Object.hasOwn(paperStates, state)) throw badInput('状态无效。');
            filter.state = state;
        }
        const [items, total, years] = await Promise.all([
            papers.find(filter, {projection: summary}).sort({updated_at: -1, _id: -1})
                .skip((page - 1) * pageSize).limit(pageSize).toArray(),
            papers.countDocuments(filter),
            papers.distinct('year')
        ]);
        res.json({items, total, pages: Math.ceil(total / pageSize), years: years.sort((a, b) => b - a)});
    });

    app.get(base + '/:id', requireAdmin, async (req, res) => {
        const paper = ObjectId.isValid(req.params.id) &&
            await papers.findOne({_id: new ObjectId(req.params.id)}, {projection: {digest: 0, sheet: 0, solutions: 0}});
        if (!paper) throw new HttpError(404, 'paper_not_found', '找不到这份试卷。');
        res.json(paper);
    });

    app.post(base, requireAdmin, express.json({limit: '9mb'}), async (req, res) => {
        const body = req.body ?? {};
        const now = new Date();
        const {action, id, revision} = body;
        let result, audit;
        try {
            if (action === 'create') {
                const paper = {...paperInput(body).fields, state: 'draft', revision: 1, created_at: now, updated_at: now};
                const {insertedId} = await papers.insertOne(paper);
                result = {_id: insertedId, revision: 1};
            } else {
                if (typeof id !== 'string' || !ObjectId.isValid(id) || !Number.isSafeInteger(revision)) {
                    throw badInput('请重新打开试卷。');
                }
                const filter = {_id: new ObjectId(id), revision};
                const current = await papers.findOne(filter);
                if (!current) throw conflict();
                if (action === 'delete' && current.state === 'draft' && body.confirmed === true) {
                    result = await papers.findOneAndDelete(filter);
                } else {
                    let changes;
                    if (action === 'save' && current.state === 'draft') {
                        changes = paperInput(body, current).fields;
                    } else if (action === 'review' && current.state === 'draft') {
                        const parsed = parsePaper(current.source, current.answers, current.images?.map(image => image.number), current.exam);
                        if (parsed.issues.length) throw badInput('请先处理全部校对问题。');
                        changes = {state: 'reviewed'};
                    } else if (action === 'publish' && ['reviewed','withdrawn'].includes(current.state)) {
                        changes = publication(current, body, now);
                        audit = {sections:changes.published_sections, count:changes.published_count,
                            share_explanations:body.share_explanations===true, share_translations:body.share_translations===true};
                    } else if (action === 'unpublish' && current.state === 'published') {
                        if (body.confirmed !== true) throw badInput('请确认下架这份试卷。');
                        const reason = text(body.reason, 240, '下架原因');
                        changes = {state:'withdrawn', withdrawn_at:now, withdrawal_reason:reason};
                        audit = {reason};
                    } else if (action === 'archive' && ['draft','reviewed','withdrawn'].includes(current.state)) {
                        changes = {state: 'archived'};
                    } else if (action === 'reopen' && ['reviewed','archived','withdrawn'].includes(current.state)) {
                        changes = {state: 'draft'};
                    } else {
                        throw badInput('当前状态不支持此操作。');
                    }
                    const unset = action === 'unpublish' ? {sheet:1, solutions:1}
                        : action === 'publish' ? {withdrawal_reason:1, withdrawn_at:1}
                        : action === 'reopen' ? {published_at:1, published_count:1, published_sections:1,
                            rights_note:1, withdrawal_reason:1, withdrawn_at:1} : null;
                    result = await papers.findOneAndUpdate(filter,
                        {$set: {...changes, updated_at: now}, $inc: {revision: 1}, ...(unset && {$unset:unset})},
                        {returnDocument: 'after', projection: {_id: 1, revision: 1}});
                }
                if (!result) throw conflict();
            }
        } catch (error) {
            if (error.code === 11000) throw new HttpError(409, 'duplicate_paper', '相同试卷已存在，请在原试卷中补充答案或修改信息。');
            throw error;
        }
        const paperId = result._id.toString();
        await recordAdminAudit(db, 'paper.' + action, paperId, {revision: result.revision, ...audit});
        res.json({id: paperId, revision: result.revision});
    });
}
