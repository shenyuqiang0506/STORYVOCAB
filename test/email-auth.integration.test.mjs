import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes, randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {MongoClient} from 'mongodb';
import {hash} from '../api/maimemo.mjs';
import {reserveDailyQuota} from '../api/quotas.mjs';

const mongoUri = process.env.TEST_MONGODB_URI;
const origin = 'http://127.0.0.1:3000';
const originalToken = 'test-momo-original';
const replacementToken = 'test-momo-replacement';
const password = 'integration-password';

function browser(initial = {}) {
    const cookies = new Map(Object.entries(initial).map(([name, value]) => [name, `${name}=${value}`]));
    return {
        async request(path, {body, status = 200, tag} = {}) {
            if (tag === undefined && path.startsWith('/account/')) {
                tag = (await this.request('/auth/session')).session_tag;
            }
            const response = await fetch(`${origin}/api${path}`, {
                method: body === undefined ? 'GET' : 'POST',
                headers: {'Content-Type': 'application/json', ...(tag ? {'X-StoryVocab-Session': tag} : {}),
                    Cookie: [...cookies.values()].join('; ')},
                body: body === undefined ? undefined : JSON.stringify(body),
                signal: AbortSignal.timeout(5000)
            });
            for (const header of response.headers.getSetCookie()) {
                const pair = header.split(';', 1)[0];
                cookies.set(pair.slice(0, pair.indexOf('=')), pair);
            }
            const result = await response.json();
            const expected = Array.isArray(status) ? status : [status];
            assert.ok(expected.includes(response.status), `${path}: ${response.status} ${result.code ?? ''}`);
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
    const encryptionKey = randomBytes(32).toString('hex');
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
        if (api?.exitCode === null && !api.signalCode) {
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
    const appEnv = {
            ...process.env,
            MONGODB_URI: uri.toString(),
            PUBLIC_ORIGIN: origin,
            SESSION_COOKIE_PREFIX: 'sv_email_test',
            MAIMEMO_OIDC_CLIENT_ID: '',
            TOKEN_ENCRYPTION_KEY: encryptionKey,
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
        title: 'Preserved story', en_paragraphs: ['Art recalls a quiet day.'],
        vocabulary: [{word: 'Art'}, {word: 'recall', forms: ['recalls']}]
    }});
    const practice = `/generations/${story.id}/practice`;
    const attempt = await current.request(practice, {body: {attempt_id: randomUUID(), answers: {1: 'Art', 2: 'recalls'}}});
    assert.equal(attempt.correct_count, 2);
    const synced = await current.request('/study/sync', {body: {}});
    assert.equal(synced.items[0].spelling, 'original');
    assert.deepEqual(synced.recent_words.sort(), ['art', 'recall']);
    await db.collection('generations').insertOne({user_id: legacyId, created_at: new Date(Date.now() - 8 * 86400000),
        input_words: ['expired'], story: {title: 'Old story'}});
    assert.deepEqual((await current.request('/study/today')).recent_words.sort(), ['art', 'recall']);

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
    const otherTag = (await other.request('/auth/session')).session_tag;
    assert.ok(otherTag);
    await t.test('study goals sync between devices, reject stale writes and remain account scoped', async () => {
        const secondDevice = browser();
        await secondDevice.request('/auth/email/login', {body: {email, password}});
        const path = '/account/study-goal';
        const goal = {exam: '英语四级', date: '2028-06-18', topics: ['教育', '自然']};
        const body = {goal, version: 0};
        await browser().request(path, {body, status: 401});
        await current.request(path, {body, tag: otherTag, status: 409});
        await current.request(path, {body: {...body, goal: {...goal, date: '2027-02-29'}}, status: 400});
        await current.request(path, {body: {...body, goal: {...goal, topics: ['invalid']}}, status: 400});
        assert.deepEqual(await current.request(path, {body}), {study_goal: goal, goal_version: 1});
        assert.deepEqual((await secondDevice.request('/auth/session')).study_goal, goal);
        assert.equal((await other.request('/auth/session')).study_goal, null);
        await secondDevice.request(path, {body, status: 409});
        await secondDevice.request(path, {body: {goal: null, version: 1}});
        const after = await current.request('/auth/session');
        assert.equal(after.study_goal, null);
        assert.equal(after.goal_version, 2);
        await secondDevice.request('/auth/logout', {body: {}});
    });
    for (const tag of [otherTag, null]) {
        const denied = await current.request('/account/history/clear', {body: {confirmed: true}, tag, status: 409});
        assert.equal(denied.code, 'session_changed');
    }
    assert.equal((await current.request('/generations')).items[0].id, story.id);
    assert.deepEqual((await other.request('/generations')).items, []);
    assert.deepEqual((await other.request('/study/today')).recent_words, []);
    await other.request(practice, {status: 404});

    const missed = {attempt_id: randomUUID(), answers: {1: 'Art', 2: 'miss'}};
    const mistakes = `${practice}/${missed.attempt_id}/mistakes`;
    await current.request(mistakes, {status: 404});
    for (let i = 0; i < 2; i++) {
        const result = await current.request(practice, {body: missed});
        assert.equal(result.correct_count, 1);
    }
    assert.equal((await current.request(practice)).items.length, 2);
    assert.deepEqual((await current.request(mistakes)).words, ['recall']);
    assert.deepEqual((await current.request(`${practice}/${attempt.attempt_id}/mistakes`)).words, []);
    await other.request(mistakes, {status: 404});

    await current.request('/account/disconnect', {body: {service: 'maimemo'}});
    assert.equal((await current.request('/auth/session')).email, email);
    assert.equal((await current.request('/auth/session')).mode, 'email');
    await current.request('/study/sync', {status: 401, body: {}});
    await current.request('/account/maimemo/token', {body: {token: replacementToken}});
    assert.equal((await current.request('/generations')).items[0].id, story.id);

    await current.request('/account/history/clear', {status: 400, body: {}});
    const dailyTime = new Date('2040-11-13T15:59:59.000Z');
    const reservations = await Promise.allSettled(Array.from({length: 25}, () =>
        reserveDailyQuota(db, legacyId, 'generation', dailyTime)));
    assert.equal(reservations.filter(item => item.status === 'fulfilled').length, 20);
    for (const item of reservations.filter(item => item.status === 'rejected')) assert.equal(item.reason.status, 429);
    // Translation uses its own daily quota bucket without consuming story generation quota.
    await reserveDailyQuota(db, legacyId, 'translation', dailyTime);
    await reserveDailyQuota(db, legacyId, 'generation', new Date('2040-11-13T16:00:00.000Z'));
    await reserveDailyQuota(db, 'other-user', 'generation', dailyTime);

    // Site registration policies (closed / invite) and global AI cap protection.
    await db.collection('site_settings').insertOne({_id: 'default', registration_mode: 'closed'});
    const blockedVisitor = browser();
    assert.equal((await blockedVisitor.request('/auth/session')).registration_mode, 'closed');
    await blockedVisitor.request('/auth/email/register', {status: 403, body: {email: 'blocked@example.test', password}});

    await db.collection('site_settings').updateOne({_id: 'default'}, {$set: {registration_mode: 'invite'}});
    await db.collection('invite_codes').insertOne({
        code_hash: hash('invite:TESTCODE2026'),
        max_uses: 1,
        used_count: 0,
        revoked_at: null,
        expires_at: null,
        created_at: new Date()
    });
    await blockedVisitor.request('/auth/email/register', {status: 400, body: {email: 'invited@example.test', password}});
    await blockedVisitor.request('/auth/email/register', {
        status: 403, body: {email: 'invited@example.test', password, invite_code: 'WRONGCODE'}
    });
    await blockedVisitor.request('/auth/email/register', {
        status: 201, body: {email: 'invited@example.test', password, invite_code: 'testcode2026'}
    });
    const secondVisitor = browser();
    await secondVisitor.request('/auth/email/register', {
        status: 403, body: {email: 'second@example.test', password, invite_code: 'TESTCODE2026'}
    });
    await db.collection('site_settings').deleteOne({_id: 'default'});

    for (let i = 0; i < 20; i++) {
        await current.request('/generate', {status: 201, body: {words: ['art', 'recall']}});
    }
    await current.request('/generate', {status: 429, body: {words: ['art', 'recall']}});
    await other.request('/generate', {status: 201, body: {words: ['art', 'recall']}});
    await current.request('/account/history/clear', {body: {confirmed: true}});
    await current.request('/account/history/clear', {body: {confirmed: true}});
    assert.deepEqual((await current.request('/generations')).items, []);
    assert.deepEqual((await current.request('/study/today')).recent_words, []);
    await current.request(mistakes, {status: 404});
    assert.equal((await current.request('/stats/forget')).sample_count, 0);
    assert.equal(await db.collection('practice_sessions').countDocuments({user_id: legacyId}), 0);
    assert.equal((await other.request('/generations')).items.length, 1);
    await current.request('/generate', {status: 429, body: {words: ['art', 'recall']}});
    assert.equal((await current.request('/study/sync', {body: {}})).items[0].spelling, 'replacement');

    await t.test('reading is authenticated, independent of AI quota and safe to open concurrently', async () => {
        await browser().request('/reading', {status: 401});
        await current.request('/reading/sources', {status: 404});
        const {items} = await current.request('/reading');
        assert.doesNotMatch(JSON.stringify(items), /https?:\/\//);
        const {id} = items.find(item => item.provider === 'owid');
        const favorite = '/reading/' + id + '/favorite';
        const itemFor = async client => (await client.request('/reading')).items.find(item => item.id === id);
        await browser().request(favorite, {body:{favorite:true}, status:401});
        await current.request(favorite, {body:{favorite:'false'}, status:400});
        await current.request('/reading/missing/favorite', {body:{favorite:true}, status:404});
        await current.request(favorite, {body:{favorite:true}});
        await current.request(favorite, {body:{favorite:true}});
        assert.equal((await itemFor(current)).favorite, true);
        assert.equal((await itemFor(current)).storyId, undefined);
        assert.equal((await itemFor(other)).favorite, false);
        await current.request(favorite, {body:{favorite:false}});
        assert.equal((await itemFor(current)).favorite, false);
        await current.request(favorite, {body:{favorite:true}});
        const url = '/reading/' + id + '/open';
        await browser().request(url, {body: {}, status: 401});
        await current.request('/reading/unknown/open', {body: {}, status: 404});
        const open = () => current.request(url, {body: {title: 'ignore this'}, status: [200, 201]});
        const [first, second] = await Promise.all([open(), open()]);
        assert.equal(first.id, second.id);
        assert.equal((await current.request('/generations')).items.length, 1);
        const {story} = await current.request('/generations/' + first.id);
        assert.notEqual(story.title, 'ignore this');
        assert.ok(story.attribution.authors.length);
        assert.equal(story.attribution.publication, 'Our World in Data');
        assert.ok(story.paragraphs.every(p => p.en.length > 0));
        const progress = '/generations/' + first.id + '/reading-progress';
        await other.request(progress, {body:{position:6000},status:404});
        await current.request(progress, {body:{position:10001},status:400});
        await current.request(progress, {body:{position:3456}});
        assert.equal((await itemFor(current)).progress, 3456);
        await current.request(progress, {body:{position:10000}});
        await current.request(progress, {body:{position:1100}});
        assert.equal((await current.request('/generations/' + first.id)).reading_position, 1100);
        assert.equal((await itemFor(current)).progress, 10000);
        assert.equal((await itemFor(other)).progress, 0);
        assert.equal((await other.request('/reading')).items.some(item => item.storyId), false);
        await other.request('/generations/' + first.id, {status: 404});
        await current.request('/account/history/clear', {body: {confirmed: true}});
        assert.equal((await current.request('/reading')).items.some(item => item.storyId), false);
        assert.equal((await itemFor(current)).favorite, false);
    });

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

    const secondDevice = browser();
    await secondDevice.request('/auth/email/login', {body: {email: 'previous-guest@example.test', password}});
    assert.equal((await secondDevice.request('/auth/session')).email, 'previous-guest@example.test');

    const updatedPassword = 'changed-password-67890';
    await returning.request('/account/password', {status: 401, body: {
        current_password: 'wrong-password-00000', new_password: updatedPassword
    }});
    await returning.request('/account/password', {status: 400, body: {
        current_password: password, new_password: 'short'
    }});
    await returning.request('/account/password', {status: 400, body: {
        current_password: password, new_password: password
    }});
    await returning.request('/account/password', {body: {
        current_password: password, new_password: updatedPassword
    }});

    assert.equal((await returning.request('/auth/session')).email, 'previous-guest@example.test');
    assert.equal((await secondDevice.request('/auth/session')).mode, null);
    await secondDevice.request('/auth/email/login', {status: 401, body: {
        email: 'previous-guest@example.test', password
    }});
    await secondDevice.request('/auth/email/login', {body: {
        email: 'previous-guest@example.test', password: updatedPassword
    }});
    assert.equal((await secondDevice.request('/generations')).items[0].title, 'Saved story');

    const devices = [returning, secondDevice];
    const tags = await Promise.all(devices.map(async device => (await device.request('/auth/session')).session_tag));
    const results = await Promise.all(devices.map((device, index) => device.request('/account/password', {
        tag: tags[index], status: [200, 401, 409],
        body: {current_password: updatedPassword, new_password: 'concurrent-change-' + index}
    })));
    assert.equal(results.filter(result => result.ok).length, 1);
    const winner = results.findIndex(result => result.ok);
    assert.equal((await devices[winner].request('/auth/session')).mode, 'email');
    assert.equal((await devices[1 - winner].request('/auth/session')).mode, null);
    const account = await db.collection('users').findOne({email: 'previous-guest@example.test'});
    assert.equal(account.credential_version, 2);
    // Simulate an old login finishing its session insert after the cleanup.
    const late = randomBytes(32).toString('base64url');
    await db.collection('sessions').insertOne({_id: hash(late), mode: 'email', user_id: account._id,
        credential_version: 1, expires_at: new Date(Date.now() + 60_000)});
    await browser({sv_email_test_session: late}).request('/generations', {status: 401});
    await browser().request('/auth/email/login', {body: {email: account.email, password: 'concurrent-change-' + winner}});

    const cliPassword = randomBytes(18).toString('hex');
    const cli = spawn(process.execPath, ['api/reset-user-password.mjs', account.email], {
        env: {...process.env, MONGODB_URI: uri.toString()}
    });
    let output = '';
    cli.stdout.on('data', chunk => { output += chunk; });
    cli.stderr.on('data', chunk => { output += chunk; });
    cli.stdin.end(cliPassword + '\n');
    assert.equal(await new Promise(resolve => cli.on('close', resolve)), 0);
    assert.ok(!output.includes(cliPassword));
    assert.equal((await devices[winner].request('/auth/session')).mode, null);
    await browser().request('/auth/email/login', {body: {email: account.email, password: cliPassword}});

});
