import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHmac, randomBytes} from 'node:crypto';
import {once} from 'node:events';
import test from 'node:test';
import {promisify} from 'node:util';
import express from 'express';
import {MongoClient} from 'mongodb';
import {Secret} from 'otpauth';
import {registerAdmin} from '../api/admin.mjs';
import {createIndexes} from '../api/database.mjs';
import {hash} from '../api/maimemo.mjs';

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
