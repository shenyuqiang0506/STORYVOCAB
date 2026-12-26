import {parsePaper} from '../shared/exam-paper.mjs';
import {ObjectId} from 'mongodb';
import {keepHistoryWrite} from './account-data.mjs';
import {HttpError, badInput} from './errors.mjs';

const missing = () => new HttpError(404, 'attempt_missing', '找不到本次作答，请重新打开试卷。');
const stale = () => new HttpError(409, 'draft_changed', '另一页面已更新作答，请刷新后继续。');

function scope({user_id, history_version}, paper) {
    return {user_id, history_version, paper_id:paper._id, revision:paper.revision};
}

// Snapshot only the objective keys of published questions. Never copy imported notes or translations.
function objectiveKeys(paper) {
    const parsed = parsePaper(paper.source, paper.answers, paper.images?.map(image => image.number));
    if (parsed.issues.length) throw badInput('试卷需要重新校对，暂不能开始作答。');
    const keys = {};
    for (const index of paper.published_sections) {
        const section = parsed.sections[index];
        if (['translation','writing'].includes(section.kind)) continue;
        for (const {number, answer} of section.questions) keys[number] = answer;
    }
    return keys;
}

function grade(keys, responses) {
    let correct = 0, wrong = 0, blank = 0;
    for (const [number, answer] of Object.entries(keys)) {
        if (!responses[number]) blank++;
        else if (responses[number] === answer) correct++;
        else wrong++;
    }
    return {correct, wrong, blank, total:correct+wrong+blank, keys};
}

// A sleeping tab, an API restart and a late submission all use the same cutoff.
async function settle(attempts, current) {
    while (current?.deadline && !current.submitted_at && current.deadline <= new Date()) {
        const {_id, version, deadline, keys, responses} = current;
        const result = await attempts.findOneAndUpdate({_id, version, submitted_at:null}, {
            $set:{submitted_at:deadline, reason:'timeout', score:grade(keys, responses)},
            $unset:{keys:1}, $inc:{version:1}
        }, {returnDocument:'after'});
        if (result) return result;
        current = await attempts.findOne({_id});
    }
    return current;
}

export async function finishTimedPapers(db) {
    const attempts = db.collection('paper_attempts');
    const due = attempts.find({submitted_at:null, deadline:{$lte:new Date()}}).sort({deadline:1}).limit(100);
    for await (const current of due) await settle(attempts, current);
}

function view({_id, run, version, started_at, deadline, responses, section, submitted_at, reason, score}) {
    return {id:_id, run, version, started_at, deadline, responses, section, server_time:new Date(),
        ...(submitted_at && {submitted_at, reason, score})};
}

function validate(sheet, {responses, section}) {
    if (!Number.isInteger(section) || !sheet[section] || !responses || typeof responses !== 'object' ||
        Array.isArray(responses)) throw badInput('请检查当前篇章和作答内容。');
    const questions = new Map();
    for (const {kind, questions:items} of sheet) {
        for (const {number, options} of items) questions.set(String(number), {kind, options});
    }
    for (const [number, value] of Object.entries(responses)) {
        const item = questions.get(number);
        if (!item || typeof value !== 'string') throw badInput('题号或作答格式无效。');
        const valid = ['translation','writing'].includes(item.kind) ? value.length <= 5000 :
            item.kind === 'matching' ? /^[A-G]$/.test(value) : Object.hasOwn(item.options, value);
        if (!valid) throw badInput('请检查第 ' + number + ' 题的作答。');
    }
    return {responses, section};
}

export function paperAttempts(app, db, authorize, published) {
    const attempts = db.collection('paper_attempts');
    const path = '/api/papers/:id/attempts';
    async function load(req) {
        const {id} = req.params;
        const revision = req.body?.revision;
        if (!Number.isSafeInteger(revision)) throw badInput('试卷版本无效。');
        const paper = ObjectId.isValid(id) && await db.collection('exam_papers').findOne({
            ...published, _id:new ObjectId(id), revision
        }, {projection:{sheet:1,revision:1, ...(!req.params.attempt &&
            {source:1, answers:1, published_sections:1, 'images.number':1})}});
        if (!paper) throw new HttpError(404, 'paper_unavailable', '试卷已下架或版本已更新，请返回试卷库。');
        return paper;
    }

    const latest = owner => attempts.findOne(owner, {sort:{run:-1}});

    app.post(path, authorize, async (req,res) => {
        const paper = await load(req);
        const owner = scope(req.session, paper);
        const {minutes, previous} = req.body;
        if (!Number.isInteger(minutes) || minutes < 0 || minutes > 240 || !Number.isSafeInteger(previous) || previous < 0) {
            throw badInput('请选择不限时或 1 至 240 分钟。');
        }
        const current = await settle(attempts, await latest(owner));
        if (current && (!current.submitted_at || current.run === previous + 1)) return res.json(view(current));
        if ((current?.run ?? 0) !== previous) throw stale();
        const started_at = new Date();
        const attempt = {...owner, _id:new ObjectId(), run:previous+1, keys:objectiveKeys(paper), version:0, section:0, responses:{},
            started_at, deadline:minutes ? new Date(+started_at + minutes*60_000) : null};
        try {
            await attempts.insertOne(attempt);
        } catch (error) {
            if (error.code !== 11000) throw error;
            const existing = await latest(owner);
            if (!existing) throw stale();
            return res.json(view(existing));
        }
        await keepHistoryWrite(db, owner.user_id, owner.history_version, 'paper_attempts', attempt._id);
        res.json(view(attempt));
    });

    app.post(path+'/:attempt', authorize, async (req,res) => {
        const paper = await load(req);
        const {attempt} = req.params;
        if (!ObjectId.isValid(attempt)) throw missing();
        const filter = {...scope(req.session, paper), _id:new ObjectId(attempt)};
        const current = await settle(attempts, await attempts.findOne(filter));
        if (!current) throw missing();
        const {version, action} = req.body;
        if (current.submitted_at || action === 'check') return res.json(view(current));
        if (!['save','submit'].includes(action)) throw badInput('未知的作答操作。');
        if (version !== current.version) throw stale();
        const changes = validate(paper.sheet, req.body);
        const submit = action === 'submit';
        if (submit) Object.assign(changes, {
            submitted_at:new Date(), reason:'manual', score:grade(current.keys, changes.responses)
        });
        const saved = await attempts.findOneAndUpdate({...filter, version, submitted_at:null},
            {$set:changes, $inc:{version:1}, ...(submit && {$unset:{keys:1}})}, {returnDocument:'after'});
        if (saved) return res.json(view(saved));
        const finished = await attempts.findOne({...filter, submitted_at:{$ne:null}});
        if (!finished) throw stale();
        res.json(view(finished));
    });

    return {
        async detail(session, paper) {
            const current = await settle(attempts, await latest(scope(session,paper)));
            return current ? view(current) : null;
        },
        async addProgress(session, items) {
            if (!items.length) return;
            const rows = await attempts.aggregate([
                {$match:{$or:items.map(paper=>scope(session,paper))}},
                {$sort:{paper_id:1,revision:1,run:-1}},
                {$group:{_id:'$paper_id', submitted:{$first:'$submitted_at'}, deadline:{$first:'$deadline'}}}
            ]).toArray();
            const progress = new Map(rows.map(({_id, submitted, deadline}) => [
                String(_id), submitted || (deadline && deadline<=new Date()) ? 'submitted' : 'active'
            ]));
            for (const item of items) item.progress = progress.get(String(item._id)) ?? null;
        }
    };
}
