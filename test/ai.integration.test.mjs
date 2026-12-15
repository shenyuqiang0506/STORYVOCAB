import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import express from 'express';
import {MongoClient} from 'mongodb';
import {createIndexes} from '../api/database.mjs';
import {getUserDailyQuotaUsed, reserveDailyQuota, reserveModelTokens, resetUserDailyQuota} from '../api/quotas.mjs';
import {registerStories} from '../api/stories.mjs';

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

async function setup(t, request, deadline = 5000) {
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
    }, {request, deadline});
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
    return {db, post, used, tokens, stories: db.collection('generations')};
}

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
