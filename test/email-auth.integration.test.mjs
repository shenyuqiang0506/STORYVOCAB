import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes, randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {MongoClient} from 'mongodb';
import {hash} from '../api/maimemo.mjs';

const mongoUri = process.env.TEST_MONGODB_URI;
const origin = 'http://127.0.0.1:3000';
const originalToken = 'test-momo-original';
const replacementToken = 'test-momo-replacement';
const password = 'integration-password';

function browser() {
    const cookies = new Map();
    return {
        async request(path, {body, status = 200} = {}) {
            const response = await fetch(`${origin}/api${path}`, {
                method: body === undefined ? 'GET' : 'POST',
                headers: {'Content-Type': 'application/json', Cookie: [...cookies.values()].join('; ')},
                body: body === undefined ? undefined : JSON.stringify(body),
                signal: AbortSignal.timeout(5000)
            });
            for (const header of response.headers.getSetCookie()) {
                const pair = header.split(';', 1)[0];
                cookies.set(pair.slice(0, pair.indexOf('=')), pair);
            }
            const result = await response.json();
            assert.equal(response.status, status, `${path}: ${result.code ?? 'unexpected status'}`);
            return result;
        }
    };
}

test('email accounts keep legacy history and isolate it after replacing a Maimemo token', {
    skip: !mongoUri,
    timeout: 35_000
}, async t => {
    const uri = new URL(mongoUri);
    uri.pathname = `/storyvocab_email_test_${randomBytes(6).toString('hex')}`;
    const client = new MongoClient(uri.toString());
    const db = client.db();
    const apiLogs = [];
    let api;
    const upstream = createServer((req, res) => {
        const word = new Map([
            [`Bearer ${originalToken}`, 'original'],
            [`Bearer ${replacementToken}`, 'replacement']
        ]).get(req.headers.authorization);
        if (!word) {
            res.writeHead(403).end();
            return;
        }
        res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify({data: {today_items: [
            {voc_id: word, voc_spelling: word, order: 1, first_response: 'FORGET', is_new: false, is_finished: true}
        ]}}));
    });
    t.after(async () => {
        if (api?.exitCode === null) {
            const closed = new Promise(resolve => api.once('exit', resolve));
            api.kill();
            await closed;
        }
        upstream.close();
        try {
            await db.dropDatabase();
        } finally {
            await client.close();
        }
    });

    await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
    const legacyId = `token:${hash(originalToken)}`;
    await db.collection('users').insertOne({_id: legacyId, created_at: new Date(), settings: {}});
    api = spawn(process.execPath, ['api/server.mjs'], {
        env: {
            ...process.env,
            MONGODB_URI: uri.toString(),
            PUBLIC_ORIGIN: origin,
            SESSION_COOKIE_PREFIX: 'sv_email_test',
            TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
            MAIMEMO_BASE_URL: `http://127.0.0.1:${upstream.address().port}`,
            AI_MODE: 'fixture'
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    api.stderr.on('data', chunk => apiLogs.push(String(chunk)));
    let ready = false;
    for (let i = 0; i < 80 && api.exitCode === null && !ready; i++) {
        ready = await fetch(`${origin}/api/health`, {signal: AbortSignal.timeout(1000)})
            .then(response => response.ok).catch(() => false);
        if (!ready) await delay(100);
    }
    assert.ok(ready && api.exitCode === null, `API did not start: ${apiLogs.join('')}`);

    const current = browser();
    const oldSession = browser();
    for (const client of [current, oldSession]) {
        await client.request('/auth/maimemo/token', {body: {token: originalToken}});
    }
    const story = await current.request('/stories/import', {status: 201, body: {
        title: 'Preserved story', en_paragraphs: ['Art helps me recall a quiet day.'],
        vocabulary: [{word: 'art'}, {word: 'recall'}]
    }});
    const practice = `/generations/${story.id}/practice`;
    const attempt = await current.request(practice, {body: {attempt_id: randomUUID(), answers: {1: 'Art', 2: 'recall'}}});
    assert.equal(attempt.correct_count, 2);
    assert.equal((await current.request('/study/sync', {body: {}})).items[0].spelling, 'original');

    const email = 'reader@example.test';
    await current.request('/auth/email/register', {status: 201, body: {email: email.toUpperCase(), password, keep_history: true}});
    const session = await current.request('/auth/session');
    assert.equal(session.email, email);
    assert.equal(session.mode, 'token');
    assert.equal((await db.collection('users').findOne({email}))._id, legacyId);
    await oldSession.request('/generations', {status: 401});
    await oldSession.request('/auth/maimemo/token', {status: 401, body: {token: originalToken}});

    const replace = '/account/maimemo/token';
    await current.request(replace, {status: 403, body: {token: 'invalid-test-token'}});
    assert.equal((await current.request('/study/sync', {body: {}})).items[0].spelling, 'original');
    await current.request(replace, {body: {token: replacementToken}});
    assert.equal((await current.request('/study/sync', {body: {}})).items[0].spelling, 'replacement');
    await oldSession.request('/auth/maimemo/token', {status: 401, body: {token: replacementToken}});
    await current.request('/auth/logout', {body: {}});
    await current.request('/generations', {status: 401});
    await current.request('/auth/email/login', {status: 401, body: {email, password: 'wrong-password'}});
    await current.request('/auth/email/login', {body: {email, password}});
    assert.equal((await current.request('/generations')).items[0].id, story.id);
    assert.equal((await current.request(practice)).items[0].attempt_id, attempt.attempt_id);
    assert.equal((await current.request('/study/today')).items[0].spelling, 'replacement');

    const other = browser();
    await other.request('/auth/email/register', {status: 409, body: {email, password}});
    await other.request('/auth/email/register', {status: 201, body: {email: 'other@example.test', password}});
    assert.equal((await other.request('/auth/session')).mode, 'guest');
    assert.deepEqual((await other.request('/generations')).items, []);
    await other.request(practice, {status: 404});

    const guest = browser();
    await guest.request('/auth/guest', {body: {}});
    const guestStory = await guest.request('/stories/import', {status: 201, body: {
        en_paragraphs: ['Art can recall a place.'], vocabulary: [{word: 'art'}, {word: 'recall'}]
    }});
    await guest.request('/auth/email/register', {status: 201, body: {
        email: 'previous-guest@example.test', password, keep_history: true
    }});
    assert.equal((await guest.request('/generations')).items[0].id, guestStory.id);
    await guest.request('/auth/logout', {body: {}});
    assert.equal((await guest.request('/auth/session')).can_resume_guest, false);
    await guest.request('/auth/guest', {body: {}});
    assert.deepEqual((await guest.request('/generations')).items, []);
});
