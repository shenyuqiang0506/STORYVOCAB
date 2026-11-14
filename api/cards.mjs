import {randomUUID} from 'node:crypto';
import {toMarkji} from '../shared/cloze.mjs';
import {encryptToken, getStoredToken, validateMaimemoToken} from './auth.mjs';
import {HttpError, badInput} from './errors.mjs';
import {hash, maimemoRequest, markjiGrammarVersion} from './maimemo.mjs';
import {ownStory} from './stories.mjs';
import {reserveDailyQuota} from './quotas.mjs';
import {keepHistoryWrite} from './account-data.mjs';

const decksPath = '/api/v1/markji/decks';
const deckPath = deck => `${decksPath}/${encodeURIComponent(deck)}`;
const chapterPath = (deck, chapter) => `${deckPath(deck)}/chapters/${encodeURIComponent(chapter)}`;

function requireCardAccount(session) {
    if (!session.email && !['token', 'oidc'].includes(session.mode)) {
        throw new HttpError(403, 'markji_account_required', '请先登录词境账号。');
    }
}

function requireWrite(session) {
    requireCardAccount(session);
    const grammarVersion = markjiGrammarVersion();
    if (grammarVersion === null) {
        throw new HttpError(403, 'markji_disabled', '当前站点尚未启用写卡。');
    }
    return grammarVersion;
}

function remoteId(value) {
    if (typeof value !== 'string' || !/^[a-z0-9_-][a-z0-9_.-]{0,199}$/i.test(value)) {
        throw badInput('牌组或章节 ID 无效。');
    }
    return value;
}

const cardLimit = 2000;

export function splitCardContent(content) {
    if (Buffer.byteLength(content) <= cardLimit) return [content];
    // Keep cloze tags, escaped brackets and Unicode characters intact at split points.
    const pieces = content.match(/\[F#\d+#[^\]]+\]|\\[\[\]]|[^\s\[\\]+|\s+|./gsu);
    const parts = [];
    let part = '';
    let bytes = 0;
    for (const piece of pieces) {
        const tokens = Buffer.byteLength(piece) <= cardLimit ? [piece] : [...piece];
        for (const token of tokens) {
            const size = Buffer.byteLength(token);
            if (bytes + size > cardLimit) {
                if (part.trim()) parts.push(part.trim());
                part = '';
                bytes = 0;
            }
            part += token;
            bytes += size;
        }
    }
    if (part.trim()) parts.push(part.trim());
    return parts;
}

function visibleJob({_id, status, remote_card_id, attempts, next_retry_at, error, payload, part, part_count}) {
    if (status === 'failed' && error?.includes('App 已开启自动同步')) {
        error = Buffer.byteLength(payload.content) > cardLimit
            ? '墨墨未完成建卡。这篇短文超过单卡长度，重试时会拆成多张。'
            : '墨墨记忆卡未完成建卡，请检查目标章节。';
    }
    return {
        id: _id, status, remote_card_id, attempts, next_retry_at, error, part, part_count,
        deck_id: payload.deck, chapter_id: payload.chapter
    };
}

async function queueCardParts(db, rootId, record, content) {
    const jobs = db.collection('jobs');
    const parts = splitCardContent(content);
    const queued = [];
    for (const [index, card] of parts.entries()) {
        const _id = index === 0 ? rootId : hash(JSON.stringify([rootId, index]));
        const job = await jobs.findOneAndUpdate({_id}, {$setOnInsert: {
            ...record, idempotency_key: _id, part: index + 1, part_count: parts.length,
            payload: {...record.payload, content: card}, content_hash: hash(card)
        }}, {upsert: true, returnDocument: 'after'});
        await keepHistoryWrite(db, record.user_id, record.history_version, 'jobs', job._id);
        queued.push(visibleJob(job));
        // Existing jobs created before splitting retain their original semantics until confirmed retry.
        if (queued[0].part_count === undefined) break;
    }
    return queued;
}

async function listTargets(token, deck) {
    const response = deck === undefined ? await maimemoRequest(token, `${decksPath}?offset=0&limit=100`) :
        await maimemoRequest(token, `${deckPath(remoteId(deck))}/chapters`);
    const list = deck === undefined ? response?.decks : response?.chapters;
    if (!Array.isArray(list)) throw new HttpError(502, 'markji_response', '无法读取墨墨牌组或章节。');
    return list.filter(item => typeof item?.id === 'string').map(item => ({
        id: item.id,
        name: item.name ?? item.title ?? item.id
    }));
}

export function registerCards(app, db, authorize) {
    const jobs = db.collection('jobs');
    app.post('/api/cards/connect', authorize, async (req, res) => {
        requireCardAccount(req.session);
        const token = validateMaimemoToken(req.body?.token);
        const markji_token_cipher = encryptToken(token);
        const items = await listTargets(token);
        const update = await db.collection('users').updateOne({
            _id: req.session.user_id, markji_revision: req.session.markji_revision ?? null
        }, {
            $set: {markji_token_cipher}, $unset: {markji_disconnected: ''}
        });
        if (!update.matchedCount) throw new HttpError(409, 'connection_changed', '记忆卡连接已变更，请重新提交。');
        res.json({items});
    });

    app.get('/api/cards/targets', authorize, async (req, res) => {
        requireCardAccount(req.session);
        const token = await getStoredToken(db, req.session.user_id, {markji: true});
        res.json({items: await listTargets(token, req.query.deck)});
    });

    app.post('/api/cards/create', authorize, async (req, res) => {
        const grammar_version = requireWrite(req.session);
        const {user_id, history_version} = req.session;
        const {generation_id, deck_id, chapter_id} = req.body ?? {};
        const deck = remoteId(deck_id);
        const chapter = remoteId(chapter_id);
        const {_id, story} = await ownStory(db, user_id, String(generation_id ?? ''));
        let content;
        try {
            content = toMarkji(story);
        } catch (error) {
            throw badInput(error.message);
        }
        const idempotency_key = hash(JSON.stringify([user_id, _id, 'cloze', deck, chapter]));
        const credential_hash = hash(await getStoredToken(db, user_id, {markji: true}));
        const record = {
            user_id,
            history_version,
            credential_hash,
            generation_id: _id,
            type: 'markji_create',
            idempotency_key,
            status: 'pending',
            attempts: 0,
            next_retry_at: new Date(),
            created_at: new Date(),
            payload: {deck, chapter, content, grammar_version},
            content_hash: hash(content)
        };
        const items = await queueCardParts(db, idempotency_key, record, content);
        res.status(202).json({...items[0], items});
    });

    app.get('/api/jobs/:id', authorize, async (req, res) => {
        const job = await jobs.findOne({_id: req.params.id, user_id: req.session.user_id});
        if (!job) throw new HttpError(404, 'job_not_found', '找不到这个写卡任务。');
        res.json(visibleJob(job));
    });

    app.get('/api/generations/:id/jobs', authorize, async (req, res) => {
        const {user_id} = req.session;
        const {_id: generation_id} = await ownStory(db, user_id, req.params.id);
        const records = await jobs.find({user_id, generation_id}).sort({created_at: -1}).limit(20).toArray();
        res.json({items: records.map(visibleJob)});
    });

    app.post('/api/jobs/:id/retry', authorize, async (req, res) => {
        requireWrite(req.session);
        if (req.body?.confirmed !== true) throw badInput('请先在墨墨确认卡片是否已创建。');
        const credential_hash = hash(await getStoredToken(db, req.session.user_id, {markji: true}));
        const filter = {
                _id: req.params.id, user_id: req.session.user_id,
                status: {$in: ['failed', 'needs_reconcile']}, next_retry_at: null, locked_until: null
        };
        const previous = await jobs.findOne(filter);
        if (!previous) throw new HttpError(409, 'job_busy', '任务正在运行、已成功或无法重试。');
        const {payload} = previous;
        const parts = splitCardContent(payload.content);
        const split = parts.length > 1;
        const job = await jobs.findOneAndUpdate(filter,
            {
                $set: {
                    status: 'pending', next_retry_at: new Date(), reconcile_attempts: 0, credential_hash,
                    ...(split && {
                        part: 1, part_count: parts.length, payload: {...payload, content: parts[0]},
                        content_hash: hash(parts[0])
                    })
                },
                $unset: {baseline_ids: '', error: ''}
            }, {returnDocument: 'after'});
        if (!job) throw new HttpError(409, 'job_busy', '任务正在运行、已成功或无法重试。');
        const items = split ? await queueCardParts(db, job._id, {
            user_id: job.user_id, history_version: req.session.history_version, credential_hash,
            generation_id: job.generation_id, type: job.type, status: 'pending',
            attempts: 0, next_retry_at: new Date(), created_at: new Date(), payload
        }, payload.content) : [visibleJob(job)];
        res.status(202).json({...items[0], items});
    });
}

async function getChapter(token, {deck, chapter}, withCards = false) {
    const response = await maimemoRequest(token, `${chapterPath(deck, chapter)}${withCards ? '?with_cards=true' : ''}`);
    if (response?.chapter?.id !== chapter || !Array.isArray(response.chapter.card_ids)) {
        throw new HttpError(502, 'markji_response', '无法确认远端章节的卡片清单。');
    }
    return response;
}

export async function processCardJob(db) {
    if (markjiGrammarVersion() === null) return;
    const jobs = db.collection('jobs');
    const now = new Date();
    await jobs.updateMany({status: 'running', locked_until: {$lte: now}, baseline_ids: {$exists: true}},
        {$set: {status: 'needs_reconcile', next_retry_at: now}, $unset: {lock_id: '', locked_until: ''}});
    await jobs.updateMany({status: 'running', locked_until: {$lte: now}, baseline_ids: {$exists: false}},
        {$set: {status: 'pending', next_retry_at: now}, $unset: {lock_id: '', locked_until: ''}});
    const lock_id = randomUUID();
    const job = await jobs.findOneAndUpdate({
            status: {$in: ['pending', 'needs_reconcile']},
            next_retry_at: {$lte: now, $type: 'date'}, $or: [{locked_until: null}, {locked_until: {$lte: now}}]
        },
        {$set: {lock_id, locked_until: new Date(Date.now() + 90_000)}}, {
            sort: {next_retry_at: 1},
            returnDocument: 'after'
        });
    if (!job) return;
    const lock = {_id: job._id, lock_id};
    const finish = fields => jobs.updateOne(lock, {$set: fields, $unset: {lock_id: '', locked_until: ''}});
    let mayHaveCreated = job.status === 'needs_reconcile';

    try {
        const token = await getStoredToken(db, job.user_id, {markji: true});
        if (job.credential_hash && hash(token) !== job.credential_hash) {
            throw new HttpError(409, 'markji_credentials_changed', '记忆卡凭证已变更，请核对目标后重试。');
        }
        const {payload} = job;
        if (mayHaveCreated) {
            const {chapter, cards} = await getChapter(token, payload, true);
            const before = new Set(job.baseline_ids);
            const added = chapter.card_ids.filter(id => !before.has(id));
            const observed = new Map((Array.isArray(cards) ? cards : []).map(card => [card.id, card]));
            if (added.every(id => observed.has(id))) {
                const matches = added.map(id => observed.get(id)).filter(card => card.grammar_version === payload.grammar_version &&
                    typeof card.content === 'string' && hash(card.content) === job.content_hash);
                if (matches.length === 1) {
                    await finish({
                        status: 'succeeded',
                        remote_card_id: matches[0].id,
                        next_retry_at: null,
                        error: null
                    });
                    return;
                }
            }
            throw new HttpError(502, 'markji_unconfirmed', '还无法确认远端卡片。请在墨墨查看目标章节。');
        }

        const {chapter} = await getChapter(token, payload);
        await reserveDailyQuota(db, job.user_id, 'markji');
        if (await getStoredToken(db, job.user_id, {markji: true}) !== token) {
            throw new HttpError(409, 'markji_credentials_changed', '记忆卡凭证已变更，请核对目标后重试。');
        }
        const updated = await jobs.updateOne(lock, {
            $set: {status: 'running', baseline_ids: chapter.card_ids, credential_hash: hash(token)},
            $inc: {attempts: 1}
        });
        if (!updated.matchedCount) return;
        mayHaveCreated = true;
        const {deck, chapter: chapterId, content, grammar_version} = payload;
        // Markji validates IDs in the JSON body as internal ObjectIds. Public IDs belong in the URL.
        const response = await maimemoRequest(token, `${chapterPath(deck, chapterId)}/cards`, {
            method: 'POST', write: true, body: {card: {content, grammar_version}},
        });
        if (typeof response?.card?.id !== 'string' || !response.card.id) {
            throw new HttpError(502, 'markji_unconfirmed', '建卡结果未返回卡片 ID，正在核对。');
        }
        await finish({status: 'succeeded', remote_card_id: response.card.id, next_retry_at: null, error: null});
    } catch (error) {
        const message = error instanceof HttpError ? error.message : '写卡任务暂时无法完成。';
        // These responses explicitly reject the write. Transport and upstream server failures still need reconciliation.
        const rejected = error instanceof HttpError &&
            ['maimemo_credentials', 'maimemo_rate_limit', 'markji_rejected'].includes(error.code);
        if (!mayHaveCreated || (job.status !== 'needs_reconcile' && rejected)) {
            await finish({status: 'failed', next_retry_at: null, error: message});
            return;
        }
        const rounds = (job.reconcile_attempts ?? 0) + (job.status === 'needs_reconcile' ? 1 : 0);
        await finish({
            status: 'needs_reconcile', reconcile_attempts: rounds,
            next_retry_at: rounds < 3 ? new Date(Date.now() + 5000 * (rounds + 1)) : null, error: message
        });
    }
}
