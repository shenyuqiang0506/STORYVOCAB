import {wholePaper} from './fixtures/whole-paper.mjs';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHmac, randomBytes} from 'node:crypto';
import {once} from 'node:events';
import test from 'node:test';
import {promisify} from 'node:util';
import express from 'express';
import {MongoClient, ObjectId} from 'mongodb';
import {Secret} from 'otpauth';
import {registerAdmin} from '../api/admin.mjs';
import {registerAccountData} from '../api/account-data.mjs';
import {registerStudentPapers} from '../api/admin-papers.mjs';
import {registerAuth} from '../api/auth.mjs';
import {createIndexes} from '../api/database.mjs';
import {HttpError} from '../api/errors.mjs';
import {hash} from '../api/maimemo.mjs';
import {registerStories} from '../api/stories.mjs';
import {reserveModelTokens} from '../api/quotas.mjs';

const mongoUri = process.env.TEST_MONGODB_URI;
const step = 30_000;

// Generate codes independently of the verifier, including leading zeroes.
function codeFor(secret, now = Date.now()) {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(now / step)));
    const digest = createHmac('sha1', Secret.fromBase32(secret).bytes).update(counter).digest();
    return String((digest.readUInt32BE(digest[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

test('admin key is only for enrollment, later logins require a fresh Google Authenticator code', {
    skip: !mongoUri, timeout: 20_000
}, async t => {
    const uri = new URL(mongoUri);
    uri.pathname = '/storyvocab_admin_test_' + randomBytes(8).toString('hex');
    const client = new MongoClient(uri.toString());
    const db = client.db();
    const access_key = randomBytes(32).toString('hex');
    const env = {
        TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('hex'), ADMIN_ACCESS_KEY: access_key,
        SESSION_COOKIE_PREFIX: 'test'
    };
    for (const [key, value] of Object.entries(env)) {
        const old = process.env[key];
        process.env[key] = value;
        t.after(() => {
            if (old === undefined) delete process.env[key];
            else process.env[key] = old;
        });
    }

    const app = express();
    app.use(express.json());
    registerAdmin(app, db, new URL('https://study.example.test'));
    app.use((error, _req, res, _next) => res.status(error.status ?? 500).json({code: error.code}));
    const server = app.listen(0, '127.0.0.1');
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        try {
            await db.dropDatabase();
        } finally {
            await client.close();
        }
    });
    await once(server, 'listening');
    await createIndexes(db);
    const origin = 'http://127.0.0.1:' + server.address().port;

    async function request(path, body, cookie = '', source = '192.0.2.1') {
        const response = await fetch(origin + '/api/admin/' + path, {
            headers: {'Content-Type': 'application/json', 'X-Real-IP': source, cookie}, method: body ? 'POST' : 'GET',
            body: JSON.stringify(body),
        });
        const result = await response.json();
        const header = response.headers.get('set-cookie');
        if (path === 'challenge' || response.status !== 200) assert.equal(header, null);
        return {status: response.status, result, header, cookie: header?.split(';')[0]};
    }

    async function begin() {
        const {status, result} = await request('challenge', {access_key});
        assert.equal(status, 200);
        return result;
    }

    const enroll = (proof, code) => request('login', {challenge: proof.challenge, code});
    const login = (code, source) => request('login', {code}, '', source);
    const session = async cookie => (await request('session', undefined, cookie)).result;
    const access = async cookie => (await request('overview', undefined, cookie)).status;
    const legacy = randomBytes(32).toString('base64url');
    await db.collection('admin_sessions').insertOne({
        _id: hash(access_key + ':' + legacy),
        expires_at: new Date(Date.now() + 3600000)
    });
    assert.equal(await access('test_admin=' + legacy), 401);
    assert.equal((await request('login', {access_key})).status, 401);
    assert.equal((await request('challenge', {access_key: 'incorrect'})).status, 401);

    t.mock.timers.enable({apis: ['Date'], now: Date.now() + 60_000});
    assert.deepEqual(await session(), {enabled: true, enrolled: false, authenticated: false});
    const expired = await begin();
    t.mock.timers.tick(301_000);
    assert.equal((await enroll(expired, codeFor(expired.setup.secret))).result.code, 'admin_challenge_expired');
    const limited = await begin();
    for (let i = 0; i < 5; i++) assert.equal((await enroll(limited, 'bad')).status, 401);
    assert.equal((await enroll(limited, codeFor(limited.setup.secret))).result.code, 'admin_challenge_expired');

    const enrollment = await begin();
    const competing = await begin();
    const {secret, qr} = enrollment.setup;
    assert.match(secret, /^[A-Z2-7]{32}$/);
    assert.ok(qr.startsWith('data:image/png;base64,'));
    assert.equal(await access(), 401);
    const records = await db.collection('admin_challenges').find().toArray();
    assert.equal(JSON.stringify(records).includes(secret), false);
    assert.equal(JSON.stringify(records).includes(enrollment.challenge), false);
    const code = codeFor(secret);
    assert.equal((await enroll(enrollment, Number(code))).status, 401);
    assert.equal((await db.collection('admin_totp').findOne({_id: 'admin'})).cipher, undefined);

    assert.equal((await login(code)).result.code, 'admin_enrollment_required');
    const signedIn = await enroll(enrollment, code);
    assert.equal(signedIn.status, 200);
    assert.match(signedIn.header, /HttpOnly/);
    assert.match(signedIn.header, /Secure/);
    assert.match(signedIn.header, /SameSite=Strict/);
    assert.equal(await access(signedIn.cookie), 200);
    assert.equal(JSON.stringify(await db.collection('admin_totp').findOne({})).includes(secret), false);
    assert.deepEqual(await session(signedIn.cookie), {enabled: true, enrolled: true, authenticated: true});
    assert.equal((await enroll(competing, codeFor(competing.setup.secret))).status, 409);
    assert.equal((await enroll(enrollment, code)).status, 409);
    assert.equal((await request('challenge', {access_key})).status, 409);
    assert.equal((await request('challenge', {access_key: 'incorrect'})).status, 409);
    assert.equal((await request('login', {access_key})).status, 401);
    await request('logout', {}, signedIn.cookie);
    assert.equal(await access(signedIn.cookie), 401);
    assert.deepEqual(await session(), {enabled: true, enrolled: true, authenticated: false});
    assert.equal((await login(code)).status, 401);
    assert.equal((await login(codeFor(secret, Date.now() - 3 * step))).status, 401);

    t.mock.timers.tick(step);
    const next = codeFor(secret);
    const results = await Promise.all([login(next), login(next)]);
    assert.deepEqual(results.map(item => item.status).sort(), [200, 401]);
    const cookie = results.find(r => r.status === 200).cookie;
    assert.equal(await access(cookie), 200);

    await promisify(execFile)(process.execPath, ['api/reset-admin-totp.mjs', '--confirm'],
        {env: {...process.env, MONGODB_URI: uri.toString()}});
    assert.equal(await access(cookie), 401);
    assert.equal((await session()).enrolled, false);
    assert.equal((await enroll(competing, codeFor(competing.setup.secret))).status, 401);
    assert.equal((await login(codeFor(secret))).result.code, 'admin_enrollment_required');
    const fresh = await begin();
    assert.ok(fresh.setup.secret !== secret);
    const recovered = await enroll(fresh, codeFor(fresh.setup.secret));
    assert.equal(recovered.status, 200);
    assert.equal(await access(recovered.cookie), 200);
    t.mock.timers.tick(8 * 60 * 60 * 1000 + 1000);
    assert.equal(await access(recovered.cookie), 401);

    // Even with multiple source addresses, the shared login budget remains in force.
    const valid = [-1, 0, 1].map(offset => codeFor(fresh.setup.secret, Date.now() + offset * step));
    const wrong = ['000000', '111111', '222222', '333333'].find(value => !valid.includes(value));
    for (let i = 0; i < 6; i++) assert.equal((await login(wrong)).status, 401);
    assert.equal((await login(valid[1])).status, 429);
    for (let i = 0; i < 4; i++) assert.equal((await login(wrong, '192.0.2.2')).status, 401);
    assert.equal((await login(valid[1], '192.0.2.3')).status, 429);
    t.mock.timers.tick(301_000);
    const previousStep = codeFor(fresh.setup.secret, Date.now() - step);
    assert.equal((await login(previousStep)).status, 200);
    assert.equal((await login(previousStep)).status, 401);
});

test('admin APIs cover analytics, papers, users, site settings, invite codes, password reset and audit logs', {
    skip: !mongoUri, timeout: 25_000
}, async t => {
    const uri = new URL(mongoUri);
    uri.pathname = '/storyvocab_admin_full_' + randomBytes(8).toString('hex');
    const client = new MongoClient(uri.toString());
    const db = client.db();
    const access_key = randomBytes(32).toString('hex');
    const env = {
        TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
        ADMIN_ACCESS_KEY: access_key,
        SESSION_COOKIE_PREFIX: 'admfull',
        AI_BASE_URL: 'https://provider.example.test/v1',
        AI_API_KEY: 'mock-private-value',
        AI_MODEL: 'normal',
        AI_ALLOWED_MODELS: 'normal,think,second',
        AI_MODE: 'fixture',
    };
    for (const [key, value] of Object.entries(env)) {
        const old = process.env[key];
        process.env[key] = value;
        t.after(() => {
            if (old === undefined) delete process.env[key];
            else process.env[key] = old;
        });
    }

    await createIndexes(db);
    const app = express();
    app.use(express.json());
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const originUrl = new URL(`http://127.0.0.1:${server.address().port}`);
    const publicOrigin = new URL('https://study.example.test');
    const authorize = registerAuth(app, db, publicOrigin);
    registerStories(app, db, authorize);
    registerStudentPapers(app, db, authorize);
    registerAccountData(app, db, authorize);
    registerAdmin(app, db, publicOrigin);
    app.use((error, _req, res, _next) => {
        if (error instanceof HttpError) return res.status(error.status).json({code: error.code, message: error.message});
        res.status(500).json({code: 'internal', message: error.message});
    });

    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        try {
            await db.dropDatabase();
        } finally {
            await client.close();
        }
    });

    function clientAgent(source = '192.0.2.15') {
        const jar = new Map();
        return {
            async call(path, {body, status = 200, ip = source, tag} = {}) {
                const response = await fetch(`${originUrl.origin}/api${path}`, {
                    method: body === undefined ? 'GET' : 'POST',
                    headers: {'Content-Type': 'application/json', Cookie: [...jar.values()].join('; '), 'X-Real-IP': ip,
                        ...(tag && {'X-StoryVocab-Session':tag})},
                    body: body === undefined ? undefined : JSON.stringify(body),
                });
                for (const header of response.headers.getSetCookie()) {
                    const pair = header.split(';', 1)[0];
                    jar.set(pair.slice(0, pair.indexOf('=')), pair);
                }
                const payload = await response.json();
                assert.equal(response.status, status, `${path}: expected ${status}, got ${response.status} (${payload.code})`);
                return payload;
            }
        };
    }

    const alice = clientAgent();
    const bob = clientAgent('192.0.2.150');
    const password = 'test-password-1234';
    await alice.call('/auth/email/register', {status: 201, body: {email: 'alice@example.test', password}});
    await bob.call('/auth/email/register', {status: 201, body: {email: 'bob@example.test', password}});

    // Seed AI generation with usage + manual import + practice session.
    const aliceDoc = await db.collection('users').findOne({email: 'alice@example.test'});
    await db.collection('generations').insertOne({
        user_id: aliceDoc._id,
        source: 'ai',
        model: 'deepseek-v3',
        style: '考研英语阅读',
        level: '高级',
        deep_thinking: true,
        input_words: ['art', 'recall', 'scene'],
        story: {title: 'Seeded AI Story', paragraphs: [{en: 'Art recall scene.'}], vocabulary: [{word: 'art'}, {word: 'recall'}, {word: 'scene'}]},
        usage: {prompt_tokens: 150, completion_tokens: 250, total_tokens: 400},
        created_at: new Date(),
    });
    const imported = await alice.call('/stories/import', {
        status: 201,
        body: {title: 'Alice Import', en_paragraphs: ['Art helps recall.'], vocabulary: [{word: 'art'}, {word: 'recall'}]}
    });
    await alice.call(`/generations/${imported.id}/practice`, {
        body: {attempt_id: 'attempt-alice-001', answers: {1: 'art', 2: 'wrong'}}
    });

    // Enroll admin and sign in on two admin browsers to test revoking other sessions.
    const admin1 = clientAgent();
    const admin2 = clientAgent();
    const challenge = await admin1.call('/admin/challenge', {body: {access_key}});
    await admin1.call('/admin/login', {body: {challenge: challenge.challenge, code: codeFor(challenge.setup.secret)}});
    t.mock.timers.enable({apis: ['Date'], now: Date.now() + step});
    await admin2.call('/admin/login', {body: {code: codeFor(challenge.setup.secret)}});

    await t.test('private library, reading marks and word bookmarks belong to the reader', async () => {
        const path = '/generations/' + imported.id;
        const mine = (await alice.call('/reading?private=1')).items.find(i=>i.provider==='private');
        assert.equal(mine.storyId,imported.id);
        assert.ok(!(await bob.call('/reading?private=1')).items.some(i=>i.id===mine.id));
        await bob.call('/reading/'+mine.id+'/favorite',{body:{favorite:true},status:404});
        await alice.call('/reading/'+mine.id+'/favorite',{body:{favorite:true}});
        await alice.call(path+'/reading-progress',{body:{position:2500}});
        const updated = (await alice.call('/reading?private=1')).items.find(i=>i.id===mine.id);
        assert.ok(updated.favorite && updated.progress===2500);
        const save = {word:'Art',favorite:true};
        await bob.call(path+'/word',{body:save,status:404});
        await alice.call(path+'/word',{body:{...save,word:'unknown'},status:400});
        await alice.call(path+'/word',{body:save});
        const marks = (await alice.call(path)).reading_marks;
        assert.ok(marks.art.includes('saved') && marks.art.includes('exam'));
        await alice.call(path+'/word',{body:{...save,favorite:false}});
        assert.ok(!(await alice.call(path)).reading_marks.art.includes('saved'));
    });

    await t.test('only approved in-site readings go live at the scheduled China time, and withdrawal blocks direct opens', async () => {
        const path = '/admin/readings';
        const draft = {action: 'create', title: '绿色城市', topic: '自然', focus: '理解细节', guide: '作者如何解决问题？',
            level: '四级', en_paragraphs: ['City gardens provide shade and shelter for families.'],
            vocabulary: [{word: 'shade', meaning: '阴凉处'}, {word: 'shelter', meaning: '庇护'}],
            source: {publication: '词境', authors: ['Test'], original_title: 'Green Cities', date: '2026-01-01',
                license: '原创', copyright: 'Test'}, state: 'published'};
        await alice.call(path, {status: 401});
        await alice.call(path, {body: draft, status: 401});
        const {id, revision} = await admin1.call(path, {body: draft});
        const visible = async () => (await alice.call('/reading')).items.find(x => x.id === id);
        assert.equal(await visible(), undefined);
        const url = '/reading/' + id + '/open';
        await alice.call(url, {body: {}, status: 404});
        await admin1.call(path, {body: {...draft, title: 'Copy'}, status: 409});
        const publish = {action: 'publish', id, revision};
        await admin1.call(path, {body: publish, status: 400});
        const date = new Date(Date.now() + 8 * 3600000 + 120000).toISOString().slice(0, 16);
        const scheduled = await admin1.call(path, {body: {...publish, confirmed: true, schedule: date}});
        assert.equal((await admin1.call(path + '/' + id)).state, 'scheduled');
        assert.equal(await visible(), undefined);
        await admin2.call(path, {body: {...draft, action: 'save', id, revision}, status: 409});
        const now = Date.now();
        t.mock.timers.setTime(now + 121000);
        assert.equal((await visible()).title, '绿色城市');
        assert.equal((await admin1.call(path + '/' + id)).state, 'published');
        await admin1.call(path, {body: {action: 'archive', id, revision: scheduled.revision}});
        assert.equal(await visible(), undefined);
        await alice.call(url, {body: {}, status: 404});
        t.mock.timers.setTime(now);
    });

    await t.test('the Beijing reading plan covers 14 future issues per level without publishing its suggestions', async () => {
        const path = '/admin/readings';
        await alice.call(path + '/plan', {status:401});
        const draft = {action:'create', title:'City trees', topic:'自然', focus:'细节', guide:'注意因果关系。',
            level:'四级', en_paragraphs:['Trees give shade to the people in the park.'],
            vocabulary:[{word:'shade',meaning:'树荫'},{word:'park',meaning:'公园'}],
            source:{publication:'词境', authors:['Test'], original_title:'Trees', date:'2026-01-01', license:'原创', copyright:'Test'}};
        const a = await admin1.call(path, {body:draft});
        const plan = await admin1.call(path + '/plan');
        assert.equal(plan.slots.length,42);
        assert.equal(plan.slots.filter(s => s.candidate).length,1);
        assert.equal(plan.slots.filter(s => s.article).length,0);
        for (const hour of ['06','12','18']) {
            const times = plan.slots.filter(s => s.time.endsWith('T' + hour + ':00'));
            assert.equal(times.length,14);
            const first = Date.parse(times[0].time + ':00+08:00');
            assert.ok(first > Date.now() && first <= Date.now() + 86400000);
            assert.equal(Date.parse(times.at(-1).time + ':00+08:00') - first, 13 * 86400000);
        }
        const morning = plan.slots.find(s => s.time.endsWith('T06:00'));
        assert.equal(morning.candidate.id,a.id);
        assert.equal((await alice.call('/reading')).items.some(i => i.id === a.id),false);
        const book = {action:'schedule',id:a.id,revision:a.revision,schedule:morning.time};
        await admin1.call(path,{body:book,status:400});
        await admin1.call(path,{body:{...book,confirmed:true,schedule:plan.slots.find(s => s.time.endsWith('T12:00')).time},status:409});
        const reserved = await admin1.call(path,{body:{...book,confirmed:true}});
        assert.equal(reserved.state,'scheduled');
        assert.equal(reserved.publish_at,new Date(morning.time + ':00+08:00').toISOString());
        const b = await admin1.call(path,{body:{...draft,title:'More trees',en_paragraphs:['Trees give shade to people in a city park.']}});
        const manual = {action:'publish',confirmed:true,id:b.id,revision:b.revision,schedule:morning.time};
        await admin2.call(path,{body:manual,status:409});
        const next = (await admin1.call(path + '/plan')).slots.filter(s => s.levels.includes('四级'));
        assert.equal(next[0].article.id,a.id);
        assert.equal(next[1].candidate.id,b.id);
        await alice.call('/reading/' + a.id + '/open',{body:{},status:404});
        await admin1.call(path,{body:{action:'archive',id:a.id,revision:reserved.revision}});
        await admin1.call(path,{body:{...manual,action:'schedule',schedule:next[1].time},status:409});
        const replacement = await admin1.call(path,{body:manual});
        const now = Date.now();
        try {
            t.mock.timers.setTime(Date.parse(replacement.publish_at) - 1);
            const before = (await alice.call('/reading')).items;
            assert.ok(!before.some(i => i.id === b.id));
            assert.equal(before.filter(i => i.issue?.repeat).length,1);
            t.mock.timers.tick(1);
            const due = (await alice.call('/reading')).items.filter(i => i.issue);
            assert.equal(due.length,1);
            assert.equal(due[0].id,b.id);
            assert.deepEqual(due[0].issue,{hour:'06',repeat:false});
        } finally { t.mock.timers.setTime(now); }
        await admin1.call(path,{body:{action:'archive',id:b.id,revision:replacement.revision}});
        const later = (await alice.call('/reading')).items.find(i => i.issue);
        assert.ok(later.issue.repeat && later.id !== b.id);
    });

    await t.test('batch review is private, reports invalid drafts and requires fresh approval for either publication mode', async () => {
        const path = '/admin/readings';
        const draft = {action:'create',title:'Stories',topic:'自然',focus:'细节',guide:'留意原因。',level:'六级',
            vocabulary:[{word:'stories',meaning:'故事'},{word:'books',meaning:'书'}],
            source:{publication:'词境',authors:['Test'],original_title:'Stories',date:'2026-01-01',license:'原创',copyright:'Test'}};
        const create = async (name, guide=draft.guide) => {
            const {id,revision} = await admin1.call(path,{body:{...draft,guide,en_paragraphs:[name+' reads stories from books.']}});
            return {id,revision};
        };
        const [a,b,c] = await Promise.all([create('May'),create('Sam'),create('Lee','')]);
        const batch = path + '/batch';
        const review = {action:'review',confirmed:true,items:[a,b,c]};
        await alice.call(batch,{body:review,status:401});
        await admin1.call(batch,{body:{...review,confirmed:false},status:400});
        const blocked = await admin1.call(batch,{body:{...review,action:'publish'}});
        assert.equal(blocked.done.length,0);
        const {done,failed} = await admin1.call(batch,{body:review});
        assert.deepEqual(done.map(x=>x.state),['reviewed','reviewed']);
        assert.equal(failed[0].id,c.id);
        assert.equal((await admin1.call(path+'?state=reviewed')).items.length,2);
        assert.ok(!(await alice.call('/reading')).items.some(x=>x.id===a.id));
        const stale = await admin1.call(batch,{body:review});
        assert.equal(stale.done.length,0);
        const [first,second] = done;
        const now = await admin1.call(batch,{body:{action:'publish',confirmed:true,items:[first]}});
        assert.equal(now.done[0].state,'published');
        const time = (await admin1.call(path+'/plan')).slots.find(s=>s.candidate?.id===b.id).time;
        const later = await admin1.call(batch,{body:{action:'schedule',confirmed:true,items:[{...second,schedule:time}]}});
        assert.equal(later.done[0].state,'scheduled');
        const visible = (await alice.call('/reading')).items;
        assert.ok(visible.some(x=>x.id===a.id) && !visible.some(x=>x.id===b.id));
        for (const row of [now.done[0],later.done[0],c]) {
            await admin1.call(path,{body:{action:'archive',id:row.id,revision:row.revision}});
        }
    });

    await t.test('automatic collection inserts one private draft per source and preserves editorial changes', async () => {
        const {collectBatch} = await import('../api/reading/pipeline.mjs');
        const item = {title: 'Plants', by: 'A Bell', date: '2026-03-12', url: 'https://ourworldindata.org/plants'};
        const page = `<link rel="canonical" href="${item.url}"><article>
            <p class="article-block__text">${'The new garden creates green space for local families. '.repeat(16)}</p>
            <code class="wp-code-snippet__code">A Bell (2026) - “Plants”</code>
            <p>Articles produced by Our World in Data are completely open access under the
            <a href="https://creativecommons.org/licenses/by/4.0/">licence</a></p></article>`;
        const run = () => collectBatch(db, 'owid', [item], async () => new Response(page));
        await Promise.all([run(), run()]);
        const path = '/admin/readings';
        const list = (await admin1.call(path)).items.filter(x => x.title === 'Plants');
        assert.equal(list.length, 1);
        const article = await admin1.call(path + '/' + list[0].id);
        assert.equal(article.state, 'draft');
        assert.equal((await alice.call('/reading')).items.some(x => x.id === article.id), false);
        await admin1.call(path, {body: {...article, action:'publish', confirmed:true}, status:400});
        await admin1.call(path, {body: {...article, action:'save', title:'城市花园', source:{license:'other'}}});
        await run();
        const saved = await admin1.call(path + '/' + article.id);
        assert.equal(saved.title, '城市花园');
        assert.equal(saved.source.license, 'https://creativecommons.org/licenses/by/4.0/');
        await alice.call(path + '/collect', {body: {provider:'owid'}, status:401});
        await admin1.call(path + '/collect', {body: {provider:'github'}, status:400});
    });

    await t.test('automatic collection pauses when the two-week supply is covered and resumes after a withdrawal', async () => {
        const {collectBatch} = await import('../api/reading/pipeline.mjs');
        const path = '/admin/readings';
        const {slots} = await admin1.call(path + '/plan');
        const rows = slots.map(({levels},i) => ({
            _id:'supply-' + i,id:'supply-' + i, digest:'supply-' + i, title:'Parks ' + i, state:'draft',revision:1,
            provider:'manual',level:levels.at(-1), topic:'自然', focus:'细节',guide:'找出原因。',
            source:{publication:'词境', authors:['Test'], original_title:'Trees', date:'2026-01-01', license:'原创', copyright:'Test'},
            en_paragraphs:['The trees in the park give shade.'],vocabulary:[{word:'trees',meaning:'树木'},{word:'park',meaning:'公园'}]
        }));
        const articles = db.collection('reading_articles');
        await articles.insertMany(rows);
        try {
            const full = await admin1.call(path + '/plan');
            assert.equal(new Set(full.slots.map(s => s.candidate.id)).size,42);
            let calls = 0;
            const collect = () => collectBatch(db,'owid',[{url:'https://ourworldindata.org/water',title:'Water'}],
                async () => {calls++; return new Response('',{status:503});});
            await collect();
            assert.equal(calls,0);
            await admin1.call(path,{body:{id:rows[0].id,revision:1,action:'archive'}});
            await collect();
            assert.equal(calls,1);
        } finally {
            await articles.deleteMany({_id:{$in:rows.map(r => r._id)}});
        }
    });

    await t.test('a withdrawn built-in reading stays withdrawn after initialization', async () => {
        const path = '/admin/readings';
        const [row] = (await admin1.call(path + '?state=published')).items;
        await admin1.call(path, {body: {action: 'archive', id: row.id, revision: row.revision}});
        await createIndexes(db);
        assert.equal((await admin1.call(path + '/' + row.id)).state, 'archived');
        assert.equal((await alice.call('/reading')).items.some(x => x.id === row.id), false);
        await alice.call('/reading/' + row.id + '/open', {body: {}, status: 404});
    });

    await t.test('private paper intake, review, stale writes, archive, recovery and removal', async () => {
        const path = '/admin/papers';
        const draft = {action: 'create', title: 'Reading [1]', year: 2025, exam: 'postgraduate1',
            source: 'A private passage.\n21. Which?\n[A] One [B] Two [C] Three [D] Four'};
        await alice.call(path, {status: 401});
        await alice.call(path, {body: draft, status: 401});
        await admin1.call(path + '?exam=unknown', {status: 400});
        const {id, revision} = await admin1.call(path, {body: {...draft, state: 'reviewed', issues: 0}});
        await alice.call(path + '/' + id, {status: 401});
        const paper = await admin1.call(path + '/' + id);
        assert.equal(paper.state, 'draft');
        assert.equal(paper.issues, 1);
        assert.equal(paper.source, draft.source);
        const system = await admin1.call('/admin/system');
        assert.equal(system.collections.find(item => item.name === 'exam_papers')?.count, 1);
        await admin2.call(path, {body: {...draft, source: draft.source.replace('A private', 'A  private')}, status: 409});
        const update = (action, version, status = 200, extra = {}) => admin1.call(path, {
            body: {...extra, id, revision: version, action}, status
        });
        await update('review', revision, 400, {answers: '21A'});
        const saved = await update('save', revision, 200, {...draft, answers: '21A'});
        await update('save', revision, 409, draft);
        await update('delete', revision, 409, {confirmed: true});
        const reviewed = await update('review', saved.revision);
        await update('save', reviewed.revision, 400, draft);
        const matches = await admin1.call(path + '?year=2025&state=reviewed&exam=postgraduate1&q=%5B1%5D');
        assert.equal(matches.total, 1);
        assert.equal(matches.items[0].answered, 1);
        assert.equal(matches.items[0].answers, undefined);
        assert.equal(matches.items[0].source, undefined);
        const archived = await update('archive', reviewed.revision);
        assert.equal((await admin1.call(path + '?state=reviewed')).total, 0);
        const reopened = await update('reopen', archived.revision);
        await update('delete', reopened.revision, 400);
        await update('delete', reopened.revision, 200, {confirmed: true});
        await admin1.call(path + '/' + id, {status: 404});
        const logs = await db.collection('admin_audit_logs').find({target: id}).toArray();
        assert.equal(logs.length, 6);
        assert.ok(!JSON.stringify(logs).includes('private passage'));
    });

    await t.test('publication gates student access, limits sections and revokes stale links', async sub => {
        const path = '/admin/papers';
        const image = {filename:'private.png',
            data:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='};
        const draft = {action:'create', exam:'cet4', year:2024, title:'City birds', edition:'June [1]',
            source:'Text 1\nPublic text.\n21. First?\n[A] One [B] Two [C] Three [D] Four\n' +
                'Text 2\nPrivate passage.\n22. Second?\n[A] Sun [B] Rain [C] Moon [D] Snow\n' +
                '参考答案\n21B | private explanation\n22C', filename:'private.md',
            images:[{...image,number:21},{...image,number:22}]};
        const {id} = await admin1.call(path,{body:draft});
        const detail = '/papers/'+id;
        const update = (action,revision,extra={},status=200)=>admin1.call(path,{body:{action,id,revision,...extra},status});
        const release = {confirmed:true,sections:[0],rights_note:'private authorization'};
        const hidden = async () => {
            assert.deepEqual(await alice.call('/papers?state=draft'),{items:[],total:0,pages:0,years:[]});
            await bob.call(detail,{status:404});
        };
        await clientAgent().call('/papers',{status:401});
        await clientAgent().call(detail,{status:401});
        await alice.call('/papers?exam=invalid',{status:400});
        await alice.call('/papers?page=-1',{status:400});
        await hidden();
        await update('publish',1,release,400);
        await update('review',1);
        await hidden();
        await alice.call(path,{body:{action:'publish',id,revision:2,...release},status:401});
        for (const extra of [{confirmed:false},{rights_note:' '},{sections:[]},{sections:[1,1]},{sections:[2]},{sections:['0']}]) {
            await update('publish',2,{...release,...extra},400);
        }
        await update('publish',2,{...release,source:'ignore me',sheet:[{answer:'no'}]});
        await update('publish',2,release,409);
        for (const action of ['save','delete','archive','review','reopen','publish']) await update(action,3,release,400);
        const catalog = await alice.call('/papers?year=2024&exam=cet4&q=%5B1%5D');
        assert.equal(catalog.total,1);
        assert.deepEqual(catalog.years,[2024]);
        assert.equal(catalog.items[0].published_count,1);
        assert.doesNotMatch(JSON.stringify(catalog), /private|answer|Public text|passage|images|sheet|digest/i);
        assert.equal((await bob.call('/papers?exam=cet6')).total,0);
        assert.equal((await bob.call('/papers?year=2020')).total,0);
        const sheet = await bob.call(detail+'?revision=3');
        assert.equal(sheet.sections.length,1);
        assert.equal(sheet.sections[0].passage,'Public text.');
        assert.equal(sheet.sections[0].questions[0].options.B,'Two');
        assert.deepEqual(sheet.images,[{number:21,data:image.data}]);
        assert.doesNotMatch(JSON.stringify(sheet), /private|answer|explanation|filename|digest|source|Second\?/i);
        assert.equal((await admin1.call(path+'?state=published')).items[0].sheet,undefined);
        const attempts = detail + '/attempts';
        const start = {revision:3, minutes:0, previous:0};
        await sub.test('student can resume only their own draft and only on its published revision', async () => {
            await clientAgent().call(attempts,{body:start,status:401});
            await alice.call(attempts,{body:{...start,revision:2},status:404});
            const [a,b] = await Promise.all([1,2].map(()=>alice.call(attempts,{body:start})));
            assert.equal(a.id,b.id);
            assert.equal(a.run,1);
            assert.equal(a.deadline,null);
            assert.doesNotMatch(JSON.stringify(a),/private|key|score|explanation/i);
            const url = attempts+'/'+a.id;
            const save = {action:'save', revision:3, version:0, section:0, responses:{21:'C'}};
            await bob.call(url,{body:save,status:404});
            for (const responses of [{21:'G'},{22:'A'},{21:['B']},null]) {
                await alice.call(url,{body:{...save,responses},status:400});
            }
            const draft = await alice.call(url,{body:save});
            assert.equal(draft.version,1);
            await alice.call(url,{body:save,status:409});
            const latest = (await alice.call(detail)).attempt;
            assert.deepEqual(latest.responses,{21:'C'});
            assert.equal(latest.id,a.id);
            assert.doesNotMatch(JSON.stringify(latest),/private|key|score|explanation/i);
            assert.equal((await alice.call('/papers')).items[0].progress,'active');
            assert.equal((await bob.call(detail)).attempt,null);
        });
        await update('unpublish',3,{confirmed:true},400);
        await update('unpublish',3,{confirmed:true,reason:'Correction'});
        await hidden();
        await alice.call(attempts,{body:start,status:404});
        await update('publish',4,{...release,sections:[1,0]});
        assert.equal((await alice.call(detail)).attempt,null);
        await alice.call(detail+'?revision=3',{status:404});
        assert.equal((await alice.call(detail+'?revision=5')).sections.length,2);
        await sub.test('deadline survives reopening and late answers never replace the last saved draft', async timerTest => {
            const now = Date.now();
            timerTest.after(()=>t.mock.timers.setTime(now));
            const timed = {...start,revision:5,minutes:1};
            for (const minutes of [-1,241,'5',0.5]) {
                await bob.call(attempts,{body:{...timed,minutes},status:400});
            }
            const training = await bob.call(attempts,{body:timed});
            assert.equal(Date.parse(training.deadline)-Date.parse(training.started_at),60_000);
            const url = attempts+'/'+training.id;
            const body = {revision:5,action:'save',responses:{22:'C'},version:0,section:1};
            await bob.call(url,{body});
            t.mock.timers.tick(59_999);
            const resumed = await bob.call(attempts,{body:{...timed,minutes:0}});
            assert.equal(resumed.deadline,training.deadline);
            assert.equal(resumed.section,1);
            assert.equal(resumed.score,undefined);
            t.mock.timers.tick(1);
            const result = await bob.call(url,{body:{...body,action:'submit',responses:{21:'B'},version:1}});
            assert.equal(result.reason,'timeout');
            assert.equal(result.submitted_at,training.deadline);
            assert.deepEqual(result.responses,{22:'C'});
            assert.equal(result.score.correct,1);
            assert.equal(result.score.blank,1);
            assert.deepEqual(result.solutions,{});
            const second = await bob.call(attempts,{body:{...timed,previous:1}});
            t.mock.timers.tick(65_000);
            assert.equal((await bob.call('/papers')).items[0].progress,'submitted');
            const expired = (await bob.call(detail)).attempt;
            assert.equal(expired.submitted_at,second.deadline);
            assert.equal(expired.score.blank,2);
            const tag = (await bob.call('/auth/session')).session_tag;
            await bob.call('/account/history/clear',{body:{confirmed:true}, tag});
            assert.equal((await bob.call(detail)).attempt,null);
            await bob.call(url,{body,status:404});
        });
        await update('unpublish',5,{confirmed:true,reason:'Archive'});
        await update('archive',6);
        await update('publish',7,release,400);
        await hidden();
        await update('reopen',7);
        const reopened=await admin1.call(path+'/'+id);
        assert.equal(reopened.rights_note,undefined);
        assert.equal(reopened.published_sections,undefined);
        await update('delete',8,{confirmed:true});
        const logs=await db.collection('admin_audit_logs').find({target:id}).toArray();
        assert.equal(logs.filter(item=>item.action==='paper.publish').length,2);
        assert.ok(logs.some(item=>item.action==='paper.unpublish' && item.details.reason==='Correction'));
        assert.doesNotMatch(JSON.stringify(logs), /private|Public text|data:image/);
    });

    await t.test('private papers stay with their owner through drafting, training, review, revision and deletion',async ()=>{
        const library = '/private-papers';
        const send = (body,status=200)=>alice.call(library,{body,status});
        const draft = {action:'create',exam:'cet4',year:2024,title:'Private Library Fixture',edition:'春季',
            source:'Passage One\nThe gate opens at noon.\n46. When?\n[A] At noon [B] Today [C] In May [D] At night',
            filename:'private-test.md',state:'published',keys:{46:'D'},user_id:'ignored',history_version:55};
        await clientAgent().call(library,{status:401});
        await send({...draft,ready:true},400);
        const {id,version} = await send(draft);
        const edit = library+'/'+id;
        const path = '/papers/'+id;
        const update = {...draft,action:'save',id,version,ready:true,answers:'46A | private note | 依据: The gate opens at noon.'};
        await alice.call(path,{status:404});
        assert.equal((await alice.call(edit)).ready,false);
        assert.equal((await alice.call(library+'?exam=cet4&year=2024&kind=reading&q=春季')).total,1);
        for (const query of ['year=2023','kind=bank','exam=cet6','q=nonexistent']) {
            assert.equal((await alice.call(library+'?'+query)).total,0);
        }
        await alice.call(library+'?kind=invalid',{status:400});
        await send(draft,409);
        await send({...update,action:'publish'},400);
        await bob.call(edit,{status:404});
        await bob.call(library,{body:update,status:404});
        await admin1.call('/admin/papers/'+id,{status:404});
        assert.equal((await bob.call(library)).total,0);
        assert.equal((await admin1.call('/admin/papers?q=Private%20Library%20Fixture')).total,0);
        assert.equal((await alice.call('/papers?q=Private%20Library%20Fixture')).total,0);
        const ready = await send(update);
        await send(update,409);
        const {revision} = ready;
        const items = (await alice.call(library)).items;
        assert.equal(items[0].ready,true);
        assert.doesNotMatch(JSON.stringify(items),/private note|private-test|The gate|user_id|digest|answers|solutions/);
        assert.equal((await alice.call(edit)).answers,update.answers);
        const preview = await alice.call(path);
        assert.equal(preview.private,true);
        assert.doesNotMatch(JSON.stringify(preview),/private note|private-test|"keys"|solutions|answers/);
        const start = {revision,minutes:0,previous:0};
        await bob.call(path,{status:404});
        await bob.call(path+'/attempts',{body:start,status:404});
        const attempt = await alice.call(path+'/attempts',{body:start});
        const activeEdit = {...update,version:ready.version,title:'Renamed'};
        await alice.call(edit,{status:409});
        await send(activeEdit,409);
        assert.equal((await alice.call(library)).items[0].progress,'active');
        const submit = {action:'submit',section:0,responses:{46:'C'},revision,version:0};
        const result = await alice.call(path+'/attempts/'+attempt.id,{body:submit});
        assert.equal(result.score.wrong,1);
        assert.equal(result.solutions[46].explanation,'private note');
        const terms = '/paper-words?scope=private&paper='+id+'&revision='+revision;
        const additions = {action:'add',items:['gate','night'].map(word=>({word,paper_id:id,revision}))};
        const queue = '/paper-words?scope=queue';
        const own = await alice.call(terms);
        assert.equal(own.items.find(t=>t.word==='gate').pending,1);
        assert.deepEqual(own.items.find(t=>t.word==='night').source.numbers,[]);
        assert.doesNotMatch(JSON.stringify(own),/private note|private-test|solutions/);
        await bob.call(terms,{status:404});
        await bob.call('/paper-words',{body:additions,status:404});
        await alice.call('/paper-words',{body:additions});
        assert.equal((await alice.call(queue)).items.length,2);
        assert.equal((await bob.call(queue)).items.length,0);
        assert.equal((await alice.call('/paper-words')).items.length,0);
        const renamed = await send(activeEdit);
        assert.equal(renamed.revision,revision);
        assert.equal((await alice.call(path)).attempt.id,attempt.id);
        assert.ok((await alice.call('/paper-mistakes')).items.some(p=>p._id===id && p.private));
        assert.ok(!(await bob.call('/paper-mistakes')).items.some(p=>p._id===id));
        const drill = await alice.call(path+'/drills',{body:{...start,numbers:[46]}});
        await alice.call(edit,{status:409});
        await alice.call(terms,{status:404});
        assert.equal((await alice.call(queue)).items.length,0);
        const again = await alice.call(path+'/drills/'+drill.id,{body:{...submit,responses:{46:'A'}}});
        assert.equal(again.score.correct,1);
        const fixed = (await alice.call(queue)).items.find(t=>t.word==='gate');
        assert.equal(fixed.pending,0);
        assert.equal(fixed.wrong,1);
        assert.equal(fixed.frequency,1);
        const revised = await send({...update,version:renamed.version,answers:'46B'});
        assert.ok(revised.revision>revision);
        assert.equal((await alice.call(queue)).items.length,0);
        await alice.call(path+'?revision='+revision,{status:404});
        assert.equal((await alice.call(path)).attempt,null);
        assert.ok(!(await alice.call('/paper-mistakes')).items.some(p=>p._id===id));
        const remove = {id,action:'delete',version:revised.version,confirmed:true};
        await bob.call(library,{body:remove,status:404});
        await send({...remove,confirmed:false},400);
        await send({...remove,version},409);
        await send(remove);
        await alice.call(edit,{status:404});
        await alice.call(path,{status:404});
        for (const name of ['paper_attempts','paper_drills','paper_word_lists']) {
            assert.equal(await db.collection(name).countDocuments({paper_id:new ObjectId(id)}),0);
        }
    });

    await t.test('the same private full paper may belong to two users and clearing one history leaves the other intact',async ()=>{
        const library = '/private-papers';
        const sample = await admin1.call('/admin/cet-example?type=whole&exam=cet6');
        const data = {action:'create',ready:true,year:2026,...sample,source:sample.source+'\n参考答案\n'+sample.answers,answers:'',
            images:[{number:56,filename:'own.png',data:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='}]};
        const mine = await alice.call(library,{body:data});
        const other = await bob.call(library,{body:data});
        assert.notEqual(mine.id,other.id);
        for (const kind of ['whole','bank','translation','writing','listening','longMatch','reading']) {
            assert.equal((await alice.call(library+'?kind='+kind)).total,1);
        }
        const path = '/papers/'+mine.id;
        const preview = await alice.call(path);
        assert.deepEqual(preview.images,[{number:56,data:data.images[0].data}]);
        assert.doesNotMatch(JSON.stringify(preview),/own.png|solutions|To help more people understand/);
        const {revision} = mine;
        const {id} = await alice.call(path+'/attempts',{body:{revision,minutes:0,previous:0}});
        const body = {action:'submit',revision,version:0,section:6,responses:{56:'My own essay',57:'My text'}};
        const result = await alice.call(path+'/attempts/'+id,{body});
        assert.equal(result.score.total,55);
        assert.equal(result.solutions[57].translation,sample.answers.split('参考译文：')[1]);
        const tag = (await bob.call('/auth/session')).session_tag;
        await bob.call('/account/history/clear',{body:{confirmed:true},tag});
        await bob.call('/papers/'+other.id,{status:404});
        assert.equal(await db.collection('private_papers').countDocuments({_id:new ObjectId(other.id)}),0);
        assert.equal((await alice.call(library)).total,1);
        await alice.call(library,{body:{action:'delete',confirmed:true,id:mine.id,version:mine.version}});
    });

    await t.test('English I grades only published objective items once and preserves free text', async () => {
        const send = body => admin1.call('/admin/papers',{body});
        const {id} = await send({action:'create',exam:'postgraduate1',year:2020,title:'Training',source:wholePaper()
            .replace('21-40 DCBA DCBA DCBA DCBA DCBA','21D | 解析示例 | 依据: A short passage. | A: 干扰项 | D: 正确项\n22-25 CBAD\n26C | 隐藏的解析\n27-40 BA DCBA DCBA DCBA')});
        await send({id,action:'review',revision:1});
        await send({id,action:'publish',revision:2,sections:[0,1,5,6,7,8],confirmed:true,rights_note:'original',share_explanations:true,share_translations:true});
        const detail = '/papers/'+id;
        const path = detail+'/attempts';
        const start = {minutes:0,revision:3,previous:0};
        const first = await alice.call(path,{body:start});
        assert.doesNotMatch(JSON.stringify(first),/译文|keys|score/);
        assert.doesNotMatch(JSON.stringify(await alice.call(detail)),/解析示例|译文46|solutions|干扰项/);
        const url = path+'/'+first.id;
        const responses = {1:'A',2:'A',21:'D',43:'G',46:'我的翻译',51:'My draft'};
        const body = {action:'submit',responses,version:0,revision:3,section:4,score:{correct:30}};
        await alice.call(url,{body:{...body,responses:{46:'x'.repeat(5001)}},status:400});
        await alice.call(url,{body:{...body,responses:{26:'B'}},status:400});
        const [result, retry] = await Promise.all([1,2].map(()=>alice.call(url,{body})));
        assert.deepEqual(result.score,retry.score);
        assert.equal(result.score.correct,3);
        assert.equal(result.score.wrong,1);
        assert.equal(result.score.blank,26);
        assert.equal(result.score.total,30);
        assert.equal(result.score.keys[2],'B');
        assert.equal(result.score.keys[46],undefined);
        assert.equal(result.score.keys[26],undefined);
        assert.equal(result.solutions[21].explanation,'解析示例');
        assert.equal(result.solutions[21].evidence,'A short passage.');
        assert.deepEqual(result.solutions[21].options,{A:'干扰项',D:'正确项'});
        assert.equal(result.solutions[46].translation,'译文46。');
        assert.equal(result.solutions[26],undefined);
        assert.deepEqual((await alice.call(detail)).attempt.solutions,result.solutions);
        assert.doesNotMatch(JSON.stringify(await bob.call(detail)),/解析示例|隐藏的解析|译文46|solutions/);
        assert.equal(result.responses[51],'My draft');
        assert.equal(result.reason,'manual');
        assert.deepEqual((await alice.call(url,{body:{...body,responses:{}}})).responses,responses);
        assert.deepEqual((await alice.call(detail)).attempt.score,result.score);
        assert.equal((await alice.call('/papers')).items[0].progress,'submitted');
        assert.equal((await bob.call(detail)).attempt,null);
        const again = await alice.call(path,{body:{...start,previous:1}});
        assert.equal(again.run,2);
        assert.deepEqual(again.responses,{});
        assert.equal(again.score,undefined);
        assert.equal((await alice.call('/papers')).items[0].progress,'active');
        await send({id,action:'unpublish',revision:3,confirmed:true,reason:'test'});
        await alice.call(url,{body,status:404});
        await send({id,action:'reopen',revision:4});
        await send({id,action:'delete',revision:5,confirmed:true});
    });

    await t.test('personal mistakes track answered errors across submissions without changing paper scores', async () => {
        const send = body => admin1.call('/admin/papers',{body});
        const {id} = await send({action:'create',exam:'cet6',year:2025,title:'Practice',
            source:'Text 1\nSome birds fly.\n21. Which?\n[A] Sun [B] Bird [C] Rain [D] Fish\n'+
                '22. Why?\n[A] a [B] b [C] c [D] d\n23. Where?\n[A] a [B] b [C] c [D] d\n'+
                'Text 2\nOther passage.\n24. When?\n[A] a [B] b [C] c [D] d',
            answers:'21B | birds note | 依据: Some birds fly.\n22A | blank note\n23A | other note\n24D | final note'});
        await send({id,action:'review',revision:1});
        const release = {id,action:'publish',confirmed:true,sections:[0,1],rights_note:'original',share_explanations:true};
        await send({...release,revision:2});
        const detail = '/papers/'+id;
        const book = '/paper-mistakes';
        const drills = detail+'/drills';
        const start = {revision:3,previous:0,minutes:0};
        await clientAgent().call(book,{status:401});
        const paper = await alice.call(detail+'/attempts',{body:start});
        const submit = {action:'submit',revision:3,version:0,section:0,responses:{21:'D',23:'A',24:'A'}};
        const first = await alice.call(detail+'/attempts/'+paper.id,{body:submit});
        assert.equal(first.score.wrong,2);
        const list = async () => (await alice.call(book)).items.find(p=>p._id===id);
        const group = await list();
        assert.deepEqual(group.questions.map(q=>q.number),[21,24]);
        assert.equal(group.questions[0].wrong_count,1);
        assert.doesNotMatch(JSON.stringify(group),/note|solution|answer|responses|keys/);
        assert.ok(!(await bob.call(book)).items.some(p=>p._id===id));
        await bob.call(detail+'?mistake=21',{status:404});
        await alice.call(detail+'?mistake=22',{status:404});
        const review = await alice.call(detail+'?mistake=21');
        assert.equal(review.mistake.selected,'D');
        assert.equal(review.mistake.key,'B');
        assert.equal(review.mistake.solution.explanation,'birds note');
        assert.doesNotMatch(JSON.stringify(review),/blank note|final note|other note/);
        for (const numbers of [[22],[23],[21,21],['21'],[]]) {
            await alice.call(drills,{body:{...start,numbers},status:400});
        }
        const one = {...start,numbers:[21]};
        await bob.call(drills,{body:one,status:400});
        const drill = await alice.call(drills,{body:one});
        const drillPage = detail+'?revision=3&drill=1';
        const sheet = await alice.call(drillPage);
        assert.equal(sheet.sections.length,1);
        assert.deepEqual(sheet.sections[0].questions.map(q=>q.number),[21]);
        assert.doesNotMatch(JSON.stringify(sheet),/note|solution|keys|Other passage/);
        assert.equal((await list()).active,true);
        assert.equal((await alice.call('/papers')).items.find(p=>p._id===id).progress,'drilling');
        await alice.call(detail,{status:409});
        await alice.call(detail+'/attempts/'+paper.id,{body:{action:'check',revision:3},status:409});
        await alice.call(detail+'/attempts',{body:{...start,previous:1},status:409});
        await alice.call(detail+'?mistake=21',{status:409});
        const url = drills+'/'+drill.id;
        await bob.call(url,{body:submit,status:404});
        await alice.call(url,{body:submit,status:400});
        await alice.call(url,{body:{...submit,action:'save',responses:{21:'C'}}});
        assert.deepEqual((await alice.call(drillPage)).attempt.responses,{21:'C'});
        const wrong = {...submit,version:1,responses:{21:'C'}};
        const result = await alice.call(url,{body:wrong});
        await alice.call(url,{body:wrong});
        assert.equal(result.score.wrong,1);
        assert.deepEqual(Object.keys(result.solutions),['21']);
        assert.equal((await list()).questions[0].wrong_count,2);
        const retry = await alice.call(drills,{body:{...start,previous:1,numbers:[21,24]}});
        const final = await alice.call(drills+'/'+retry.id,{body:{...submit,responses:{21:'B'}}});
        assert.equal(final.score.correct,1);
        assert.equal(final.score.blank,1);
        assert.deepEqual((await list()).questions.map(q=>q.resolved),[true,false]);
        assert.deepEqual((await alice.call(detail)).attempt.score,first.score);
        assert.equal((await alice.call(detail+'?mistake=21')).mistake.selected,'C');
        const next = await alice.call(detail+'/attempts',{body:{...start,previous:1}});
        await alice.call(drillPage,{status:409});
        await alice.call(drills,{body:{...start,previous:2,numbers:[21]},status:409});
        await alice.call(detail+'/attempts/'+next.id,{body:{...submit,responses:{21:'D',24:'D'}}});
        assert.deepEqual((await list()).questions.map(q=>[q.wrong_count,q.resolved]),[[3,false],[1,true]]);
        await send({id,action:'unpublish',revision:3,confirmed:true,reason:'withdraw'});
        assert.equal(await list(),undefined);
        await alice.call(drillPage,{status:404});
        await send({...release,revision:4});
        assert.equal(await list(),undefined);
        await alice.call(detail+'?mistake=21',{status:404});
        const fresh = await bob.call(detail+'/attempts',{body:{...start,revision:5}});
        const graded = await bob.call(detail+'/attempts/'+fresh.id,{body:{...submit,revision:5}});
        assert.equal(graded.solutions[21].explanation,'birds note');
        const pending = await bob.call(drills,{body:{...one,revision:5}});
        const tag = (await bob.call('/auth/session')).session_tag;
        await bob.call('/account/history/clear',{body:{confirmed:true},tag});
        assert.deepEqual((await bob.call(book)).items,[]);
        await bob.call(drills+'/'+pending.id,{body:{action:'check',revision:5},status:404});
        await bob.call(detail+'?drill=1&revision=5',{status:404});
        await send({id,action:'unpublish',revision:5,confirmed:true,reason:'done'});
        await send({id,action:'reopen',revision:6});
        await send({id,action:'delete',revision:7,confirmed:true});
    });

    await t.test('postgraduate sets grade by paper version and isolate timed drafts, evidence and corrections',async child=>{
        const now = Date.now();
        child.after(()=>t.mock.timers.setTime(now));
        const {items} = await alice.call('/postgraduate');
        assert.equal(new Set(items.map(p=>p._id)).size,9);
        assert.doesNotMatch(JSON.stringify(items),/"(?:sheet|keys|solutions|answers|source)":/);
        const scenarios = [
            ['postgraduate1','cloze',1,'B','A'],['postgraduate2','cloze',1,'D','A'],
            ['postgraduate1','reading',40,'A','D'],['postgraduate2','reading',40,'D','C'],
            ['postgraduate1','gap',41,'C','A'],['postgraduate1','order',41,'E','B'],
            ['postgraduate1','heading',41,'D','C'],['postgraduate2','heading',41,'F','A'],
            ['postgraduate2','correspondence',41,'E','D']
        ];
        for (const [exam,type,n,key,wrong] of scenarios) {
            const item = items.find(p=>p.exam===exam && p.type===type);
            assert.ok(item.minutes>0);
            const path = '/papers/'+item._id, start = {revision:1,previous:0,minutes:1};
            const detail = await alice.call(path);
            assert.doesNotMatch(JSON.stringify(detail),/"(?:answers?|keys|solutions|explanation|evidence|source)":/);
            const active = await alice.call(path+'/attempts',{body:start});
            const url = path+'/attempts/'+active.id;
            const data = {revision:1,action:'save',section:n===40?3:0,version:0};
            await alice.call(url,{body:{...data,responses:{[n]:'Z'}},status:400});
            if (n===41) await alice.call(url,{body:{...data,responses:{41:'C',42:'C'}},status:400});
            if (type==='order') await alice.call(url,{body:{...data,responses:{41:'D'}},status:400});
            await alice.call(url,{body:{...data,responses:{[n]:wrong}}});
            assert.equal((await alice.call(path)).attempt.section,data.section);
            assert.equal((await bob.call(path)).attempt,null);
            t.mock.timers.tick(60001);
            const result = await alice.call(url,{body:{...data,version:1,action:'submit',responses:{[n]:key}}});
            assert.equal(result.reason,'timeout');
            assert.equal(result.score.wrong,1);
            assert.equal(result.score.total,n===41?5:20);
            assert.equal(result.score.keys[n],key);
            const terms = '/paper-words?scope=training&paper='+item._id+'&revision=1';
            const vocab = await alice.call(terms);
            assert.equal(vocab.paperCount,1);
            assert.ok(vocab.items.some(row=>row.pending===1 && row.source.numbers.includes(n)));
            assert.doesNotMatch(JSON.stringify(vocab),/"(?:keys|solutions|explanation|evidence|responses)":/);
            await bob.call(terms,{status:404});
            assert.ok(result.solutions[n].explanation);
            if (n!==1) assert.ok(result.solutions[n].evidence);
            const book = (await alice.call('/paper-mistakes')).items.find(p=>p._id===item._id);
            assert.deepEqual(book.questions.map(q=>q.number),[n]);
            const drill = await alice.call(path+'/drills',{body:{...start,minutes:0,numbers:[n]}});
            await alice.call(terms,{status:404});
            assert.equal((await alice.call('/postgraduate')).items.find(p=>p._id===item._id).progress,'drilling');
            const retry = await alice.call(path+'?drill=1');
            assert.equal(retry.sections.length,1);
            assert.equal(retry.sections[0].questions.length,1);
            assert.doesNotMatch(JSON.stringify(retry),/"(?:answers?|keys|solutions|explanation|evidence)":/);
            const graded = await alice.call(path+'/drills/'+drill.id,{body:{...data,section:0,action:'submit',responses:{[n]:key}}});
            assert.equal(graded.score.correct,1);
            assert.deepEqual(Object.keys(graded.solutions),[String(n)]);
            assert.ok((await alice.call(path+'?mistake='+n)).mistake.resolved);
            assert.equal((await alice.call(path)).attempt.score.wrong,1);
        }
    });

    await t.test('an English II objective paper publishes selected modules and keeps example keys private',async ()=>{
        const endpoint = '/admin/postgraduate-example?exam=postgraduate2&type=';
        await alice.call(endpoint+'cloze',{status:401});
        await admin1.call(endpoint+'order',{status:404});
        const parts = await Promise.all(['cloze','reading','correspondence'].map(type=>admin1.call(endpoint+type)));
        const source = ['英语（二）',parts[0].source,'Section II Reading Comprehension','Part A',parts[1].source,parts[2].source].join('\n');
        const answers = parts.map(p=>p.answers).join('\n');
        const send = body=>admin1.call('/admin/papers',{body});
        const {id} = await send({action:'create',exam:'postgraduate2',title:'英二客观题',year:2026,source,answers});
        await send({id,action:'review',revision:1});
        await send({id,action:'publish',revision:2,sections:[0,3,5],rights_note:'original',confirmed:true,share_explanations:true});
        const path = '/papers/'+id;
        const detail = await alice.call(path);
        assert.equal(detail.published_count,30);
        assert.deepEqual(detail.sections.map(s=>s.questions[0].number),[1,31,41]);
        assert.doesNotMatch(JSON.stringify(detail),/explanation|solutions|design company|online shop/);
        const active = await alice.call(path+'/attempts',{body:{revision:3,previous:0,minutes:0}});
        const url = path+'/attempts/'+active.id;
        const submit = {action:'submit',section:2,revision:3,version:0};
        await alice.call(url,{body:{...submit,responses:{21:'C'}},status:400});
        await alice.call(url,{body:{...submit,responses:{41:'E',42:'E'}},status:400});
        const result = await alice.call(url,{body:{...submit,responses:{1:'D',31:'A',41:'E',42:'B'}}});
        assert.equal(result.score.total,30);
        assert.equal(result.score.correct,3);
        assert.equal(result.solutions[21],undefined);
        assert.equal(result.solutions[42].evidence,'a separate space on the same device');
        await send({id,action:'unpublish',revision:3,confirmed:true,reason:'retired'});
        await alice.call(path,{status:404});
        assert.ok(!(await alice.call('/paper-mistakes')).items.some(p=>p._id===id));
        await send({id,action:'reopen',revision:4});
        await send({id,action:'delete',revision:5,confirmed:true});
    });

    await t.test('English II saves all three drafts and only shares an authorized reference after submission',async child=>{
        const now = Date.now();
        child.after(()=>t.mock.timers.setTime(now));
        const endpoint = '/admin/postgraduate-example?exam=postgraduate2&type=whole';
        await alice.call(endpoint,{status:401});
        const {source,answers,exam,title} = await admin1.call(endpoint);
        const reference = answers.split('\n46. ')[1];
        assert.equal(reference.split('\n').length,3);
        const send = body=>admin1.call('/admin/papers',{body});
        const image = {number:48,filename:'private-figure.png',
            data:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='};
        const {id} = await send({action:'create',exam,title,year:2026,images:[image],
            source:source.split('\n图示：')[0]+'\n参考答案\n'+answers});
        await send({id,action:'review',revision:1});
        const publish = {id,action:'publish',rights_note:'original',confirmed:true};
        await send({...publish,revision:2,sections:[0,1,2,3,4,5,6,7,8],share_translations:true});
        const path = '/papers/'+id;
        const detail = await alice.call(path);
        assert.equal(detail.published_count,48);
        assert.deepEqual(detail.images,[{number:48,data:image.data}]);
        assert.deepEqual(detail.sections.slice(6).map(s=>s.questions[0].number),[46,47,48]);
        assert.doesNotMatch(JSON.stringify(detail),/邮递员|solutions|explanation|"answer"/);
        const start = {revision:3,previous:0,minutes:1};
        const first = await alice.call(path+'/attempts',{body:start});
        const url = path+'/attempts/'+first.id;
        const responses = {1:'D',46:'我的翻译\n第二段',47:'Dear Sam,\nCome for a walk.',48:'The chart shows a change.'};
        const save = {action:'save',revision:3,section:8,responses,version:0};
        await alice.call(url,{body:{...save,responses:{48:'a'.repeat(5001)}},status:400});
        const saved = await alice.call(url,{body:save});
        const resumed = await alice.call(path);
        assert.deepEqual(resumed.attempt.responses,responses);
        assert.equal(resumed.attempt.section,8);
        assert.doesNotMatch(JSON.stringify([first,saved,resumed]),/邮递员|solutions|"keys"/);
        await bob.call(url,{body:save,status:404});
        t.mock.timers.tick(60_001);
        const result = (await alice.call(path)).attempt;
        assert.equal(result.reason,'timeout');
        assert.deepEqual(result.responses,responses);
        assert.equal(result.score.total,45);
        assert.equal(result.score.correct,1);
        assert.equal(result.score.blank,44);
        assert.deepEqual(Object.keys(result.score.keys),Array.from({length:45},(_,i)=>String(i+1)));
        assert.deepEqual(result.solutions,{46:{translation:reference}});
        assert.doesNotMatch(JSON.stringify(await bob.call(path)),/邮递员|我的翻译|solutions/);
        await alice.call(path+'/attempts',{body:{...start,previous:1}});
        assert.doesNotMatch(JSON.stringify(await alice.call(path)),/邮递员|我的翻译|solutions/);
        await send({id,action:'unpublish',revision:3,confirmed:true,reason:'rights changed'});
        await send({...publish,revision:4,sections:[6,7,8],share_explanations:true});
        await alice.call(url,{body:save,status:404});
        const next = await alice.call(path+'/attempts',{body:{...start,revision:5,minutes:0}});
        const body = {action:'submit',revision:5,section:0,responses:{46:responses[46]},version:0};
        const restricted = await alice.call(path+'/attempts/'+next.id,{body});
        assert.equal(restricted.score.total,0);
        assert.deepEqual(restricted.solutions,{});
        assert.doesNotMatch(JSON.stringify(await alice.call(path)),/邮递员/);
        await send({id,action:'unpublish',revision:5,confirmed:true,reason:'retired'});
        await send({id,action:'reopen',revision:6});
        await send({id,action:'delete',revision:7,confirmed:true});
    });

    await t.test('CET drills use the same private, timed submissions with section-specific validation', async timerTest=>{
        const now = Date.now();
        timerTest.after(()=>t.mock.timers.setTime(now));
        const {items} = await alice.call('/cet');
        assert.deepEqual(items.map(x=>[x.exam,x.kind]),[['cet4','bank'],['cet4','longMatch'],['cet6','bank'],['cet6','longMatch']]);
        assert.doesNotMatch(JSON.stringify(items),/answers|keys|solutions|sheet/);
        for (const [idx,valid,invalid,number,key] of [
            [0,{26:'O',27:'M'},[{26:'A',27:'A'},{26:'P'}],26,'B'],
            [3,{36:'H',42:'L',45:'H',37:'A'},[{36:'Z'}],37,'C']
        ]) {
            const base = '/papers/'+items[idx]._id;
            await alice.call(base+'?revision=2',{status:404});
            const detail = await alice.call(base);
            assert.doesNotMatch(JSON.stringify(detail),/"(?:answers?|keys|solutions|explanation|evidence)":/);
            assert.equal(detail.sections[0].questions.length,10);
            const start = {minutes:1,previous:0,revision:1};
            const attempt = await alice.call(base+'/attempts',{body:start});
            const url = base+'/attempts/'+attempt.id;
            const save = {action:'save',section:0,version:0,revision:1};
            for (const responses of invalid) await alice.call(url,{body:{...save,responses},status:400});
            await alice.call(url,{body:{...save,responses:valid}});
            assert.deepEqual((await alice.call(base)).attempt.responses,valid);
            assert.equal((await bob.call(base)).attempt,null);
            t.mock.timers.tick(60001);
            const {attempt:result} = await alice.call(base);
            assert.equal(result.reason,'timeout');
            assert.equal(result.score.wrong,1);
            assert.equal(result.score.correct,Object.keys(valid).length-1);
            assert.ok(result.solutions[number].explanation);
            const group = (await alice.call('/paper-mistakes')).items.find(i=>i._id===items[idx]._id);
            assert.deepEqual(group.questions.map(q=>q.number),[number]);
            const drill = await alice.call(base+'/drills',{body:{...start,minutes:0,numbers:[number]}});
            const sheet = await alice.call(base+'?drill=1');
            assert.equal(sheet.sections[0].questions.length,1);
            assert.deepEqual(sheet.sections[0].choices,detail.sections[0].choices);
            assert.doesNotMatch(JSON.stringify(sheet),/keys|solutions|explanation/);
            const graded = await alice.call(base+'/drills/'+drill.id,{body:{...save,action:'submit',responses:{[number]:key}}});
            assert.equal(graded.score.correct,1);
            assert.deepEqual(Object.keys(graded.solutions),[String(number)]);
            assert.ok((await alice.call('/paper-mistakes')).items.find(i=>i._id===group._id).questions[0].resolved);
        }
    });

    await t.test('both CET levels keep the translation private until submission and preserve all written responses',async child=>{
        const now = Date.now();
        child.after(()=>t.mock.timers.setTime(now));
        const sample = '/admin/cet-example?type=whole&exam=';
        await alice.call(sample+'cet4',{status:401});
        await admin1.call(sample+'postgraduate2',{status:400});
        const send = body=>admin1.call('/admin/papers',{body});
        for (const exam of ['cet4','cet6']) {
            const paper = await admin1.call(sample+exam);
            const reference = paper.answers.split('参考译文：')[1];
            assert.ok(reference.includes('\n'));
            const {id} = await send({action:'create',year:2026,...paper});
            await send({id,action:'review',revision:1});
            const release = {id,action:'publish',confirmed:true,rights_note:'original',share_explanations:true};
            await send({...release,revision:2,sections:[0,1,2,3,4,5,6],share_translations:true});
            const path = '/papers/'+id;
            const preview = await alice.call(path);
            assert.equal(preview.exam,exam);
            assert.equal(preview.published_count,57);
            assert.equal(preview.sections[0].questions[0].label,'写作');
            assert.equal(preview.sections.at(-1).questions[0].label,'翻译');
            assert.equal(preview.sections[1].kind,'listening');
            const start = {minutes:1,revision:3,previous:0};
            const attempt = await alice.call(path+'/attempts',{body:start});
            const url = path+'/attempts/'+attempt.id;
            const responses = {1:'B',25:'C',46:'C',55:'A',56:'My essay.\nSecond paragraph.',57:'My own translation.'};
            const save = {revision:3,version:0,responses,section:6,action:'save'};
            await alice.call(url,{body:{...save,responses:{57:'x'.repeat(5001)}},status:400});
            await alice.call(url,{body:{...save,responses:{1:'E'}},status:400});
            const saved = await alice.call(url,{body:save});
            const resumed = await alice.call(path);
            assert.equal(resumed.attempt.section,6);
            assert.deepEqual(resumed.attempt.responses,responses);
            const active = JSON.stringify([preview,attempt,saved,resumed]);
            assert.doesNotMatch(active,/"solutions"|"keys"|"answer"|"explanation"/);
            assert.ok(!active.includes(reference.split('\n')[0]));
            await bob.call(url,{body:save,status:404});
            if (exam==='cet6') t.mock.timers.tick(60_001);
            const result = await alice.call(url,{body:{...save,action:'submit',version:saved.version}});
            assert.equal(result.reason,exam==='cet6'?'timeout':'manual');
            assert.deepEqual(result.responses,responses);
            assert.deepEqual([result.score.total,result.score.correct,result.score.blank],[55,4,51]);
            assert.equal(result.score.keys[56],undefined);
            assert.equal(result.score.keys[57],undefined);
            assert.equal(result.solutions[57].translation,reference);
            assert.equal(result.solutions[56],undefined);
            assert.ok(result.solutions[26].explanation);
            assert.deepEqual((await alice.call(path)).attempt.solutions,result.solutions);
            assert.equal((await bob.call(path)).attempt,null);
            await alice.call(path+'/attempts',{body:{...start,previous:1}});
            assert.doesNotMatch(JSON.stringify(await alice.call(path)),/solutions|My own translation/);
            await send({id,action:'unpublish',revision:3,confirmed:true,reason:'scope'});
            await send({...release,revision:4,sections:[0,6]});
            await alice.call(url,{body:save,status:404});
            const subset = await alice.call(path);
            assert.equal(subset.published_count,2);
            assert.deepEqual(subset.sections.map(s=>s.kind),['writing','translation']);
            const next = await alice.call(path+'/attempts',{body:{...start,revision:5}});
            const submit = {revision:5,section:1,version:0,action:'submit',responses:{57:'Again'}};
            await alice.call(path+'/attempts/'+next.id,{body:{...submit,responses:{26:'B'}},status:400});
            const restricted = await alice.call(path+'/attempts/'+next.id,{body:submit});
            assert.deepEqual(restricted.solutions,{});
            assert.equal(restricted.score.total,0);
            assert.ok(!JSON.stringify(await alice.call(path)).includes(reference.split('\n')[0]));
            await send({id,action:'unpublish',revision:5,confirmed:true,reason:'finished'});
            await send({id,action:'reopen',revision:6});
            await send({id,action:'delete',revision:7,confirmed:true});
        }
    });

    await t.test('a published CET paper grades both sections and withdrawal closes the drill entry', async ()=>{
        await alice.call('/admin/cet-example',{status:401});
        const sample = await admin1.call('/admin/cet-example');
        const send = body=>admin1.call('/admin/papers',{body});
        const {id} = await send({action:'create',exam:'cet4',title:'CET',year:2026,...sample});
        await send({id,action:'review',revision:1});
        await send({id,action:'publish',revision:2,sections:[0,1],confirmed:true,rights_note:'original',share_explanations:true});
        const path = '/papers/'+id;
        const detail = await alice.call(path);
        assert.deepEqual(detail.sections.map(s=>s.kind),['bank','longMatch']);
        assert.doesNotMatch(JSON.stringify(detail),/"(?:answers?|keys|solutions|explanation|evidence)":/);
        const attempt = await alice.call(path+'/attempts',{body:{minutes:0,previous:0,revision:3}});
        const result = await alice.call(path+'/attempts/'+attempt.id,{body:{version:0,revision:3,section:1,
            action:'submit',responses:{26:'B',27:'I',41:'I',44:'I'}}});
        assert.deepEqual([result.score.correct,result.score.wrong,result.score.blank],[3,1,16]);
        assert.ok(result.solutions[27].explanation && result.solutions[41].evidence);
        await send({id,action:'unpublish',revision:3,confirmed:true,reason:'retired'});
        await alice.call(path+'/drills',{body:{revision:3,minutes:0,previous:0,numbers:[27]},status:404});
        assert.ok(!(await alice.call('/paper-mistakes')).items.some(p=>p._id===id));
        await send({id,action:'reopen',revision:4});
        await send({id,action:'delete',revision:5,confirmed:true});
    });

    await t.test('personal word banks preserve real inflections and are stable, private and deleted with the story',async ()=>{
        const words = 'garden grow near river children watch small bird tall tree'.split(' ');
        const {id} = await alice.call('/stories/import',{status:201,body:{title:'Garden visit',
            en_paragraphs:['Gardens grow near the river. The children watch small birds in tall trees.'],
            vocabulary:words.map(word=>({word}))}});
        const path = '/generations/'+id;
        await bob.call(path+'/cet',{body:{},status:404});
        const item = await alice.call(path+'/cet',{body:{}});
        const base = '/papers/'+item._id;
        await bob.call(base,{status:404});
        await bob.call(base+'/attempts',{body:{minutes:0,previous:0,revision:1},status:404});
        const detail = await alice.call(base);
        assert.doesNotMatch(JSON.stringify(detail),/user_id|keys|solutions|explanation/);
        const {passage,choices} = detail.sections[0];
        assert.match(passage,/^【26】 【27】 【28】 the 【29】/);
        assert.equal(new Set(Object.values(choices)).size,15);
        const key = Object.keys(choices).find(k=>choices[k]==='Gardens');
        assert.ok(key && Object.values(choices).includes('trees'));
        await alice.call(path+'/cet',{body:{}});
        assert.deepEqual((await alice.call(base)).sections,detail.sections);
        const attempt = await alice.call(base+'/attempts',{body:{minutes:0,previous:0,revision:1}});
        const wrong = Object.keys(choices).find(k=>choices[k]==='trees');
        const result = await alice.call(base+'/attempts/'+attempt.id,{body:{action:'submit',revision:1,
            section:0,version:0,responses:{26:key,27:wrong}}});
        assert.equal(result.score.correct,1);
        assert.match(result.solutions[26].explanation,/Gardens/);
        assert.match(result.solutions[27].options[wrong],/trees/);
        assert.ok((await alice.call('/paper-mistakes')).items.some(p=>p._id===item._id));
        assert.ok(!(await bob.call('/paper-mistakes')).items.some(p=>p._id===item._id));
        await alice.call(path+'/delete',{body:{}});
        await alice.call(base,{status:404});
    });

    await t.test('paper originals are private, validated, versioned and removed with the draft', async () => {
        const path = '/admin/papers';
        const image = {number: 21, filename: 'original.png',
            data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='};
        const draft = {action: 'create', title: 'Picture', year: 2022, exam: 'postgraduate1', answers: '21B',
            source: 'A picture.\n21. Which?\n[A] One [B] Two [C] Three [D] Four'};
        for (const invalid of [[{...image, data: 'data:image/png;base64,PHN2Zz4='}], [image, image],
            [{...image, data: 'https://example.org/image.png'}], [{...image, number: 999}], [null]]) {
            await admin1.call(path, {body: {...draft, images: invalid}, status: 400});
        }
        const {id, revision} = await admin1.call(path, {body: {...draft, images: [image]}});
        await alice.call(path + '/' + id, {status: 401});
        const read = () => admin1.call(path + '/' + id);
        assert.deepEqual((await read()).images, [image]);
        const listed = (await admin1.call(path)).items[0];
        assert.equal(listed.images, undefined);
        assert.equal(listed.image_count, 1);
        const save = (rev, extra = {}, status = 200) => admin1.call(path, {
            body: {...draft, action: 'save', id, revision: rev, ...extra}, status
        });
        const edited = await save(revision, {title: 'Revised'});
        await save(revision, {images: []}, 409);
        assert.deepEqual((await read()).images, [image]);
        const removed = await save(edited.revision, {images: []});
        assert.deepEqual((await read()).images, []);
        const restored = await save(removed.revision, {images: [image]});
        const locked = await admin1.call(path, {body: {action: 'review', id, revision: restored.revision}});
        await save(locked.revision, {images: []}, 400);
        const reopened = await admin1.call(path, {body: {action: 'reopen', id, revision: locked.revision}});
        assert.deepEqual((await read()).images, [image]);
        await admin1.call(path, {body: {action: 'delete', id, confirmed: true, revision: reopened.revision}});
        assert.equal(await db.collection('exam_papers').countDocuments({}), 0);
        assert.ok(!JSON.stringify(await db.collection('admin_audit_logs').find({target: id}).toArray()).includes(image.filename));
    });

    // 1. Overview analytics: tokens, 30-day trends, content preferences
    const overview = await admin1.call('/admin/overview');
    assert.equal(overview.users.total, 2);
    assert.equal(overview.tokens.total.total_tokens, 400);
    assert.equal(overview.tokens.by_model[0].model, 'deepseek-v3');
    assert.equal(overview.trends.daily.length, 30);
    assert.equal(overview.preferences.total_stories, 2);
    assert.equal(overview.preferences.total_practices, 1);

    await t.test('restricted model settings, cost and distinct active learners', async () => {
        for (const endpoint of ['models', 'feedback', 'users/shared-ips']) {
            await alice.call('/admin/' + endpoint, {status: 401});
        }
        const body = {model: 'second', thinking: 'think', fallback: 'normal',
            prices: [{model: 'deepseek-v3', input: 2, output: 4}]};
        for (const extra of [{AI_BASE_URL: 'https://other.example.test'}, {AI_API_KEY: 'no'},
            {model: 'unknown'}, {prices: [{model: 'normal', input: -1, output: 1}]}]) {
            await admin1.call('/admin/models', {status: 400, body: {...body, ...extra}});
        }
        await admin1.call('/admin/models', {body});
        const config = await admin1.call('/admin/models');
        assert.equal(config.model, 'second');
        assert.equal(config.thinking, 'think');
        assert.equal(config.fallback, 'normal');
        const report = await admin1.call('/admin/overview');
        assert.equal(report.users.wau, 1);
        assert.equal(report.users.mau, 1);
        const previous = await db.collection('study_snapshots').insertOne({
            user_id: 'older-learner', study_date: report.trends.daily.at(-8).date
        });
        const activity = await admin1.call('/admin/overview');
        assert.equal(activity.users.wau, 1);
        assert.equal(activity.users.mau, 2);
        await db.collection('study_snapshots').deleteOne({_id: previous.insertedId});
        assert.equal(report.trends.daily.at(-1).estimated_cost, 0.0013);
        assert.equal(report.tokens.by_model.find(row => row.model === 'deepseek-v3').estimated_cost, 0.0013);
        for (const window of ['today', 'days_7', 'total']) assert.equal(report.costs[window], 0.0013);
        const system = await admin1.call('/admin/system');
        const output = JSON.stringify([config, report, system, await admin1.call('/admin/settings')]);
        assert.doesNotMatch(output, /provider.example.test|mock-private-value|AI_BASE_URL|AI_API_KEY/);
    });

    await t.test('old Saturday usage stays off-peak beyond the 30-day chart for both billing sources', async () => {
        const base = process.env.AI_BASE_URL;
        const saturday = new Date('2025-01-03T16:30:00Z');
        const model = 'deepseek-flash';
        const usage = {prompt_tokens: 1_000_000, total_tokens: 1_000_000};
        const story = await db.collection('generations').insertOne({source: 'ai', model, created_at: saturday, usage});
        const ledger = await db.collection('daily_quotas').insertOne({
            usage_day: saturday, models: {flash: {model, ...usage, calls: 1, reported: 1}}
        });
        try {
            process.env.AI_BASE_URL = 'https://api.deepseek.com/v1';
            const report = await admin1.call('/admin/overview');
            assert.equal(report.tokens.by_model.find(row => row.model === model).estimated_cost, 2);
            assert.equal(report.costs.total, 2.0013);
            assert.equal(report.costs.days_7, 0.0013);
            assert.equal(report.trends.daily.length, 30);
        } finally {
            process.env.AI_BASE_URL = base;
            await db.collection('generations').deleteOne({_id: story.insertedId});
            await db.collection('daily_quotas').deleteOne({_id: ledger.insertedId});
        }
    });

    await t.test('feedback belongs to the story owner and updates in place', async () => {
        const path = '/generations/' + imported.id + '/feedback';
        const body = {category: 'translation', note: 'first'};
        await bob.call(path, {status: 404, body});
        await alice.call(path, {status: 400, body: {category: 'invalid'}});
        await alice.call(path, {body});
        await alice.call(path, {body: {...body, note: 'updated'}});
        const feedback = await admin1.call('/admin/feedback');
        assert.equal(feedback.counts.translation, 1);
        assert.equal(feedback.items[0].note, 'updated');
        assert.equal(feedback.items[0].user_id, undefined);
        assert.equal(feedback.items[0].title, 'Alice Import');
    });

    // Combine historical stories and new per-call totals without counting a saved story twice.
    for (const usage of [{total_tokens: 120}, {total_tokens: 30}, undefined]) {
        const settle = await reserveModelTokens(db, 'deepseek-v3', [], 4096);
        await settle(usage);
    }
    const {insertedId} = await db.collection('generations').insertOne({
        source: 'ai', model: 'deepseek-v3', usage_accounted: true, usage: {total_tokens: 150}, created_at: new Date()
    });
    const combined = (await admin1.call('/admin/overview')).tokens;
    assert.equal(combined.total.total_tokens, 550);
    assert.equal(combined.by_model[0].total_tokens, 550);
    assert.equal(combined.by_model[0].generations, 2);
    assert.equal(combined.by_model[0].calls, 4);
    assert.equal(combined.by_model[0].with_usage, 3);
    assert.equal(combined.missing_usage_count, 1);
    assert.equal((await admin1.call('/admin/settings')).today_usage.global_tokens, 150);
    await db.collection('generations').deleteOne({_id: insertedId});
    assert.equal((await admin1.call('/admin/overview')).tokens.total.total_tokens, 550);

    // Old guest cookies and sessions superseded by email binding cannot authorize requests.
    const expires_at = new Date(Date.now() + 60_000);
    await db.collection('users').insertOne({_id: 'guest:legacy', created_at: new Date()});
    await db.collection('sessions').insertMany([
        {_id: 'legacy', user_id: 'guest:legacy', mode: 'guest', expires_at},
        {_id: 'superseded', user_id: aliceDoc._id, mode: 'oidc', expires_at},
        {_id: 'expired', user_id: aliceDoc._id, mode: 'email', expires_at: new Date(0)},
    ]);
    const legacy = await admin1.call('/admin/users?type=guest');
    assert.equal(legacy.items[0].active_sessions, 0);
    assert.equal(legacy.items[0].last_active_ip, null);

    // Only a complete, normalized address should match, and only administrators may see it.
    await alice.call('/admin/users?q=192.0.2.15', {status: 401});
    const byIp = await admin1.call('/admin/users?q=192.0.2.15');
    assert.deepEqual(byIp.items.map(user => [user.email, user.last_active_ip]), [['alice@example.test', '192.0.2.15']]);
    assert.equal((await admin1.call('/admin/users?q=192.0.2')).total, 0);
    assert.equal((await admin1.call('/admin/users?q=192.0.2.15&type=guest')).total, 0);
    const visit = await alice.call('/auth/session', {ip: '2001:0db8:0000::AB'});
    assert.equal('last_active_ip' in visit, false);
    assert.equal((await admin1.call('/admin/users?q=192.0.2.15')).total, 0);
    await alice.call('/admin/users/search', {body: {q: '2001:db8::ab'}, status: 401});
    const byIpv6 = await admin1.call('/admin/users/search?type=email', {body: {q: '2001:db8::ab'}});
    assert.deepEqual(byIpv6.items.map(user => user.last_active_ip), ['2001:db8::ab']);
    await alice.call('/generations', {ip: '::ffff:1:1:1'});
    assert.equal((await admin1.call('/admin/users?q=::ffff:1:1:1')).items[0].last_active_ip, '::ffff:1:1:1');
    await alice.call('/generations', {ip: '::ffff:192.0.2.150'});
    assert.equal((await admin1.call('/admin/users?q=192.0.2.150')).total, 2);
    assert.deepEqual((await admin1.call('/admin/users/shared-ips')).items, [{ip: '192.0.2.150', count: 2}]);

    // 2. Server-side user search & per-user quota override + reset
    const searchRes = await admin1.call('/admin/users?q=alice@example.test&type=email');
    assert.equal(searchRes.total, 1);
    assert.equal(searchRes.items[0].email, 'alice@example.test');
    assert.equal(searchRes.items[0].active_sessions, 1);
    assert.equal(searchRes.items[0].stories_count, 2);
    assert.equal(searchRes.items[0].practices_count, 1);
    const aliceUid = searchRes.items[0].uid;

    await admin1.call('/admin/users/quota', {body: {uid: aliceUid, daily_generation_limit: 1}});
    await alice.call('/generate', {status: 201, body: {words: ['art', 'recall']}});
    await alice.call('/generate', {status: 429, body: {words: ['art', 'recall']}});
    await admin1.call('/admin/users/quota', {body: {uid: aliceUid, reset_today: true}});
    await alice.call('/generate', {status: 201, body: {words: ['art', 'recall']}});

    // 3. Dynamic site settings: pause AI, announcement banner, invite-only registration & invite codes
    await admin1.call('/admin/settings', {
        body: {
            registration_mode: 'invite',
            daily_user_ai_limit: 15,
            daily_global_ai_limit: 50,
            daily_global_token_limit: 100000,
            ai_paused: true,
            announcement: '今晚维护通知',
            announcement_expires_at: null,
        }
    });
    const publicSession = await bob.call('/auth/session');
    assert.equal(publicSession.announcement, '今晚维护通知');
    assert.equal(publicSession.registration_mode, 'invite');
    assert.equal(publicSession.generation.mode, 'unavailable');
    assert.equal(publicSession.generation.paused, true);
    await bob.call('/generate', {status: 503, body: {words: ['art', 'recall']}});
    // Pasted import continues to work while AI is paused!
    await bob.call('/stories/import', {
        status: 201,
        body: {title: 'Bob Import During Pause', en_paragraphs: ['Art and recall.'], vocabulary: [{word: 'art'}, {word: 'recall'}]}
    });

    const createdInvite = await admin1.call('/admin/invites', {status: 201, body: {max_uses: 2, note: '内测群'}});
    const charlie = clientAgent();
    await charlie.call('/auth/email/register', {
        status: 201,
        body: {email: 'charlie@example.test', password, invite_code: createdInvite.code}
    });
    await admin1.call('/admin/invites/revoke', {body: {id: createdInvite.item.id}});
    const dave = clientAgent();
    await dave.call('/auth/email/register', {
        status: 403,
        body: {email: 'dave@example.test', password, invite_code: createdInvite.code}
    });

    // 4. Disable & re-enable user account + one-time password reset token
    await admin1.call('/admin/users/status', {body: {uid: aliceUid, disabled: true}});
    await alice.call('/generations', {status: 401});
    await alice.call('/auth/email/login', {status: 403, body: {email: 'alice@example.test', password}});
    await admin1.call('/admin/users/status', {body: {uid: aliceUid, disabled: false}});

    const resetIssued = await admin1.call('/admin/users/reset-password-token', {status: 201, body: {uid: aliceUid}});
    assert.ok(resetIssued.token.startsWith('svrst_'));
    const newPassword = 'alice-new-password-5678';
    await alice.call('/auth/email/reset-password', {
        body: {email: 'alice@example.test', reset_token: resetIssued.token, new_password: newPassword}
    });
    // Single-use token cannot be reused, and old password no longer works.
    await alice.call('/auth/email/reset-password', {
        status: 401,
        body: {email: 'alice@example.test', reset_token: resetIssued.token, new_password: 'another-password-9999'}
    });
    await alice.call('/auth/logout', {body: {}});
    await alice.call('/auth/email/login', {status: 401, body: {email: 'alice@example.test', password}});
    await alice.call('/auth/email/login', {status: 200, body: {email: 'alice@example.test', password: newPassword}});

    // 5. System health, revoke other admin sessions, and audit logs
    process.env.ADMIN_ALLOWED_IPS = '127.0.0.1/32 198.51.100.0/24';
    const sys = await admin1.call('/admin/system');
    assert.equal(sys.health.mongo, 'ok');
    assert.equal(sys.config.admin_ip_allowlist, '127.0.0.1/32 198.51.100.0/24');
    assert.equal('items' in overview.users, false);
    assert.equal(sys.security.admin_sessions.length, 2);
    const revoked = await admin1.call('/admin/sessions/revoke-others', {body: {}});
    assert.equal(revoked.deleted_count, 1);
    await admin2.call('/admin/overview', {status: 401});

    // 6. Quota optimistic concurrency, long email search (>120 chars), >5000 user display ID search, and legacy email upgrade under closed registration
    await admin1.call('/admin/users/quota', {
        status: 409,
        body: {uid: aliceUid, daily_generation_limit: 9, expected_daily_generation_limit: 99}
    });
    await admin1.call('/admin/users/quota', {
        body: {uid: aliceUid, daily_generation_limit: 9, expected_daily_generation_limit: 1}
    });

    const longLocal = 'u'.repeat(60);
    const longDomain = `${'d'.repeat(55)}.${'e'.repeat(15)}.test`;
    const longEmail = `${longLocal}@${longDomain}`;
    assert.ok(longEmail.length > 130 && longEmail.length <= 254);
    await admin1.call('/admin/settings', {
        body: {
            registration_mode: 'open',
            daily_user_ai_limit: 15,
            daily_global_ai_limit: 50,
            daily_global_token_limit: 100000,
            ai_paused: false,
            announcement: '',
            announcement_expires_at: null,
        }
    });
    const longAgent = clientAgent('192.0.2.201');
    await longAgent.call('/auth/email/register', {status: 201, body: {email: longEmail, password}});
    const foundLong = await admin1.call(`/admin/users?q=${encodeURIComponent(longEmail)}`);
    assert.equal(foundLong.total, 1);
    assert.equal(foundLong.items[0].email, longEmail);

    const bulkUsers = Array.from({length: 5005}, (_, idx) => ({
        _id: `bulk:user-${idx}`,
        created_at: new Date(Date.now() + idx),
    }));
    await db.collection('users').insertMany(bulkUsers);
    const tailRawId = 'bulk:user-5004';
    const tailDisplayId = hash(tailRawId).slice(0, 12);
    const foundTail = await admin1.call('/admin/users/search', {body: {q: tailDisplayId}});
    assert.ok(foundTail.items.some(item => item.uid === tailRawId));

    // Legacy Maimemo session can bind email even when registration_mode is closed
    await admin1.call('/admin/settings', {
        body: {
            registration_mode: 'closed',
            daily_user_ai_limit: 15,
            daily_global_ai_limit: 50,
            daily_global_token_limit: 100000,
            ai_paused: false,
            announcement: '',
            announcement_expires_at: null,
        }
    });
    const legacyTokenUid = 'token:legacy-upgrader';
    const legacyCookie = randomBytes(32).toString('base64url');
    await db.collection('users').insertOne({_id: legacyTokenUid, created_at: new Date()});
    await db.collection('sessions').insertOne({
        _id: hash(legacyCookie), user_id: legacyTokenUid, mode: 'token',
        expires_at: new Date(Date.now() + 3600_000)
    });
    const upgraderRes = await fetch(`${originUrl.origin}/api/auth/email/register`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Cookie: `admfull_session=${legacyCookie}`,
            'X-Real-IP': '192.0.2.222'
        },
        body: JSON.stringify({email: 'upgraded-legacy@example.test', password, keep_history: true}),
    });
    assert.equal(upgraderRes.status, 201);

    await t.test('editors review lessons and students get grading with evidence only after submitting answers', async () => {
        const path = '/admin/readings';
        process.env.AI_MODE = 'compatible';
        process.env.AI_BASE_URL = 'https://api.deepseek.com';
        process.env.AI_MODEL = 'deepseek-flash';
        await bob.call(path + '/automation', {body:{enabled:true}, status:401});
        assert.equal((await admin1.call(path + '/automation', {body:{enabled:false}})).enabled, false);
        const articles = db.collection('reading_articles');
        await articles.insertOne({_id:'auto-preview', id:'auto-preview', digest:'auto-preview', state:'draft',
            revision:1, provider:'plos', vocabulary:[], source:{license:'https://creativecommons.org/licenses/by/4.0/'}});
        await admin1.call(path + '/automation', {body:{enabled:true}});
        assert.equal((await admin1.call(path)).items.find(row => row.id === 'auto-preview').ai.status, 'queued');
        assert.equal((await admin1.call(path + '/auto-preview')).ai.status, 'queued');
        await admin1.call(path + '/automation', {body:{enabled:false}});
        assert.equal((await admin1.call(path + '/auto-preview')).ai, undefined);
        await articles.deleteOne({_id:'auto-preview'});
        const draft = {action:'create', title:'The Park', en_paragraphs:['Rain filled the pond. Frogs returned.'], vocabulary:[],
            source:{publication:'词境', date:'2026-01-01', original_title:'The Park', authors:['Test'], copyright:'Test',license:'原创'}};
        const {id, revision} = await admin1.call(path, {body:draft});
        const body = {id,revision,action:'process',confirmed:true};
        await admin1.call(path, {body:{...body,confirmed:false},status:400});
        const job = await admin1.call(path, {body});
        await admin1.call(path, {body,status:409});
        await admin1.call(path, {body:{...draft,id,revision:job.revision,action:'save'},status:409});
        const {runReadingJob} = await import('../api/reading/worker.mjs');
        const analyses = [
            {id:1,core:'Rain filled the pond.',structure:'主语是 Rain。',phrases:'fill the pond 注满池塘',tip:'按原句顺序翻译。'},
            {id:2,core:'Frogs returned.',structure:'主谓结构。',phrases:'frogs returned 青蛙回来了',tip:'注意过去时。'}
        ];
        const output = {analyses,title:'雨后的池塘', guide:'想一想前后变化。', level:'四级', level_reason:'句式简单。', topic:'自然',focus:'细节',
            translations:[{id:1,zh:'雨水注满池塘。'},{id:2,zh:'青蛙回来了。'}],
            vocabulary:[{word:'pond', meaning:'池塘'},{word:'returned', meaning:'回来'}],
            questions:['What fell?', 'What filled up?', 'Who returned?'].map((stem,i)=>({
                stem,options:['Rain','A pond','Frogs','Birds'],answer:'ABC'[i],evidence:i===2?2:1,explanation:'题目解析示例'}))};
        const result = await runReadingJob(db,async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(output)}}]}));
        assert.equal(result.status,'ready');
        const edited = await admin1.call(path + '/' + id);
        assert.equal(edited.state,'draft');
        assert.equal(edited.questions.length,3);
        assert.deepEqual(edited.analyses, analyses);
        assert.equal(edited.pairs[0][1].en,'Frogs returned.');
        await admin1.call(path,{body:{...body,revision:edited.revision},status:400});
        await bob.call('/reading/' + id + '/open',{body:{},status:404});
        const update = {...edited,action:'save',translations:[{id:1,zh:'雨水灌满了池塘。'},output.translations[1]]};
        await admin1.call(path, {body:{...update,analyses:[analyses[0],analyses[0]]},status:400});
        update.analyses[0].tip = '先译主干，再补充地点。';
        const saved = await admin1.call(path,{body:update});
        await admin1.call(path,{body:{action:'publish',confirmed:true,id,revision:saved.revision}});
        const opened = await bob.call('/reading/' + id + '/open',{body:{},status:201});
        const record = '/generations/' + opened.id;
        const {story} = await bob.call(record);
        assert.equal(story.paragraphs[0].sentences[0].zh,'雨水灌满了池塘。');
        assert.equal(story.level,'四级');
        assert.equal(story.analyses[0].tip,'先译主干，再补充地点。');
        assert.deepEqual(Object.keys(story.questions[0]).sort(),['options','stem']);
        await bob.call(record + '/word',{body:{word:'Frogs',sentence:2,favorite:true}});
        const frog = (await bob.call('/vocabulary')).items.find(row => row.word === 'frogs');
        assert.equal(frog.contexts[0].source,'reading');
        assert.equal(frog.contexts[0].zh,'青蛙回来了。');
        assert.equal(frog.contexts[0].publication,'词境');
        assert.ok((await bob.call(record)).reading_marks.frogs.includes('saved'));
        await bob.call('/vocabulary/remove',{body:{word:'frogs'}});
        const answers = ['A','D','C'];
        await alice.call(record + '/comprehension',{body:{answers},status:404});
        await bob.call(record + '/comprehension',{body:{answers:['A']},status:400});
        const score = await bob.call(record + '/comprehension',{body:{answers}});
        assert.equal(score.correct,2);
        assert.equal(score.items[1].answer,'B');
        assert.equal(score.items[1].evidence,1);
        assert.equal((await bob.call(record)).comprehension.correct,2);

        const history = (user, body) => user.call('/reading/history',{body});
        const filters = {q:'Frogs', level:'四级', mistakes:true};
        const notebook = (await history(bob,filters)).items;
        assert.equal(notebook.length,1);
        assert.equal(notebook[0].sentence,2);
        assert.equal(notebook[0].id,opened.id);
        assert.equal(notebook[0].errors[0].number,2);
        assert.equal(notebook[0].errors[0].selected,'D');
        assert.equal(notebook[0].errors[0].answer,'B');
        assert.equal(notebook[0].errors[0].quote,'Rain filled the pond.');
        assert.equal((await history(alice,filters)).items.length,0);
        assert.equal((await history(bob,{...filters,date:'2001-01-01'})).items.length,0);
        assert.equal((await history(bob,{...filters,q:'词境',date:notebook[0].date})).items.length,1);
        const retry = {retry:score.checked_at,answers:['B']};
        await bob.call(record + '/comprehension',{body:{...retry,answers:['A','B']},status:400});
        const corrected = await bob.call(record + '/comprehension',{body:retry});
        assert.equal(corrected.correct,3);
        assert.deepEqual(corrected.items.map(q => q.selected),['A','B','C']);
        await bob.call(record + '/comprehension',{body:retry,status:409});
        assert.equal((await history(bob,filters)).items[0].errors[0].resolved,true);

        // A V2 article already has reviewed translations and questions. Only request syntax.
        const old = {...edited, _id:'legacy-article', id:'legacy-article', digest:'legacy-article',
            ai:{status:'ready',model:'deepseek-flash',started:new Date('2026-12-18T03:00:00Z'),
                usage:{prompt_tokens:1000,prompt_cache_hit_tokens:500,prompt_cache_miss_tokens:500,completion_tokens:2000}}};
        delete old.analyses;
        await articles.insertOne(old);
        const supplement = {action:'analyze', id:old.id, revision:old.revision, confirmed:true};
        await admin1.call(path,{body:{...supplement,confirmed:false},status:400});
        await admin1.call(path,{body:supplement});
        await admin1.call(path,{body:supplement,status:409});
        const backfill = await runReadingJob(db,async (_,options) => {
            const payload = JSON.parse(options.body);
            assert.doesNotMatch(payload.messages[1].content,/雨水|questions|translation/);
            return Response.json({usage:{prompt_tokens:100,completion_tokens:20,prompt_cache_hit_tokens:80},
                choices:[{finish_reason:'stop',message:{content:JSON.stringify({analyses, title:'不可覆盖',questions:[]})}}]});
        });
        assert.equal(backfill.status,'ready');
        const enriched = await admin1.call(path + '/' + old.id);
        assert.deepEqual(enriched.pairs,old.pairs);
        assert.deepEqual(enriched.questions,old.questions);
        assert.equal(enriched.title,old.title);
        assert.equal(enriched.state,'draft');
        assert.deepEqual(enriched.analyses,analyses);
        await bob.call(path + '/costs', {status:401});
        const bill = await admin1.call(path + '/costs');
        assert.equal(bill.total.calls,3);
        assert.equal(bill.total.articles,2);
        assert.equal(bill.total.unknown,1);
        assert.equal(bill.by_article[old.id].calls,2);
        assert.equal(bill.by_article[old.id].hit,580);
        assert.equal(bill.by_article[old.id].output,2020);
        assert.equal(bill.by_article[id].amount,null);
        await admin1.call(path,{body:{...supplement,revision:enriched.revision},status:400});
    });

    await t.test('reading blanks are bound to actual occurrences and use the existing review ledger', async () => {
        const article = await alice.call('/stories/import', {status:201,body:{title:'Custom garden',
            en_paragraphs:['Gardens need rain. Gardens grow.'], vocabulary:[{word:'garden'},{word:'rain'}]}});
        const path = '/generations/' + article.id + '/practice';
        const body = {attempt_id:'custom-reading-6', positions:[2,4], answers:{1:'miss',2:'gardens'}};
        await bob.call(path,{body,status:404});
        for (const positions of [[],[1,4],[0,1],[1,99],[2,2],[2.1,3]]) {
            await alice.call(path,{body:{...body,positions},status:400});
        }
        const result = await alice.call(path,{body});
        assert.equal(result.correct_count,1);
        assert.deepEqual(await alice.call(path,{body}),result);
        await alice.call(path,{body:{...body,positions:[2,3]},status:409});
        const baseForm = await alice.call(path,{body:{attempt_id:'custom-form-6',positions:[4],answers:{1:'garden'}}});
        assert.equal(baseForm.correct_count,0);
        assert.deepEqual((await alice.call(path + '/' + body.attempt_id + '/mistakes')).words,['need']);
        const session = await db.collection('practice_sessions').findOne({attempt_id:body.attempt_id});
        const review = (await alice.call('/reviews')).mastery.find(row => row.key === 'need');
        assert.equal(review.wrong_count,1);
        assert.ok(review.due);
        const flash = (await alice.call('/reviews/flash?limit=10')).items.find(card => card.word === 'need');
        assert.equal(flash.story_id, article.id);
        const history = () => alice.call('/reading/history',{body:{q:'Custom garden',difficulty:'基础'}});
        assert.equal((await history()).items[0].id,article.id);
        await alice.call('/generations/' + article.id + '/delete',{body:{}});
        assert.equal((await history()).items.length,0);
        assert.deepEqual(session.words,['need','garden']);
    });

    await t.test('reading word batches save first sentences atomically, by owner and canonical word', async () => {
        const article = await alice.call('/stories/import',{status:201,body:{title:'Birdsong',
            en_paragraphs:['Sparrows sing. More sparrows gather.'],vocabulary:[{word:'sparrow'},{word:'sing'}]}});
        const path = '/generations/' + article.id;
        const body = {words:['Sparrow','gather','SPARROW']};
        await bob.call(path+'/words',{body,status:404});
        for (const words of [[],['sparrow','outside'],['sparrows'],[null],Array(1001).fill('sing')]) {
            await alice.call(path+'/words',{body:{words},status:400});
        }
        assert.deepEqual((await alice.call(path)).saved_sentences ?? [],[]);
        const saved = await alice.call(path+'/words',{body});
        assert.deepEqual(saved.origins,[
            {word:'sparrow',story_id:article.id,sentence:1,surface:'sparrows'},
            {word:'gather',story_id:article.id,sentence:2}
        ]);
        await alice.call(path+'/words',{body});
        assert.deepEqual((await alice.call(path)).saved_sentences,saved.origins);
        const row = (await alice.call('/vocabulary')).items.find(item=>item.word==='sparrow');
        assert.equal(row.contexts.length,1);
        assert.equal(row.contexts[0].en,'Sparrows sing.');
        assert.equal(row.contexts[0].surface,'Sparrows');
        assert.ok(!(await bob.call('/vocabulary')).items.some(item=>item.word==='sparrow'));
        await alice.call(path+'/delete',{body:{}});
        for (const word of ['sparrow','gather']) await alice.call('/vocabulary/remove',{body:{word}});
    });

    await t.test('wordbook keeps chosen sentences without mixing readers or duplicating saved spellings', async () => {
        const article = await alice.call('/stories/import', {status:201,body:{title:'At the river',
            en_paragraphs:['The bank was steep.','We climbed the bank.'],zh_paragraphs:['河岸很陡。','我们爬上了河岸。'],
            vocabulary:[{word:'bank', meaning:'河岸'},{word:'steep'}]}});
        const path = '/generations/' + article.id;
        const save = {word:'BANK',favorite:true,sentence:2};
        await bob.call(path + '/word',{body:save,status:404});
        await alice.call(path + '/word',{body:{...save,sentence:3},status:400});
        await alice.call(path + '/word',{body:{...save,word:'steep'},status:400});
        await alice.call(path + '/word',{body:save});
        await alice.call(path + '/word',{body:{...save,word:'bank'}});
        await alice.call(path + '/word',{body:{...save,sentence:1}});
        await alice.call(path + '/word',{body:{word:'climbed',favorite:true}});
        const book = async user => (await user.call('/vocabulary')).items;
        const entries = (await book(alice)).filter(row => row.word === 'bank');
        assert.equal(entries.length,1);
        assert.equal(entries[0].saved,true);
        assert.ok(entries[0].phonetic);
        assert.equal(entries[0].contexts.length,2);
        const selected = entries[0].contexts.find(c => c.sentence===2);
        assert.equal(selected.en,'We climbed the bank.');
        assert.equal(selected.zh,'我们爬上了河岸。');
        assert.equal(selected.meaning,'河岸');
        assert.equal(selected.story_id,article.id);
        assert.equal(selected.title,'At the river');
        assert.equal(selected.source,'import');
        assert.ok(!(await book(bob)).some(row => row.word === 'bank'));
        assert.ok((await book(alice)).some(row => row.word === 'climbed' && row.contexts[0].sentence === 2));
        await alice.call(path + '/word',{body:{word:'bank',favorite:false}});
        assert.ok(!(await book(alice)).some(row => row.word === 'bank'));
        await alice.call(path + '/delete',{body:{}});
        assert.deepEqual((await book(alice)).find(row => row.word === 'climbed').contexts,[]);
        await alice.call('/vocabulary/remove',{body:{word:'climbed'}});
        assert.ok(!(await book(alice)).some(row => row.word === 'climbed'));
    });

    await t.test('selected vocabulary drills use the saved source and grade actual word forms once', async () => {
        const article = await alice.call('/stories/import',{status:201,body:{title:'Picnic',
            en_paragraphs:['The basket holds apples. We shared apples.'],vocabulary:[{word:'basket'},{word:'apple'}]}});
        const path = '/generations/' + article.id;
        await alice.call(path + '/practice',{body:{attempt_id:'picnic-001',answers:{1:'basket',2:'apple'}}});
        await alice.call(path + '/word',{body:{word:'shared',sentence:2,favorite:true}});
        const book = await alice.call('/vocabulary');
        const apple = book.items.find(row => row.word === 'apple');
        assert.equal(apple.saved,false);
        assert.deepEqual(apple.sources,['import']);
        assert.equal(apple.mastery.correct_count,1);
        const pin = {word:'apple',favorite:true,sentence:1,target:true};
        await alice.call(path+'/word',{body:pin});
        const saved = (await alice.call('/vocabulary')).items.filter(row=>row.word.startsWith('apple'));
        assert.equal(saved.length,1);
        assert.equal(saved[0].saved,true);
        assert.equal(saved[0].contexts[0].surface,'apples');
        assert.ok(saved[0].contexts[0].pinned);
        await alice.call(path+'/word',{body:{...pin,word:'banana'},status:400});
        const start = '/vocabulary/flash';
        const words = ['shared','apple'];
        for (const invalid of [[],['apple','APPLE'],['notmine'],['shared','notmine']]) {
            await alice.call(start,{body:{words:invalid},status:400});
        }
        await bob.call(start,{body:{words},status:400});
        const {items} = await alice.call(start,{body:{words}});
        assert.deepEqual(items.map(i=>i.word),words);
        assert.equal(items[0].sentence,2);
        assert.equal(items[1].surface,'apples');
        for (const card of items) {
            assert.equal(card.story_id,article.id);
            assert.ok(card.segments.some(p=>p.hit));
            assert.equal(card.options.length,4);
            assert.ok(card.options.includes(card.surface));
        }
        const body = {attempt_id:'book-picnic-01',wordbook:true,
            items:items.map(({word,story_id,sentence},i)=>({word,story_id,sentence,answer:i?'apple':'shared'}))};
        await bob.call('/reviews/flash',{body,status:400});
        await alice.call('/reviews/flash',{body:{...body,items:[{...body.items[0],sentence:1}]},status:400});
        const result = await alice.call('/reviews/flash',{body});
        assert.deepEqual(result.items.map(x=>x.correct),[true,false]);
        assert.equal((await alice.call('/reviews/flash',{body})).reviews.mastery.find(row=>row.key==='apple').wrong_count,1);
        const updated = (await alice.call('/vocabulary')).items;
        assert.equal(updated.find(row=>row.word==='shared').mastery.correct_count,1);
        assert.ok(updated.find(row=>row.word==='apple').mastery.due);
        await alice.call('/vocabulary/remove',{body:{word:'shared'}});
        assert.equal((await alice.call('/vocabulary')).items.find(row=>row.word==='shared').saved,false);
        await alice.call(path + '/delete',{body:{}});
    });

    await t.test('submitted paper terms count current visible content once, link errors, and practice in original forms',async ()=>{
        const base = '/paper-words';
        const queue = base+'?scope=queue';
        const send = body=>admin1.call('/admin/papers',{body});
        const papers = [];
        await clientAgent().call(base,{status:401});
        await alice.call(base+'?scope=other',{status:400});
        for (const [exam,year,place] of [['cet4',2025,'Lakes'],['cet4',2023,'Rivers'],['cet6',2025,'Fields']]) {
            const source='Text 1\n'+place+' surround gardens. Gardens grow.\n21. Which plants?\n[A] Flowers [B] Trees [C] Bamboo [D] Grass\n'+
                'Text 2\nUndisclosed material.\n22. Where?\n[A] Here [B] There [C] Outside [D] Nearby';
            const {id} = await send({action:'create',title:place,exam,year,source,answers:'21A | hiddenreason\n22C'});
            await send({action:'review',id,revision:1});
            await send({action:'publish',id,revision:2,confirmed:true,sections:[0],rights_note:'original'});
            papers.push(id);
            const url = '/papers/'+id+'/attempts';
            const path = base+'?paper='+id+'&revision=3';
            for (let previous=0; previous<2; previous++) {
                const attempt = await alice.call(url,{body:{previous,revision:3,minutes:0}});
                await alice.call(path,{status:404});
                await alice.call(url+'/'+attempt.id,{body:{action:'submit',section:0,revision:3,version:0,responses:{21:'B'}}});
            }
        }
        const all = await alice.call(base);
        assert.equal(all.paperCount,3);
        assert.deepEqual(all.years,[2025,2023]);
        assert.doesNotMatch(JSON.stringify(all),/undisclosed|hiddenreason|outside/i);
        const garden = all.items.find(row=>row.word==='garden');
        assert.equal(garden.frequency,6);
        assert.equal(garden.papers,3);
        assert.equal(garden.stats.length,3);
        assert.equal(garden.wrong,0);
        assert.equal(all.items.find(row=>row.word==='plant').wrong,3);
        assert.equal(all.items.find(row=>row.word==='tree').pending,3);
        assert.equal(all.items.find(row=>row.word==='bamboo').wrong,0);
        assert.equal((await alice.call(base+'?exam=cet4')).items.find(row=>row.word==='garden').frequency,4);
        assert.equal((await alice.call(base+'?exam=cet4&year=2025')).paperCount,1);
        assert.equal((await bob.call(base)).paperCount,0);
        const add = {action:'add',items:['garden','tree'].map(word=>({word,paper_id:papers[0],revision:3}))};
        await alice.call(base,{body:{action:'add',items:[...add.items,{...add.items[0],word:'undisclosed'}]},status:400});
        assert.equal((await alice.call(queue)).items.length,0);
        await alice.call(base,{body:add});
        await alice.call(base,{body:add});
        assert.equal((await alice.call(queue)).items.length,2);
        const start = {body:{paper:true,words:['garden']}};
        const [card] = (await alice.call('/vocabulary/flash',start)).items;
        assert.equal(card.surface,'gardens');
        assert.equal(card.paper.id,papers[0]);
        assert.ok(card.segments.some(s=>s.hit));
        await bob.call('/vocabulary/flash',{...start,status:409});
        const payload = {attempt_id:'paper-flash-xx',paper:true,items:[{...card,answer:'garden'}]};
        await alice.call('/reviews/flash',{body:{...payload,items:[{...card,surface:'garden',answer:'garden'}]},status:400});
        const result = await alice.call('/reviews/flash',{body:payload});
        assert.equal(result.correct_count,0);
        assert.equal((await alice.call('/reviews/flash',{body:payload})).reviews.mastery.find(r=>r.key==='garden').wrong_count,1);
        const pinned = {paper:true,words:['garden'],sources:[{id:papers[1],revision:3}]};
        await alice.call('/vocabulary/flash',{body:pinned,status:409});
        await alice.call(base,{body:{action:'add',items:[{...add.items[0],paper_id:papers[1]}]}});
        const [older] = (await alice.call('/vocabulary/flash',{body:pinned})).items;
        assert.equal(older.paper.id,papers[1]);
        const retry = {attempt_id:'paper-flash-yy',paper:true,items:[{...older,answer:'gardens'}]};
        assert.equal((await alice.call('/reviews/flash',{body:retry})).correct_count,1);
        await alice.call(base,{body:{action:'remove',items:['tree']}});
        assert.deepEqual((await alice.call(queue)).items.map(t=>t.word),['garden']);
        for (const id of papers) {
            await send({action:'unpublish',id,revision:3,confirmed:true,reason:'test'});
            await send({action:'reopen',id,revision:4});
            await send({action:'delete',id,revision:5,confirmed:true});
        }
        assert.equal((await alice.call(queue)).items.length,0);
        await alice.call('/vocabulary/flash',{...start,status:409});
        await alice.call('/account/history/clear',{body:{confirmed:true},tag:(await alice.call('/auth/session')).session_tag});
        assert.equal(await db.collection('paper_word_lists').countDocuments({user_id:aliceDoc._id}),0);
    });

    const actions = new Set();
    for (let page = 1; ; page++) {
        const audits = await admin1.call('/admin/audit-logs?page=' + page);
        for (const item of audits.items) actions.add(item.action);
        if (!audits.has_more) break;
    }
    for (const expected of [
        'admin.enroll', 'admin.login', 'user.quota', 'settings.update', 'paper.create', 'paper.save', 'paper.delete',
        'invite.create', 'invite.revoke', 'user.disable', 'user.enable',
        'user.reset_token', 'admin.revoke_other_sessions',
    ]) {
        assert.ok(actions.has(expected), `Missing audit action: ${expected}`);
    }
});
