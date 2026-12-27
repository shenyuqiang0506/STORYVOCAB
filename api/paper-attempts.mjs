import {mistakeBook, selectMistakes, reviewMistake, subset} from './paper-mistakes.mjs';
import {answerNote} from './cet-training.mjs';
import {trainingPaper} from './training-papers.mjs';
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
    if (paper.keys) return paper.keys;
    const parsed = parsePaper(paper.source, paper.answers, paper.images?.map(image => image.number), paper.exam);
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

function view(paper, {_id, numbers, run, version, started_at, deadline, responses, section, submitted_at, reason, score}) {
    const solutions = {};
    if (submitted_at) {
        for (const n of numbers ?? Object.keys(paper.solutions ?? {})) {
            const note = answerNote(paper,n,responses[n]);
            if (note) solutions[n] = note;
        }
    }
    return {id:_id, run, version, started_at, deadline, responses, section, server_time:new Date(),
        ...(submitted_at && {submitted_at, reason, score, solutions})};
}

function validate(sheet, {responses, section}) {
    if (!Number.isInteger(section) || !sheet[section] || !responses || typeof responses !== 'object' ||
        Array.isArray(responses)) throw badInput('请检查当前篇章和作答内容。');
    const questions = new Map();
    for (const {kind, choices, order, questions:items} of sheet) {
        // A legacy matching sheet has no shared choices or fixed positions.
        const used = choices && (kind==='bank' || kind==='matching') ?
            new Set(order?.filter(v=>typeof v==='string')) : null;
        for (const {number, options} of items) questions.set(String(number), {kind, options:choices ?? options, used});
    }
    for (const [number, value] of Object.entries(responses)) {
        const item = questions.get(number);
        if (!item || typeof value !== 'string') throw badInput('题号或作答格式无效。');
        const valid = ['translation','writing'].includes(item.kind) ? value.length <= 5000 :
            item.kind==='matching' && !item.used ? /^[A-G]$/.test(value) : Object.hasOwn(item.options,value);
        if (item.used) {
            if (item.used.has(value)) throw badInput(item.kind==='bank' ?
                '选词填空每个词只能使用一次。' : '请勿重复使用新题型选项或选择已给定的段落。');
            item.used.add(value);
        }
        if (!valid) throw badInput('请检查第 ' + number + ' 题的作答。');
    }
    return {responses, section};
}

export function paperAttempts(app, db, authorize, published) {
    const attempts = db.collection('paper_attempts');
    const drills = db.collection('paper_drills');
    async function expire(owner) {
        for await (const row of attempts.find({...owner,submitted_at:null,deadline:{$lte:new Date()}})) {
            await settle(attempts,row);
        }
    }
    // An older result link must not act as an answer key during a new round.
    async function requireFinished(owner) {
        await expire(owner);
        const filter = {...owner,submitted_at:null};
        const projection = {_id:1};
        if (await drills.findOne(filter,{projection}) || await attempts.findOne(filter,{projection})) {
            throw new HttpError(409,'paper_active','本卷还有未完成的作答，请从试卷库继续并交卷后再查看。');
        }
    }
    app.get('/api/paper-mistakes', authorize, async (req,res)=>{
        const {user_id,history_version} = req.session;
        const owner = {user_id,history_version};
        await expire(owner);
        res.json({items:await mistakeBook(db,owner,published)});
    });

    async function load(req) {
        const {id} = req.params;
        const revision = req.body?.revision;
        if (!Number.isSafeInteger(revision)) throw badInput('试卷版本无效。');
        const paper = ObjectId.isValid(id) && (await db.collection('exam_papers').findOne({
            ...published, _id:new ObjectId(id), revision
        }, {projection:{sheet:1,solutions:1,revision:1, ...(!req.params.attempt &&
            {exam:1, source:1, answers:1, published_sections:1, 'images.number':1})}}) ??
            await trainingPaper(db,req.session,new ObjectId(id),revision));
        if (!paper) throw new HttpError(404, 'paper_unavailable', '试卷已下架或版本已更新，请返回试卷库。');
        return paper;
    }

    function register(path,records,drill) {
        const latest = owner => records.findOne(owner, {sort:{run:-1}});

        app.post(path, authorize, async (req,res) => {
            const paper = await load(req);
            const owner = scope(req.session, paper);
            const {minutes, previous} = req.body;
            if (!Number.isInteger(minutes) || minutes < 0 || minutes > 240 || !Number.isSafeInteger(previous) || previous < 0) {
                throw badInput('请选择不限时或 1 至 240 分钟。');
            }
            const current = await settle(records, await latest(owner));
            if (current && !current.submitted_at) return res.json(view(paper, current));
            if (current || drill) await requireFinished(owner);
            if (current?.run === previous + 1) return res.json(view(paper, current));
            if ((current?.run ?? 0) !== previous) throw stale();
            if (drill && minutes!==0) throw badInput('错题复练不限时。');
            const keys = drill ? await selectMistakes(db,owner,req.body.numbers) : objectiveKeys(paper);
            const started_at = new Date();
            const attempt = {...owner, _id:new ObjectId(), run:previous+1, keys, ...(drill && {numbers:req.body.numbers}), version:0, section:0, responses:{},
                started_at, deadline:minutes ? new Date(+started_at + minutes*60_000) : null};
            try {
                await records.insertOne(attempt);
            } catch (error) {
                if (error.code !== 11000) throw error;
                const existing = await latest(owner);
                if (!existing) throw stale();
                return res.json(view(paper, existing));
            }
            await keepHistoryWrite(db, owner.user_id, owner.history_version, records.collectionName, attempt._id);
            if (paper.private && !await db.collection('private_papers').findOne({
                _id:paper._id,user_id:owner.user_id,history_version:owner.history_version,revision:paper.revision,ready:true
            },{projection:{_id:1}})) {
                await records.deleteOne({...owner,_id:attempt._id});
                throw missing();
            }
            res.json(view(paper, attempt));
        });

        app.post(path+'/:attempt', authorize, async (req,res) => {
            const paper = await load(req);
            const {attempt} = req.params;
            if (!ObjectId.isValid(attempt)) throw missing();
            const filter = {...scope(req.session, paper), _id:new ObjectId(attempt)};
            const current = await settle(records, await records.findOne(filter));
            if (!current) throw missing();
            const {version, action} = req.body;
            if (current.submitted_at) await requireFinished(scope(req.session,paper));
            if (current.submitted_at || action === 'check') return res.json(view(paper, current));
            if (!['save','submit'].includes(action)) throw badInput('未知的作答操作。');
            if (version !== current.version) throw stale();
            const changes = validate(drill ? subset(paper.sheet,current.numbers) : paper.sheet, req.body);
            const submit = action === 'submit';
            if (submit) Object.assign(changes, {
                submitted_at:new Date(), reason:'manual', score:grade(current.keys, changes.responses)
            });
            const saved = await records.findOneAndUpdate({...filter, version, submitted_at:null},
                {$set:changes, $inc:{version:1}, ...(submit && {$unset:{keys:1}})}, {returnDocument:'after'});
            if (saved) return res.json(view(paper, saved));
            const finished = await records.findOne({...filter, submitted_at:{$ne:null}});
            if (!finished) throw stale();
            res.json(view(paper, finished));
        });
    }
    register('/api/papers/:id/attempts',attempts,false);
    register('/api/papers/:id/drills',drills,true);

    return {
        expire,
        requireInactive(session,paper) {return requireFinished(scope(session,paper));},
        async detail(session, paper, query) {
            const owner = scope(session,paper);
            if (query.mistake!==undefined) {
                await expire(owner);
                const number = Number(query.mistake);
                const mistake = await reviewMistake(db,owner,paper,number);
                return {sections:subset(paper.sheet,[number]),mistake};
            }
            const drill = query.drill==='1';
            const records = drill ? drills : attempts;
            const current = await settle(records, await records.findOne(owner,{sort:{run:-1}}));
            if (drill && !current) throw missing();
            if (current?.submitted_at) await requireFinished(owner);
            return {sections:drill ? subset(paper.sheet,current.numbers) : paper.sheet,
                attempt:current ? view(paper,current) : null};
        },
        async addProgress(session, items) {
            if (!items.length) return;
            const filter = {$or:items.map(paper=>scope(session,paper))};
            const rows = await attempts.aggregate([
                {$match:filter},
                {$sort:{paper_id:1,revision:1,run:-1}},
                {$group:{_id:'$paper_id', submitted:{$first:'$submitted_at'}, deadline:{$first:'$deadline'}}}
            ]).toArray();
            const progress = new Map(rows.map(({_id, submitted, deadline}) => [
                String(_id), submitted || (deadline && deadline<=new Date()) ? 'submitted' : 'active'
            ]));
            for await (const row of drills.find({...filter,submitted_at:null},{projection:{paper_id:1}})) {
                progress.set(String(row.paper_id),'drilling');
            }
            for (const item of items) item.progress = progress.get(String(item._id)) ?? null;
        }
    };
}
