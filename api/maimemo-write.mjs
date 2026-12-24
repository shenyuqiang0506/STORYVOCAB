import {randomUUID} from 'node:crypto';
import {normalizeWord} from '../shared/cloze.mjs';
import {badInput, HttpError} from './errors.mjs';
import {hash, maimemoRequest, readStudyRecords, readToday, studySpellings} from './maimemo.mjs';
import {studyDate} from './study.mjs';

const memo = '/api/v1/memo';
const notebooks = memo + '/notepads';
const notepadPageSize = 10;
const actions = ['add', 'notepad', 'advance'];
const invalid = () => new HttpError(502, 'maimemo_invalid_response', '墨墨返回的数据不完整，请核对后再操作。');
const stale = () => new HttpError(409, 'write_changed', '词表、云词本或账号状态已变更，请重新预览。');
const busy = () => new HttpError(409, 'write_busy', '这个墨墨账号还有操作待核对，请稍后重新预览。');
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const draft = book => book?.status === 'UNPUBLISHED' && book.type === 'NOTEPAD';

export async function listNotepads(token, offset = 0) {
    if (!Number.isSafeInteger(offset) || offset < 0) throw badInput('云词本页码无效。');
    const data = await maimemoRequest(token, notebooks + '?limit=' + notepadPageSize + '&offset=' + offset);
    const rows = data?.notepads;
    if (!Array.isArray(rows) || rows.length > notepadPageSize) throw invalid();
    const items = rows.filter(draft).map(({id, title}) => {
        if (!validId(id) || typeof title !== 'string') throw invalid();
        return {id, title};
    });
    return {items, next: rows.length === notepadPageSize ? offset + rows.length : null};
}

async function readBook(token, id) {
    if (!validId(id)) throw badInput('请选择未发布的云词本。');
    // The detail endpoint alone does not establish membership in the user's list.
    const listed = await maimemoRequest(token, notebooks + '?ids=' + id);
    if (!Array.isArray(listed?.notepads) || !listed.notepads.some(item => item?.id === id && draft(item))) throw stale();
    const {notepad:book} = await maimemoRequest(token, notebooks + '/' + id);
    if (book?.id !== id || !draft(book)) throw stale();
    if (typeof book.title !== 'string' || typeof book.content !== 'string' ||
        typeof book.brief !== 'string' || !Array.isArray(book.tags) || !book.tags.every(t => typeof t === 'string')) throw invalid();
    return book;
}

async function findTitle(token, title) {
    let offset = 0;
    do {
        const {items, next} = await listNotepads(token, offset);
        const match = items.find(item => item.title.trim() === title);
        if (match) return match.id;
        offset = next;
    } while (offset !== null);
    return null;
}

function bookWords(book) {
    const words = new Set(book.content.split(/\r?\n/).map(normalizeWord));
    if (Array.isArray(book.list)) {
        for (const item of book.list) {
            const word = item?.word ?? item?.data?.word;
            if (item?.type === 'WORD' && typeof word === 'string') words.add(normalizeWord(word));
        }
    }
    return words;
}

function input(body) {
    const action = body?.action;
    if (!actions.includes(action)) throw badInput('请选择墨墨操作。');
    const words = studySpellings(body.words);
    const base = {action, words};
    if (action !== 'notepad') return base;
    if (body.book_id != null) {
        if (!validId(body.book_id)) throw badInput('请选择云词本。');
        return {...base, book_id:body.book_id};
    }
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title || title.length > 60 || /[\x00-\x1f]/.test(title)) throw badInput('请输入 1–60 个字符的云词本名称。');
    return {...base, title};
}

async function bookPlan(token, request) {
    const {book_id, words} = request;
    if (!book_id && await findTitle(token, request.title)) {
        throw badInput('已有同名未发布云词本，请选择已有词本或更换名称。');
    }
    const book = book_id ? await readBook(token, book_id) : null;
    const title = book?.title ?? request.title;
    const existing = book ? bookWords(book) : new Set();
    const pending = words.filter(word => !existing.has(word));
    const skipped = words.filter(word => existing.has(word));
    const prefix = book ? book.content : '# ' + title;
    const content = prefix + (prefix && !prefix.endsWith('\n') ? '\n' : '') + pending.join('\n');
    const notepad = {status:'UNPUBLISHED', title, brief:book?.brief ?? '词境选词', tags:book?.tags ?? [], content};
    return {
        pending, skipped, missing:[], title,
        path:book_id ? notebooks + '/' + book_id : notebooks,
        body:book_id ? {id:book_id,notepad} : {notepad}
    };
}

async function studyPlan(token, {words, action}, advanced) {
    const {voc} = await maimemoRequest(token, memo + '/vocabulary/query', {method:'POST',body:{spellings:words}});
    if (!Array.isArray(voc)) throw invalid();
    const ids = new Map();
    const unique = new Set();
    for (const item of voc) {
        if (typeof item?.spelling !== 'string' || !validId(item.id)) throw invalid();
        const key = normalizeWord(item.spelling);
        if (ids.has(key) || unique.has(item.id)) throw invalid();
        unique.add(item.id);
        ids.set(key,item.id);
    }
    const matched = words.filter(word => ids.has(word));
    const missing = words.filter(word => !ids.has(word));
    const records = matched.length ? await readStudyRecords(token, 'token', matched) : [];
    const planned = new Map(records.map(record => [record.spelling,record]));
    if (planned.size !== records.length) throw invalid();
    const today = studyDate();
    const advance = action === 'advance';
    const snapshot = advance && planned.size ? await readToday(token,'token') : null;
    const items = snapshot?.possibly_incomplete ? (await readToday(token,'token',matched)).items : snapshot?.items ?? [];
    const scheduled = new Set(items.map(item => normalizeWord(item.spelling)));
    const eligible = word => {
        const entry = planned.get(word);
        if (!advance) return !entry;
        return entry && !advanced.has(word) && !scheduled.has(word) && (!entry.next_study_date || entry.next_study_date > today);
    };
    const pending = matched.filter(eligible);
    const skipped = matched.filter(word => !eligible(word));
    // An empty unfiltered list cannot establish that today's study session is ready.
    // The upstream may still acknowledge an advance without scheduling its words.
    if (advance && pending.length && !snapshot?.items.length) {
        return {pending, skipped, missing, title:'墨墨今日复习', todayEmpty:true, state:'blocked'};
    }
    const vocIds = pending.map(word => ids.get(word));
    return {
        pending, skipped, missing, title:advance ? '墨墨今日复习' : '墨墨学习规划',
        ...(advance && {today, todayEmpty:snapshot?.items.length===0, previousDates:pending.map(word=>planned.get(word).next_study_date)}),
        path:memo + (advance ? '/study/advance_study' : '/study/add_words'),
        body:advance ? {voc_ids:vocIds} : {words:vocIds.map(id => ({id})),advance:false}
    };
}

async function received(token, data, job) {
    const {action,book_id} = job.request;
    const {pending,title} = job;
    if (action === 'notepad') {
        const receipt = data?.notepad;
        if (!draft(receipt) || !validId(receipt.id) || (book_id && receipt.id !== book_id) ||
            receipt.title !== title) throw invalid();
        // The live API returns HTTP 201 with only a brief notepad. Verify the exact ID.
        const book = receipt.content === undefined ? await readBook(token, receipt.id) : receipt;
        if (book.title !== title || typeof book.content !== 'string') throw invalid();
        const saved = bookWords(book);
        if (!pending.every(word => saved.has(word))) throw invalid();
        return pending.length;
    }
    const count = action === 'add' ? data?.added_count : data?.advanced_count;
    if (!Number.isSafeInteger(count) || count < 0 || count > pending.length) throw invalid();
    return count;
}

// Verification is read-only. A later observation cannot prove how many words this request changed.
async function observe(token, job) {
    const {action,book_id} = job.request;
    let visible;
    if (action === 'notepad') {
        const id = book_id ?? await findTitle(token, job.title);
        visible = id ? bookWords(await readBook(token, id)) : new Set();
    } else if (action === 'add') {
        const records = await readStudyRecords(token, 'token', job.pending);
        visible = new Set(records.map(item => item.spelling));
    } else {
        const {items} = await readToday(token, 'token', job.pending);
        visible = new Set(items.map(item => normalizeWord(item.spelling)));
    }
    return job.pending.filter(word => visible.has(word));
}

function publicJob(job) {
    const {request, _id, state, pending, skipped, missing, title, count, observed, message} = job;
    return {id:_id, action:request.action, creating:request.action === 'notepad' && !request.book_id,
        title, state, pending, skipped, missing, count, observed, message, todayEmpty:job.todayEmpty};
}

export function createMaimemoWrites(db, tokenFor) {
    const jobs = db.collection('maimemo_writes');
    async function prepare(token, request, scope) {
        if (request.action === 'notepad') return bookPlan(token,request);
        const advanced = new Set();
        if (request.action === 'advance') {
            // Today's list can lag behind a successful advance. Partial counts do not identify words.
            const receipts = jobs.find({...scope, 'request.action':'advance', state:'done',
                started_at:{$gte:new Date(studyDate()+'T00:00:00+08:00')}, pending:{$in:request.words}
            },{projection:{pending:1,count:1}});
            for await (const {pending,count} of receipts) {
                if (count === pending.length) for (const word of pending) advanced.add(word);
            }
        }
        return studyPlan(token,request,advanced);
    }
    async function access(session) {
        if (!['token','oidc'].includes(session.mode)) {
            throw new HttpError(403,'maimemo_read_only','请连接有相应权限的真实墨墨账号。模拟词表不会写入。');
        }
        const token = await tokenFor(session);
        if (!token || token === process.env.MAIMEMO_TOKEN) {
            throw new HttpError(403,'maimemo_read_only','本机共用凭证仅供读取，请在账号页连接自己的墨墨账号。');
        }
        const connection = hash(token);
        return {token, scope:{connection, user_id:session.user_id, history_version:session.history_version ?? 0}};
    }

    async function preview(session, body) {
        const request = input(body);
        const {token,scope} = await access(session);
        const active = await jobs.findOne({connection:scope.connection,active:true,expires_at:{$gt:new Date()}});
        if (active) {
            if (active.user_id !== scope.user_id || active.history_version !== scope.history_version) throw busy();
            return publicJob(active);
        }
        const plan = await prepare(token, request, scope);
        const {pending, skipped, missing, title} = plan;
        if (plan.state === 'blocked') return publicJob({...plan,request});
        const job = {...scope, _id:randomUUID(), session_id:session._id, revision:session.maimemo_revision ?? 0, request, state:'preview',
            pending, skipped, missing, title, todayEmpty:plan.todayEmpty, fingerprint:hash(JSON.stringify(plan)), expires_at:new Date(Date.now()+300000)};
        if (pending.length) await jobs.insertOne(job);
        return publicJob(job);
    }

    async function find(session, body) {
        if (!validId(body?.id)) throw badInput('请先预览墨墨操作。');
        const {token,scope} = await access(session);
        const job = await jobs.findOne({...scope,_id:body.id,expires_at:{$gt:new Date()}});
        if (!job) throw stale();
        return {token,job,scope};
    }

    async function finish(job, changes) {
        const update = {...changes, active:changes.state === 'unknown'};
        const latest = await jobs.findOneAndUpdate({_id:job._id,state:job.state},{$set:update},{returnDocument:'after'});
        if (!latest) throw stale();
        return publicJob(latest);
    }

    async function confirm(session, body) {
        if (body?.confirmed !== true) throw badInput('请确认所选操作及其影响。');
        const {token,job,scope} = await find(session,body);
        if (job.request.action !== body.action || job.session_id !== session._id ||
            job.revision !== (session.maimemo_revision ?? 0)) throw stale();
        if (job.state !== 'preview') return publicJob(job);
        const now = new Date();
        let claimed;
        try {
            claimed = await jobs.findOneAndUpdate({_id:job._id,state:'preview',expires_at:{$gt:now}},
                {$set:{state:'running',active:true,started_at:now,expires_at:new Date(+now+86400000)}},
                {returnDocument:'after'});
        } catch (err) {
            if (err.code === 11000) throw busy();
            throw err;
        }
        if (!claimed) throw busy();
        let plan;
        try {
            // Re-read immediately before sending, especially for whole-document notepad updates.
            plan = await prepare(token,job.request,scope);
            if (plan.state === 'blocked') return finish(claimed,plan);
            if (hash(JSON.stringify(plan)) !== job.fingerprint || (await tokenFor(session)) !== token ||
                Date.now()-now.getTime() >= 60000 || !await jobs.findOne({_id:job._id,state:'running'}) ||
                (plan.today && plan.today !== studyDate())) throw stale();
        } catch (err) {
            await finish(claimed,{state:'failed',message:'预览已失效或读取失败，未提交写入。'});
            throw err;
        }
        let data;
        try {
            data = await maimemoRequest(token,plan.path,{method:'POST',body:plan.body,write:true});
        } catch (err) {
            if (err.code === 'maimemo_rejected') {
                const hints = {add:'请检查单词额度和自动同步。',advance:'请检查是否已达 10 级、已加入规划并开启自动同步。',
                    notepad:'请检查云词本权限、名称和容量。'};
                return finish(claimed,{state:'failed',message:err.message + hints[job.request.action]});
            }
            if (['maimemo_credentials','maimemo_rate_limit'].includes(err.code)) {
                return finish(claimed,{state:'failed',message:err.message});
            }
            return finish(claimed,{state:'unknown'});
        }
        let count;
        try {
            count = await received(token,data,job);
        } catch {
            // Even a 401 or rate limit on the follow-up read cannot undo a successful POST.
            return finish(claimed,{state:'unknown'});
        }
        // Save the receipt first. A delayed or unavailable readback must never trigger a replay.
        const receipt = await finish(claimed,{state:'done',count});
        if (job.request.action === 'advance' && count > 0) {
            try {
                receipt.observed = await observe(token,job);
            } catch {
                // The user can check again without submitting another advance.
            }
        }
        return receipt;
    }

    async function check(session,body) {
        const {token,job} = await find(session,body);
        if (job.state === 'done' && job.request.action === 'advance' && job.count > 0) {
            return publicJob({...job,observed:await observe(token,job)});
        }
        if (job.state === 'running' && Date.now()-job.started_at.getTime() < 90000) return publicJob(job);
        if (!job.active) return publicJob(job);
        const observed = await observe(token, job);
        return finish(job,{state:'checked',observed});
    }
    return {preview, confirm, check, books:async (session,offset) => listNotepads((await access(session)).token,offset)};
}

export function registerMaimemoWrites(app,db,authorize,tokenFor) {
    const service = createMaimemoWrites(db,tokenFor);
    const base = '/api/study/writes/';
    app.get(base+'notepads',authorize,async (req,res) => {
        res.json(await service.books(req.session,Number(req.query.offset ?? 0)));
    });
    for (const action of ['preview','confirm','check']) {
        app.post(base+action,authorize,async (req,res) => {
            res.json(await service[action](req.session,req.body));
        });
    }
}
