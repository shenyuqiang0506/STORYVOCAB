import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes, randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {MongoClient} from 'mongodb';
import {configureMaimemo, hash} from '../api/maimemo.mjs';
import {processCardJob} from '../api/cards.mjs';
import {reserveDailyQuota} from '../api/quotas.mjs';

const mongoUri = process.env.TEST_MONGODB_URI;
const origin = 'http://127.0.0.1:3000';
const originalToken = 'test-momo-original';
const replacementToken = 'test-momo-replacement';
const password = 'integration-password';

function browser(initial = {}) {
    const cookies = new Map(Object.entries(initial).map(([name, value]) => [name, `${name}=${value}`]));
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
    let worker;
    let cardWrites = 0;
    const createdCards = new Map();
    const encryptionKey = randomBytes(32).toString('hex');
    const upstream = createServer((req, res) => {
        if (req.url.startsWith('/api/v1/markji/decks') && req.headers.authorization === 'Bearer integration-markji-token') {
            const {pathname} = new URL(req.url, 'http://localhost');
            const [, chapter] = pathname.match(/\/chapters\/([^/]+)/) ?? [];
            const cards = createdCards.get(chapter) ?? [];
            if (req.method === 'POST') {
                let body = '';
                req.on('data', chunk => { body += chunk; });
                req.on('end', () => {
                    const payload = JSON.parse(body);
                    if ('deck' in payload || 'chapter' in payload) {
                        res.writeHead(400, {'Content-Type': 'application/json'}).end(JSON.stringify({
                            success: false, errors: [{code: 'common_invalid_param'}]
                        }));
                        return;
                    }
                    if (pathname !== `/api/v1/markji/decks/mkjd_.test/chapters/${chapter}/cards` ||
                        payload.card?.grammar_version !== 3 || Buffer.byteLength(payload.card.content) > 2000 ||
                        !payload.card.content.includes('[F#1#Art]')) {
                        res.writeHead(400).end();
                        return;
                    }
                    const card = {...payload.card, id: `card-${++cardWrites}`};
                    createdCards.set(chapter, [...cards, card]);
                    if (chapter === 'mkjh_.response-lost') res.destroy();
                    else res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify({data: {card}}));
                });
                return;
            }
            const data = chapter ? {chapter: {id: chapter, card_ids: cards.map(card => card.id)}, cards} :
                pathname.endsWith('/chapters') ? {chapters: [{id: 'mkjh_.chapter', name: 'Test chapter'}]} :
                    {decks: [{id: 'mkjd_.test', name: 'Test deck'}]};
            res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify({data}));
            return;
        }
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
        for (const process of [worker, api]) {
            if (process?.exitCode === null && !process.signalCode) {
                const closed = new Promise(resolve => process.once('exit', resolve));
                process.kill();
                await closed;
            }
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
    const appEnv = {
            ...process.env,
            MONGODB_URI: uri.toString(),
            PUBLIC_ORIGIN: origin,
            SESSION_COOKIE_PREFIX: 'sv_email_test',
            MAIMEMO_OIDC_CLIENT_ID: '',
            TOKEN_ENCRYPTION_KEY: encryptionKey,
            MARKJI_WRITE_ENABLED: 'true',
            MARKJI_GRAMMAR_VERSION: '3',
            MAIMEMO_BASE_URL: `http://127.0.0.1:${upstream.address().port}`,
            AI_MODE: 'fixture'
    };
    api = spawn(process.execPath, ['api/server.mjs'], {
        env: appEnv,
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
    assert.equal((await other.request('/auth/session')).mode, 'email');
    assert.deepEqual((await other.request('/generations')).items, []);
    await other.request(practice, {status: 404});

    await current.request('/cards/connect', {body: {token: 'integration-markji-token'}});
    await current.request('/account/disconnect', {body: {service: 'maimemo'}});
    assert.equal((await current.request('/auth/session')).email, email);
    assert.equal((await current.request('/auth/session')).mode, 'email');
    assert.equal((await current.request('/cards/targets')).items[0].id, 'mkjd_.test');
    assert.equal((await current.request('/cards/targets?deck=mkjd_.test')).items[0].id, 'mkjh_.chapter');
    await current.request('/study/sync', {status: 401, body: {}});
    const card = {generation_id: story.id, deck_id: 'mkjd_.test', chapter_id: 'mkjh_.chapter'};
    const job = await current.request('/cards/create', {status: 202, body: card});
    assert.equal((await current.request('/cards/create', {status: 202, body: card})).id, job.id);
    const lost = await current.request('/cards/create', {status: 202, body: {...card, chapter_id: 'mkjh_.response-lost'}});
    worker = spawn(process.execPath, ['api/worker.mjs'], {env: appEnv, stdio: 'ignore'});
    async function waitForCard(id) {
        for (let i = 0; i < 60; i++) {
            const state = await current.request(`/jobs/${id}`);
            if (state.status === 'succeeded') return state;
            assert.notEqual(state.status, 'failed', state.error);
            await delay(200);
        }
        assert.fail('Worker did not complete the card job');
    }
    assert.equal((await waitForCard(job.id)).remote_card_id, 'card-1');
    assert.equal((await waitForCard(lost.id)).remote_card_id, 'card-2');
    assert.equal(cardWrites, 2);
    await other.request(`/jobs/${job.id}`, {status: 404});
    const stopped = new Promise(resolve => worker.once('exit', resolve));
    worker.kill();
    await stopped;
    const workerEnv = {
        TOKEN_ENCRYPTION_KEY: encryptionKey,
        MARKJI_WRITE_ENABLED: 'true',
        MARKJI_GRAMMAR_VERSION: '3',
        MAIMEMO_BASE_URL: `http://127.0.0.1:${upstream.address().port}`
    };
    for (const [key, value] of Object.entries(workerEnv)) {
        const previous = process.env[key];
        process.env[key] = value;
        t.after(() => {
            if (previous === undefined) delete process.env[key];
            else process.env[key] = previous;
        });
    }
    configureMaimemo(db);
    const longContent = 'An [F#1#Art] passage helps you [F#2#recall] the scene. '.repeat(55).trim();
    const oldId = 'legacy-long-card';
    await db.collection('jobs').insertOne({
        _id: oldId, user_id: legacyId, generation_id: (await db.collection('generations').findOne({user_id: legacyId}))._id,
        type: 'markji_create', status: 'failed', attempts: 3, next_retry_at: null,
        baseline_ids: [], error: '墨墨暂未完成请求。请确认 App 已开启自动同步并在今天打开过。',
        payload: {deck: card.deck_id, chapter: 'split-chapter', grammar_version: 3, content: longContent}
    });
    assert.match((await current.request(`/jobs/${oldId}`)).error, /拆成多张/);
    const split = await current.request(`/jobs/${oldId}/retry`, {status: 202, body: {confirmed: true}});
    assert.equal(split.id, oldId);
    assert.deepEqual(split.items.map(item => item.part), [1, 2]);
    await processCardJob(db);
    await processCardJob(db);
    for (const item of split.items) assert.equal((await current.request(`/jobs/${item.id}`)).status, 'succeeded');
    assert.equal(createdCards.get('split-chapter').length, 2);
    assert.equal(createdCards.get('split-chapter').map(card => card.content).join(' '), longContent);
    for (let i = 0; i < 6; i++) await reserveDailyQuota(db, legacyId, 'markji');
    const quota = await current.request('/cards/create', {status: 202, body: {...card, chapter_id: 'quota-chapter'}});
    await processCardJob(db);
    const quotaJob = await current.request(`/jobs/${quota.id}`);
    assert.equal(quotaJob.status, 'failed');
    assert.match(quotaJob.error, /已达 10 次/);
    assert.equal(cardWrites, 4);
    const pending = await current.request('/cards/create', {status: 202, body: {...card, chapter_id: 'pending-chapter'}});
    await current.request('/account/maimemo/token', {body: {token: replacementToken}});
    await current.request('/account/disconnect', {body: {service: 'markji'}});
    const stored = await db.collection('users').findOne({_id: legacyId});
    assert.equal(stored.markji_token_cipher, undefined);
    assert.ok(stored.token_cipher);
    const disconnected = await current.request('/cards/targets', {status: 401});
    assert.equal(disconnected.code, 'markji_required');
    assert.equal((await current.request(`/jobs/${pending.id}`)).status, 'failed');
    assert.equal((await current.request('/generations')).items[0].id, story.id);

    await current.request('/account/history/clear', {status: 400, body: {}});
    const dailyTime = new Date('2040-11-13T15:59:59.000Z');
    const reservations = await Promise.allSettled(Array.from({length: 12}, () =>
        reserveDailyQuota(db, legacyId, 'markji', dailyTime)));
    assert.equal(reservations.filter(item => item.status === 'fulfilled').length, 10);
    for (const item of reservations.filter(item => item.status === 'rejected')) assert.equal(item.reason.status, 429);
    await reserveDailyQuota(db, legacyId, 'markji', new Date('2040-11-13T16:00:00.000Z'));
    await reserveDailyQuota(db, 'other-user', 'markji', dailyTime);

    for (let i = 0; i < 20; i++) {
        await current.request('/generate', {status: 201, body: {words: ['art', 'recall']}});
    }
    await current.request('/generate', {status: 429, body: {words: ['art', 'recall']}});
    await other.request('/generate', {status: 201, body: {words: ['art', 'recall']}});
    await current.request('/account/history/clear', {body: {confirmed: true}});
    await current.request('/account/history/clear', {body: {confirmed: true}});
    assert.deepEqual((await current.request('/generations')).items, []);
    assert.equal((await current.request('/stats/forget')).sample_count, 0);
    assert.equal(await db.collection('practice_sessions').countDocuments({user_id: legacyId}), 0);
    assert.equal((await other.request('/generations')).items.length, 1);
    await current.request('/generate', {status: 429, body: {words: ['art', 'recall']}});
    assert.equal((await current.request('/study/sync', {body: {}})).items[0].spelling, 'replacement');

    const anonymous = browser();
    await anonymous.request('/auth/guest', {status: 404, body: {}});
    const loggedOut = await anonymous.request('/auth/session');
    assert.equal(loggedOut.mode, null);
    assert.equal(loggedOut.can_keep_history, false);
    assert.equal('can_resume_guest' in loggedOut, false);
    await anonymous.request('/generations', {status: 401});
    await anonymous.request('/stories/import', {status: 401, body: {}});
    await anonymous.request('/auth/email/register', {status: 401, body: {
        email: 'no-history@example.test', password, keep_history: true
    }});
    const mock = await fetch(origin + '/api/auth/maimemo/start', {redirect: 'manual'});
    assert.equal(mock.headers.get('location'), '/login?auth=email_required');

    const guestId = 'guest:' + randomUUID();
    const oldCookie = randomBytes(32).toString('base64url');
    const remembered = randomBytes(32).toString('base64url');
    const expires_at = new Date(Date.now() + 60_000);
    await db.collection('users').insertOne({_id: guestId, created_at: new Date()});
    await db.collection('sessions').insertOne({_id: hash(oldCookie), user_id: guestId, mode: 'guest', expires_at});
    await db.collection('guest_browsers').insertOne({_id: hash(remembered), user_id: guestId, expires_at});
    await db.collection('generations').insertOne({user_id: guestId, story: {title: 'Saved story'}, created_at: new Date()});
    const previous = browser({sv_email_test_session: oldCookie});
    const returning = browser({sv_email_test_guest: remembered});
    for (const visitor of [previous, returning]) {
        const state = await visitor.request('/auth/session');
        assert.equal(state.mode, null);
        assert.equal(state.can_keep_history, true);
        await visitor.request('/generations', {status: 401});
        await visitor.request('/auth/guest', {status: 404, body: {}});
    }
    await returning.request('/auth/email/register', {status: 201, body: {
        email: 'previous-guest@example.test', password, keep_history: true
    }});
    assert.equal((await returning.request('/auth/session')).mode, 'email');
    assert.equal((await returning.request('/generations')).items[0].title, 'Saved story');
    assert.equal((await returning.request('/study/today')).status, 'disconnected');
    await previous.request('/generations', {status: 401});
    await returning.request('/auth/logout', {body: {}});
    assert.equal((await returning.request('/auth/session')).can_keep_history, false);
    assert.equal((await previous.request('/auth/session')).can_keep_history, false);
    await returning.request('/auth/email/login', {body: {email: 'previous-guest@example.test', password}});
    assert.equal((await returning.request('/generations')).items[0].title, 'Saved story');
});
