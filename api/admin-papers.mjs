import {ObjectId} from 'mongodb';
import express from 'express';
import {paperImages} from './paper-images.mjs';
import {examNames, paperStates, parsePaper} from '../shared/exam-paper.mjs';
import {recordAdminAudit} from './admin-audit.mjs';
import {badInput, HttpError, text} from './errors.mjs';
import {hash} from './maimemo.mjs';

function yearOf(value) {
    if (typeof value !== 'number' && typeof value !== 'string') throw badInput('请输入有效的考试年份。');
    const year = Number(value);
    if (!Number.isInteger(year) || year < 1900 || year > 2100) throw badInput('请输入有效的考试年份。');
    return year;
}

function draftFields(body, current) {
    const {exam, year} = body;
    if (typeof exam !== 'string' || !Object.hasOwn(examNames, exam)) throw badInput('请选择考试类型。');
    const source = text(body.source, 60000, '原文与题目');
    const answers = text(body.answers, 12000, '参考答案', true);
    const originals = body.images === undefined ? current?.images ?? [] : body.images;
    if (!Array.isArray(originals) || originals.length > 150 || originals.some(item => !Number.isInteger(item?.number))) {
        throw badInput('原图列表格式有误。');
    }
    const parsed = parsePaper(source, answers, originals.map(item => item.number));
    if (parsed.count > 150 || parsed.sections.length > 50) throw badInput('单份试卷最多 50 篇材料、150 道题，请分卷导入。');
    const images = paperImages(originals, new Set(parsed.sections.flatMap(group => group.questions.map(q => q.number))));
    return {
        images, image_count: images.length,
        title: text(body.title, 120, '试卷名称'), exam, year: yearOf(year),
        edition: text(body.edition, 60, '场次与卷别', true),
        filename: text(body.filename, 240, '文件名', true),
        answer_filename: text(body.answer_filename, 240, '答案文件名', true), source, answers,
        digest: hash(source.normalize('NFKC').replace(/\s+/g, ' ')),
        count: parsed.count, answered: parsed.answered, issues: parsed.issues.length,
    };
}

const conflict = () => new HttpError(409, 'paper_changed', '试卷已被修改或移除，请重新打开后再操作。');
const summary = {source: 0, answers: 0, filename: 0, answer_filename: 0, digest: 0, images: 0};
const pageSize = 15;

export function registerAdminPapers(app, db, requireAdmin) {
    const papers = db.collection('exam_papers');
    const base = '/api/admin/papers';

    app.get(base, requireAdmin, async (req, res) => {
        const {exam, year, state, q} = req.query;
        const page = Number(req.query.page ?? 1);
        if (!Number.isInteger(page) || page < 1 || page > 10000) throw badInput('页码无效。');
        const filter = {};
        if (exam) {
            if (typeof exam !== 'string' || !Object.hasOwn(examNames, exam)) throw badInput('请选择考试类型。');
            filter.exam = exam;
        }
        if (year) filter.year = yearOf(year);
        if (state) {
            if (typeof state !== 'string' || !Object.hasOwn(paperStates, state)) throw badInput('状态无效。');
            filter.state = state;
        }
        if (q) {
            const pattern = new RegExp(text(q, 100, '关键词').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{title: pattern}, {edition: pattern}];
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
            await papers.findOne({_id: new ObjectId(req.params.id)}, {projection: {digest: 0}});
        if (!paper) throw new HttpError(404, 'paper_not_found', '找不到这份试卷。');
        res.json(paper);
    });

    app.post(base, requireAdmin, express.json({limit: '9mb'}), async (req, res) => {
        const body = req.body ?? {};
        const now = new Date();
        const {action, id, revision} = body;
        let result;
        try {
            if (action === 'create') {
                const paper = {...draftFields(body), state: 'draft', revision: 1, created_at: now, updated_at: now};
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
                        changes = draftFields(body, current);
                    } else if (action === 'review' && current.state === 'draft') {
                        const parsed = parsePaper(current.source, current.answers, current.images?.map(image => image.number));
                        if (parsed.issues.length) throw badInput('请先处理全部校对问题。');
                        changes = {state: 'reviewed'};
                    } else if (action === 'archive' && current.state !== 'archived') {
                        changes = {state: 'archived'};
                    } else if (action === 'reopen' && current.state !== 'draft') {
                        changes = {state: 'draft'};
                    } else {
                        throw badInput('当前状态不支持此操作。');
                    }
                    result = await papers.findOneAndUpdate(filter,
                        {$set: {...changes, updated_at: now}, $inc: {revision: 1}},
                        {returnDocument: 'after', projection: {_id: 1, revision: 1}});
                }
                if (!result) throw conflict();
            }
        } catch (error) {
            if (error.code === 11000) throw new HttpError(409, 'duplicate_paper', '相同试卷已存在，请在原试卷中补充答案或修改信息。');
            throw error;
        }
        const paperId = result._id.toString();
        await recordAdminAudit(db, 'paper.' + action, paperId, {revision: result.revision});
        res.json({id: paperId, revision: result.revision});
    });
}
