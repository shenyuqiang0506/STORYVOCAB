import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import express from 'express';
import {MongoClient} from 'mongodb';
import {validateModels} from '../api/ai-settings.mjs';
import {createIndexes} from '../api/database.mjs';
import {abortUserGenerations} from '../api/active-tasks.mjs';
import {
    getUserDailyQuotaUsed, quotaBucketId, recoverDailyQuotas, reserveDailyQuota, reserveModelTokens,
    resetUserDailyQuota, withQuota
} from '../api/quotas.mjs';
import {registerStories} from '../api/stories.mjs';
import {invalidateUserReviews} from '../api/reviews.mjs';
import {studyDate} from '../api/study.mjs';

const uri = process.env.TEST_MONGODB_URI;
const options = {skip: !uri, timeout: 15_000};
const valid = {
    title: 'Art',
    paragraphs: [{sentences: [{en: 'Art helps me recall.', zh: '艺术帮我回忆。'}]}],
    vocabulary: [{word: 'art', meaning: '艺术'}, {word: 'recall', meaning: '回想'}],
};
const body = () => ({request_id: randomUUID(), words: ['art', 'recall'], deep_thinking: true});
const reply = (total_tokens, content = valid, finish_reason = 'stop') => Response.json({
    usage: {total_tokens}, choices: [{finish_reason, message: {content: JSON.stringify(content)}}]
});

async function setup(t, request, deadline = 5000, deepDeadline) {
    const client = new MongoClient(uri);
    const db = client.db('ai_test_' + randomUUID().replaceAll('-', ''));
    const config = {AI_MODE: 'compatible', AI_API_KEY: 'fixture', AI_MODEL: 'local-test',
        AI_BASE_URL: 'https://api.deepseek.com/v1', AI_PAUSED: 'false', DAILY_GLOBAL_AI_LIMIT: '0',
        DAILY_USER_AI_LIMIT: '20', DAILY_GLOBAL_TOKEN_LIMIT: '0'};
    for (const [name, value] of Object.entries(config)) {
        const old = process.env[name];
        process.env[name] = value;
        t.after(() => {
            if (old === undefined) delete process.env[name];
            else process.env[name] = old;
        });
    }
    const app = express();
    app.use(express.json());
    registerStories(app, db, (req, _res, next) => {
        req.session = {user_id: req.get('User'), history_version: 0};
        next();
    }, {request, deadline, ...(deepDeadline !== undefined && {deepDeadline})});
    app.use((error, _req, res, _next) => res.status(error.status ?? 500).json({code: error.code, message: error.message}));
    const server = app.listen(0, '127.0.0.1');
    t.after(async () => {
        server.closeAllConnections();
        server.close();
        try { await db.dropDatabase(); } finally { await client.close(); }
    });
    await once(server, 'listening');
    await createIndexes(db);
    async function post(path, data, status, user = 'alice', signal) {
        const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, {
            method: 'POST', body: JSON.stringify(data), headers: {User: user, 'Content-Type': 'application/json'}, signal
        });
        const result = await response.json();
        assert.equal(response.status, status, result.message);
        return result;
    }
    const used = (user = 'alice', action) => getUserDailyQuotaUsed(db, user, action);
    const tokens = () => used('__site_global_tokens__', 'tokens');
    async function get(path, user = 'alice', status = 200) {
        const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, {headers: {User: user}});
        const result = await response.json();
        assert.equal(response.status, status, result.message);
        return result;
    }
    return {db, post, get, used, tokens, stories: db.collection('generations')};
}

async function finished(get, path) {
    for (let i = 0; i < 100; i++) {
        const job = await get(path);
        if (job.status !== 'running') return job;
        await delay(10);
    }
    assert.fail('job did not finish');
}

test('background generation survives departure, shares work and exposes only the owner’s status', options, async t => {
    const {promise: entered, resolve: started} = Promise.withResolvers();
    const {promise: gate, resolve: finish} = Promise.withResolvers();
    let calls = 0;
    const {post, get, used, stories} = await setup(t, async () => {
        calls++;
        started();
        await gate;
        return reply(60);
    });
    const input = {...body(), background: true};
    const path = 'generate/' + input.request_id;
    assert.equal((await post('generate', input, 202)).job_id, input.request_id);
    await entered;
    assert.equal((await get(path)).stage, 'writing');
    await get(path, 'bob', 404);
    await post('generate', input, 202);
    await post('generate', {...input, style: '旅行'}, 409);
    finish();
    const complete = await finished(get, path);
    assert.equal(complete.status, 'succeeded');
    assert.equal((await get(path)).id, complete.id);
    await get(path, 'bob', 404);
    await post('generate', {...input, style: '旅行'}, 409);
    assert.equal((await post('generate', input, 200)).id, complete.id);
    assert.equal((await post('generate', {...input, background: false}, 201)).id, complete.id);
    assert.equal(calls, 1);
    assert.equal(await used(), 1);
    assert.equal(await stories.countDocuments(), 1);
});

test('background cancel and failed retry return terminal states after releasing quota', options, async t => {
    let calls = 0;
    const {promise, resolve} = Promise.withResolvers();
    const {post, get, used, stories} = await setup(t, async (_url, {signal}) => {
        if (++calls === 1) {
            resolve();
            await delay(4000, null, {signal});
        }
        return calls === 2 ? Response.json({}, {status: 502}) : reply(10);
    });
    const input = {...body(), background: true};
    const path = 'generate/' + input.request_id;
    await post('generate', input, 202);
    await promise;
    assert.equal((await post(path + '/cancel', {}, 200, 'bob')).cancelled, false);
    assert.equal((await post(path + '/cancel', {}, 200)).cancelled, true);
    assert.equal((await finished(get, path)).status, 'cancelled');
    assert.equal(await used(), 0);
    await post('generate', input, 202);
    assert.equal((await finished(get, path)).code, 'model_unavailable');
    assert.equal(await stories.countDocuments(), 0);
    assert.equal(await used(), 0);
    await post('generate', input, 202);
    assert.equal((await finished(get, path)).status, 'succeeded');
    assert.equal(await used(), 1);
});

test('review queue uses actual graded attempts and excludes other accounts and deleted stories', options, async t => {
    const {db, get, post} = await setup(t, () => assert.fail('unexpected model request'));
    const {id} = await post('stories/import', {en_paragraphs: ['Art helps me recall.'], vocabulary: valid.vocabulary}, 201);
    const path = 'generations/' + id;
    assert.equal((await get('reviews')).pending, 0);
    const attempt = {attempt_id: randomUUID(), answers: {2: 'recall'}};
    await post(path + '/practice', attempt, 200);
    await post(path + '/practice', attempt, 200);
    const graded = await get('reviews');
    assert.equal(graded.pending, 1);
    assert.deepEqual(graded.due, []);
    assert.equal(graded.mastery.find(item => item.key === 'art').wrong_count, 1);
    await db.collection('practice_sessions').updateOne({}, {$set: {checked_at: new Date(Date.now() - 86_400_000)}});
    // Backdating bypasses the normal write path and its cache invalidation.
    invalidateUserReviews(db, 'alice');
    assert.deepEqual((await get('reviews')).due, ['art']);
    assert.equal((await get('reviews', 'bob')).pending, 0);
    await post(path + '/delete', {}, 200);
    assert.equal((await get('reviews')).pending, 0);
});

test('one request ID shares retries, remains replayable and rejects a changed payload', options, async t => {
    let calls = 0;
    const {post, used, tokens, stories} = await setup(t, async () => {
        calls++;
        await delay(25);
        return calls === 1 ? reply(120, {}, 'length') : reply(30);
    });
    const input = body();
    const [first, concurrent] = await Promise.all([post('generate', input, 201), post('generate', input, 201)]);
    assert.equal(concurrent.id, first.id);
    assert.equal((await post('generate', input, 201)).id, first.id);
    assert.equal((await post('generate', {...input, level: '高级'}, 409)).code, 'generation_conflict');
    assert.equal(calls, 2);
    assert.equal(await used(), 1);
    assert.equal(await used('__site_global__'), 1);
    assert.equal(await tokens(), 150);
    assert.equal((await stories.findOne({})).usage.total_tokens, 150);
    assert.equal(await stories.countDocuments(), 1);
    assert.notEqual((await post('generate', input, 201, 'bob')).id, first.id);
    assert.equal(await used('bob'), 1);
    assert.equal(await tokens(), 180);
});

test('rejected, invalid and missing-word completions refund counts but retain reported costs', options, async t => {
    const missing = {...valid, paragraphs: [{sentences: [{en: 'Art.', zh: '艺术。'}]}]};
    const replies = [Response.json({usage: {total_tokens: 7}}, {status: 502}), reply(15, {}), reply(20, missing)];
    const {post, used, tokens, stories} = await setup(t, async () => replies.shift());
    assert.equal((await post('generate', body(), 502)).code, 'model_unavailable');
    assert.equal((await post('generate', body(), 502)).code, 'model_invalid_story');
    assert.equal(await used(), 0);
    assert.equal(await used('__site_global__'), 0);
    assert.equal(await tokens(), 42);
    assert.equal(await stories.countDocuments(), 0);
});

test('translation failure refunds its own quota, success is cached and both calls count tokens', options, async t => {
    let calls = 0;
    const {post, used, tokens} = await setup(t, async () => ++calls === 1 ? reply(12, {}) :
        reply(28, {translations: [{index: 0, zh: '艺术帮我回忆。'}]}));
    const {id} = await post('stories/import', {en_paragraphs: ['Art helps me recall.'], vocabulary: valid.vocabulary}, 201);
    const path = `generations/${id}/paragraphs/0/translate`;
    await post(path, {}, 502);
    assert.equal(await used('alice', 'translation'), 0);
    await post(path, {}, 200);
    await post(path, {}, 200);
    assert.equal(calls, 2);
    assert.equal(await used('alice', 'translation'), 1);
    assert.equal(await used(), 0);
    assert.equal(await tokens(), 40);
});

test('legacy bold text can be translated once, but concurrent paragraph edits are protected', options, async t => {
    let calls = 0;
    const {post, used, stories} = await setup(t, async (_url, options) => {
        assert.ok(!JSON.parse(options.body).messages[1].content.includes('**'));
        if (++calls === 2) await stories.updateOne({title: 'edited'}, {$set: {'story.paragraphs.0.en': 'Changed.'}});
        return reply(30, {translations: [{index: 0, zh: '**艺术**。'}, {index: 1, zh: '我记得。'}]});
    });
    async function insert(title) {
        const pair = {en: 'I love **art**. I recall.', zh: '我爱艺术，我记得。'};
        const {insertedId} = await stories.insertOne({source: 'ai', user_id: 'alice', title,
            story: {paragraphs: [{...pair, sentences: [pair]}]}});
        return 'generations/' + insertedId + '/paragraphs/0/translate';
    }
    const path = await insert('legacy');
    const translated = await post(path, {}, 200);
    assert.deepEqual(translated.sentences[0], {en: 'I love art.', zh: '艺术。'});
    assert.deepEqual(await post(path, {}, 200), translated);
    assert.equal(calls, 1);
    assert.equal((await stories.findOne({title: 'legacy'})).quota_receipts.length, 1);
    assert.equal((await post(await insert('edited'), {}, 409)).code, 'paragraph_changed');
    assert.equal(await used('alice', 'translation'), 1);
});

test('recovery refunds only abandoned holds and preserves saved work, including partial settlements', options, async t => {
    const {db, stories, used, post} = await setup(t, async () => reply(10));
    await post('generate', body(), 201);
    const {quota_receipts: [saved]} = await stories.findOne({});
    const now = new Date();
    const quotas = db.collection('daily_quotas');
    // Recreate a crash after writing the story and settling only the site counter.
    const userBucket = quotaBucketId('alice', 'generation', studyDate(now));
    await quotas.updateOne({_id: userBucket}, {$set: {['pending.' + saved]: now}});
    await reserveDailyQuota(db, 'alice', 'generation', now);
    await reserveDailyQuota(db, 'alice', 'translation', now);
    const legacy = randomUUID();
    await quotas.insertOne({_id: 'legacy', used: 2, pending: {[legacy]: true}});
    await recoverDailyQuotas(db, now);
    assert.equal((await quotas.findOne({_id: userBucket})).pending[saved], undefined);
    assert.equal((await quotas.findOne({_id: 'legacy'})).used, 1);
    assert.equal(await used(), 2);
    assert.equal(await used('__site_global__'), 2);
    assert.equal(await used('alice', 'translation'), 1);
    const later = new Date(+now + 181_000);
    await Promise.all([recoverDailyQuotas(db, later), recoverDailyQuotas(db, later)]);
    assert.equal(await used(), 1);
    assert.equal(await used('__site_global__'), 1);
    assert.equal(await used('alice', 'translation'), 0);
    assert.equal(await quotas.countDocuments({pending: {$gt: {}}}), 0);
});

test('active work is protected during recovery and a lost write acknowledgement still counts once', options, async t => {
    const {db, used, stories} = await setup(t, () => assert.fail('unexpected model request'));
    await assert.rejects(withQuota(db, 'alice', 'translation', async (reserve, receipt) => {
        await reserve();
        await recoverDailyQuotas(db, new Date(Date.now() + 300_000));
        assert.equal(await used('alice', 'translation'), 1);
        await stories.insertOne({quota_receipts: [receipt]});
        throw new Error('lost acknowledgement');
    }), /lost acknowledgement/);
    await recoverDailyQuotas(db, new Date(Date.now() + 300_000));
    assert.equal(await used('alice', 'translation'), 1);
    assert.equal(await db.collection('daily_quotas').countDocuments({pending: {$gt: {}}}), 0);
});

for (const reason of ['cancel', 'disconnect', 'deadline']) {
    test(`${reason} interrupts the model, releases quota and does not save`, options, async t => {
        let start;
        const started = new Promise(resolve => { start = resolve; });
        let calls = 0;
        const {post, used, tokens, stories} = await setup(t, async (_url, {signal}) => {
            calls++;
            if (reason === 'deadline' && calls === 1) return reply(10, {}, 'length');
            start(signal);
            await delay(5000, null, {signal});
            return reply(20);
        }, reason === 'deadline' ? 400 : 5000);
        const input = body();
        const controller = new AbortController();
        const result = post('generate', input, reason === 'deadline' ? 504 : 409, 'alice', controller.signal);
        const upstream = await started;
        if (reason === 'disconnect') {
            controller.abort();
            await assert.rejects(result, {name: 'AbortError'});
        } else if (reason === 'cancel') {
            const path = `generate/${input.request_id}/cancel`;
            assert.equal((await post(path, {}, 200, 'bob')).cancelled, false);
            assert.equal((await post(path, {}, 200)).cancelled, true);
            assert.equal((await result).code, 'generation_cancelled');
        } else {
            assert.equal((await result).code, 'model_timeout');
        }
        for (let i = 0; i < 100 && (await used() || await used('__site_global__')); i++) await delay(10);
        assert.ok(upstream.aborted);
        assert.equal(await used(), 0);
        assert.equal(await used('__site_global__'), 0);
        assert.equal(await tokens(), reason === 'deadline' ? 10 : 0);
        assert.equal(await stories.countDocuments(), 0);
        assert.equal(calls, reason === 'deadline' ? 2 : 1);
    });
}

test('quota settlement is scoped to its own reservation, including resets and concurrent token holds', options, async t => {
    const {db, used, tokens} = await setup(t, () => assert.fail('unexpected model request'));
    const old = await reserveDailyQuota(db, 'alice', 'generation');
    await resetUserDailyQuota(db, 'alice');
    const fresh = await reserveDailyQuota(db, 'alice', 'generation');
    await Promise.all([old.release(), old.release()]);
    await fresh.commit();
    await fresh.release();
    assert.equal(await used(), 1);
    assert.equal(await used('__site_global__'), 1);
    await db.collection('site_settings').insertOne({_id: 'default', daily_global_token_limit: 5000});
    const reserve = () => reserveModelTokens(db, 'model', [], 4096);
    const holds = await Promise.allSettled([reserve(), reserve()]);
    assert.equal(holds.filter(h => h.status === 'fulfilled').length, 1);
    assert.equal(holds.find(h => h.status === 'rejected').reason.code, 'global_quota_reached');
    const finish = holds.find(h => h.status === 'fulfilled').value;
    await finish({total_tokens: 800});
    await finish({total_tokens: 800});
    assert.equal(await tokens(), 800);
    await assert.rejects(reserve(), {code: 'global_quota_reached'});
});

test('failed calls are throttled independently of successful daily counts', options, async t => {
    const {db} = await setup(t, () => assert.fail('unexpected model request'));
    const now = new Date('2040-11-13T15:59:00Z');
    for (let i = 0; i < 12; i++) {
        const ticket = await reserveDailyQuota(db, 'alice', 'generation', now);
        await ticket.release();
    }
    assert.equal(await getUserDailyQuotaUsed(db, 'alice', 'generation', now), 0);
    await assert.rejects(reserveDailyQuota(db, 'alice', 'generation', now), {code: 'ai_retry_limit'});
    const next = await reserveDailyQuota(db, 'alice', 'generation', new Date(+now + 301_000));
    await next.commit();
});

test('a failed database save refunds the attempt without erasing its model usage', options, async t => {
    const {db, post, used, tokens, stories} = await setup(t, async () => reply(50));
    await db.command({collMod: 'generations', validator: {source: 'import'}});
    await post('generate', body(), 500);
    assert.equal(await used(), 0);
    assert.equal(await used('__site_global__'), 0);
    assert.equal(await tokens(), 50);
    assert.equal(await stories.countDocuments(), 0);
});

test('deep thinking background tasks use extended outer deadline across two rounds', options, async t => {
    let calls = 0;
    const partial = {
        title: 'Draft',
        paragraphs: [{sentences: [{en: 'Art only.', zh: '只有艺术。'}]}],
        vocabulary: [{word: 'art', meaning: '艺术'}, {word: 'recall', meaning: '回想'}],
    };
    const {post, get} = await setup(t, async (_url, {signal}) => {
        calls++;
        await delay(70, null, {signal});
        return calls % 2 === 1 ? reply(40, partial) : reply(50, valid);
    }, 100, 600);

    const deepJob = {...body(), deep_thinking: true, background: true};
    await post('generate', deepJob, 202);
    const result = await finished(get, `generate/${deepJob.request_id}`);
    assert.equal(result.status, 'succeeded');
    assert.equal(calls, 2);

    const regularJob = {...body(), deep_thinking: false, background: true};
    await post('generate', regularJob, 202);
    const timedOut = await finished(get, `generate/${regularJob.request_id}`);
    assert.equal(timedOut.status, 'failed');
    assert.equal(timedOut.code, 'model_timeout');
});

test('disabling an account aborts in-flight background generation, releases quota, and refuses persistence', options, async t => {
    const {promise: entered, resolve: started} = Promise.withResolvers();
    let upstreamSignal;
    const {db, post, get, used, stories} = await setup(t, async (_url, {signal}) => {
        upstreamSignal = signal;
        started();
        await delay(5000, null, {signal});
        return reply(30);
    });
    await db.collection('users').insertOne({_id: 'alice', created_at: new Date(), history_version: 0});
    const input = {...body(), background: true};
    const path = `generate/${input.request_id}`;
    await post('generate', input, 202);
    await entered;

    await db.collection('users').updateOne({_id: 'alice'}, {$set: {disabled_at: new Date()}});
    assert.equal(abortUserGenerations(db, 'alice'), 1);

    const terminal = await finished(get, path);
    assert.equal(terminal.status, 'cancelled');
    assert.ok(upstreamSignal.aborted);
    assert.equal(await used('alice'), 0);
    assert.equal(await stories.countDocuments({user_id: 'alice'}), 0);
    assert.equal((await post('generate', body(), 403)).code, 'account_disabled');
});

test('adjacent spelling swaps stay wrong in cloze, custom reading and flash practice', options, async t => {
    const {post, get, used} = await setup(t, () => assert.fail('spelling practice must not call a model'));
    const {id} = await post('stories/import', {
        title:'The parcel', en_paragraphs:['We received a parcel. We receive letters every week.'],
        vocabulary:[{word:'receive',meaning:'收到'},{word:'parcel',meaning:'包裹'}]
    }, 201);
    const path = 'generations/'+id+'/practice';
    const first = await post(path,{attempt_id:randomUUID(),answers:{1:'recieve',2:'parcel'}},200);
    assert.equal(first.correct_count,1);
    assert.equal(first.answer_items[0].correct,false);
    const reading = await post(path,{attempt_id:randomUUID(),positions:[2],answers:{1:'recieved'}},200);
    assert.equal(reading.correct_count,0);
    const flash = await post('reviews/flash',{
        attempt_id:randomUUID(),items:[{word:'receive',story_id:id,answer:'recieved'}]
    },200);
    assert.equal(flash.items[0].near,true);
    assert.equal(flash.items[0].correct,false);
    assert.equal(flash.correct_count,0);
    assert.equal((await get('reviews')).mastery.find(m=>m.key==='receive').level,'struggling');
    const corrected = await post(path,{attempt_id:randomUUID(),answers:{1:'RECEIVED',2:'parcel'}},200);
    assert.equal(corrected.correct_count,2);
    assert.equal(await used('alice'),0);
});

test('flash drill and multi-context lookup advance review ladder and mastery with zero AI calls', options, async t => {
    const {db, post, get, tokens, used} = await setup(t, () => assert.fail('flash drill must not call AI model'));
    const first = await post('stories/import', {
        title: 'Public Speech',
        en_paragraphs: ['She addressed the students calmly. Art inspired them.'],
        zh_paragraphs: ['她平静地向学生发表演说。艺术启发了他们。'],
        vocabulary: [{word: 'address', meaning: '发表演说'}, {word: 'art', meaning: '艺术'}]
    }, 201);
    const second = await post('stories/import', {
        title: 'Policy Reform',
        en_paragraphs: ['The committee recalled how they addressed urgent risks.'],
        zh_paragraphs: ['委员会回想起他们如何应对紧迫风险。'],
        vocabulary: [{word: 'recall', meaning: '回想'}, {word: 'address', meaning: '应对、处理'}]
    }, 201);

    const yesterday = new Date(Date.now() - 86_400_000);
    await post(`generations/${first.id}/practice`, {attempt_id: randomUUID(), answers: {1: 'wrong', 2: 'art'}}, 200);
    await post(`generations/${second.id}/practice`, {attempt_id: randomUUID(), answers: {1: 'wrong', 2: 'wrong'}}, 200);
    await db.collection('practice_sessions').updateMany({user_id: 'alice'}, {$set: {checked_at: yesterday}});

    const before = await get('reviews');
    assert.deepEqual(before.due.sort(), ['address', 'recall']);
    assert.equal(before.mastery.find(m => m.key === 'address')?.level, 'struggling');
    assert.equal(before.mastery.find(m => m.key === 'recall')?.level, 'learning');
    assert.equal(before.mastery.find(m => m.key === 'art')?.level, 'familiar');

    const round = await get('reviews/flash?limit=5');
    assert.equal(round.items.length, 2);
    for (const card of round.items) {
        assert.equal(card.options.length, 4);
        assert.ok(card.options.includes(card.surface));
        assert.ok(card.segments.some(seg => seg.hit));
    }

    const attemptId = randomUUID();
    const submitted = await post('reviews/flash', {
        attempt_id: attemptId,
        items: round.items.map(card => ({
            word: card.word,
            story_id: card.story_id,
            answer: card.word === 'address' ? card.surface : 'recal',
        }))
    }, 200);
    assert.equal(submitted.correct_count, 1);
    assert.equal(submitted.items.find(item => item.word === 'recall')?.near, true);
    assert.deepEqual(submitted.reviews.due, []);
    assert.equal(submitted.reviews.pending, 2);
    assert.equal(submitted.reviews.next_date, studyDate(new Date(Date.now() + 86_400_000)));
    assert.equal(submitted.reviews.mastery.find(m => m.key === 'address')?.level, 'learning');
    assert.equal(submitted.reviews.mastery.find(m => m.key === 'address')?.step, 1);
    assert.equal(submitted.reviews.mastery.find(m => m.key === 'recall')?.level, 'struggling');

    // Idempotent replay with identical answers returns same result; altered answers conflict
    const replayed = await post('reviews/flash', {
        attempt_id: attemptId,
        items: round.items.map(card => ({
            word: card.word,
            story_id: card.story_id,
            answer: card.word === 'address' ? card.surface : 'recal',
        }))
    }, 200);
    assert.equal(replayed.checked_at, submitted.checked_at);
    await post('reviews/flash', {
        attempt_id: attemptId,
        items: round.items.map(card => ({word: card.word, story_id: card.story_id, answer: 'different'}))
    }, 409);

    assert.equal(await used('alice'), 0);
    assert.equal(await tokens(), 0);
});

test('disabling the thinking model keeps ordinary DeepSeek generation and translation non-thinking', options, async t => {
    const calls = [];
    const {db, post} = await setup(t, async (_url, init) => {
        calls.push(JSON.parse(init.body).thinking);
        return calls.length === 1 ? reply(12) : reply(28, {translations: [{index: 0, zh: '艺术帮我回忆。'}]});
    });
    await db.collection('site_settings').insertOne({_id: 'ai', ...validateModels({
        model: 'local-test', thinking: '', fallback: '', prices: []
    })});
    assert.equal((await post('generate', body(), 503)).code, 'deep_thinking_unavailable');
    await post('generate', {...body(), deep_thinking: false}, 201);
    const {id} = await post('stories/import', {en_paragraphs: ['Art helps me recall.'], vocabulary: valid.vocabulary}, 201);
    await post('generations/' + id + '/paragraphs/0/translate', {}, 200);
    assert.deepEqual(calls, [{type: 'disabled'}, {type: 'disabled'}]);
});

test('configured failover stays on one provider, records timing and charges one generation', options, async t => {
    const calls = [];
    const {db, post, used} = await setup(t, async (url, init) => {
        assert.equal(url, 'https://api.deepseek.com/v1/chat/completions');
        calls.push(JSON.parse(init.body).model);
        return calls.length === 1 ? Response.json({}, {status: 503}) : reply(100);
    });
    await db.collection('site_settings').insertOne({_id: 'ai', ...validateModels({
        model: 'deepseek-v4-pro', thinking: 'local-test', fallback: 'local-test', prices: []
    })});
    const {id} = await post('generate', {...body(), deep_thinking: false}, 201);
    assert.deepEqual(calls, ['deepseek-v4-pro', 'local-test']);
    assert.equal(await used(), 1);
    const ledger = await db.collection('daily_quotas').findOne({usage_day: {$exists: true}});
    const rows = Object.values(ledger.models);
    assert.equal(rows.length, 2);
    assert.ok(rows.every(row => row.measured === 1 && row.duration_ms >= 0));
    assert.equal(rows.find(row => row.model === calls[0]).failures.provider, 1);
    await post('generations/' + id + '/feedback', {category: 'meaning'}, 200);
    await post('generations/' + id + '/delete', {}, 200);
    assert.equal(await db.collection('story_feedback').countDocuments(), 0);
});
