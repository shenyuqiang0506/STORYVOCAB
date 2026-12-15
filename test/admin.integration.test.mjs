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

test('admin login requires a confirmed Google Authenticator code and rejects expired or replayed proofs', {
    skip: !mongoUri, timeout: 20_000
}, async t => {
    const uri = new URL(mongoUri);
    uri.pathname = '/storyvocab_admin_test_' + randomBytes(8).toString('hex');
    const client = new MongoClient(uri.toString());
    const db = client.db();
    const access_key = randomBytes(32).toString('hex');
    const env = {TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('hex'), ADMIN_ACCESS_KEY: access_key,
        SESSION_COOKIE_PREFIX: 'test'};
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
    async function request(path, body, cookie = '') {
        const response = await fetch(origin + '/api/admin/' + path, {
            headers: {'Content-Type': 'application/json', cookie}, method: body ? 'POST' : 'GET',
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
    const login = (proof, code) => request('login', {challenge: proof.challenge, code});
    const access = async cookie => (await request('overview', undefined, cookie)).status;
    const legacy = randomBytes(32).toString('base64url');
    await db.collection('admin_sessions').insertOne({_id: hash(access_key + ':' + legacy), expires_at: new Date(Date.now() + 3600000)});
    assert.equal(await access('test_admin=' + legacy), 401);
    assert.equal((await request('login', {access_key})).status, 401);
    assert.equal((await request('challenge', {access_key: 'incorrect'})).status, 401);

    t.mock.timers.enable({apis: ['Date'], now: Date.now() + 60_000});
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
    assert.equal((await login(enrollment, Number(code))).status, 401);
    assert.equal((await db.collection('admin_totp').findOne({_id: 'admin'})).cipher, undefined);

    const signedIn = await login(enrollment, code);
    assert.equal(signedIn.status, 200);
    assert.match(signedIn.header, /HttpOnly/);
    assert.match(signedIn.header, /Secure/);
    assert.match(signedIn.header, /SameSite=Strict/);
    assert.equal(await access(signedIn.cookie), 200);
    assert.equal(JSON.stringify(await db.collection('admin_totp').findOne({})).includes(secret), false);
    assert.equal((await login(competing, codeFor(competing.setup.secret))).status, 401);
    assert.equal((await login(enrollment, code)).status, 401);
    const first = await begin();
    assert.equal(first.setup, undefined);
    assert.equal((await login(first, code)).status, 401);
    assert.equal((await login(first, codeFor(secret, Date.now() - 3 * step))).status, 401);

    t.mock.timers.tick(step);
    const second = await begin();
    const next = codeFor(secret);
    const results = await Promise.all([login(first, next), login(second, next)]);
    assert.deepEqual(results.map(item => item.status).sort(), [200, 401]);
    await request('logout', {}, signedIn.cookie);
    assert.equal(await access(signedIn.cookie), 401);

    const expired = await begin();
    t.mock.timers.tick(301_000);
    assert.equal((await login(expired, codeFor(secret))).result.code, 'admin_challenge_expired');
    const limited = await begin();
    for (let i = 0; i < 5; i++) assert.equal((await login(limited, 'bad')).status, 401);
    assert.equal((await login(limited, codeFor(secret))).result.code, 'admin_challenge_expired');
    const beforeReset = await begin();
    await promisify(execFile)(process.execPath, ['api/reset-admin-totp.mjs', '--confirm'],
        {env: {...process.env, MONGODB_URI: uri.toString()}});
    assert.equal(await access(results.find(r => r.status === 200).cookie), 401);
    assert.equal((await login(beforeReset, codeFor(secret))).status, 401);
    const fresh = await begin();
    assert.ok(fresh.setup.secret !== secret);
    const recovered = await login(fresh, codeFor(fresh.setup.secret));
    assert.equal(recovered.status, 200);
    assert.equal(await access(recovered.cookie), 200);
    t.mock.timers.tick(8 * 60 * 60 * 1000 + 1000);
    assert.equal(await access(recovered.cookie), 401);

    // A new first-factor challenge must not reset the shared code budget.
    for (let i = 0; i < 2; i++) {
        const proof = await begin();
        for (let j = 0; j < 5; j++) assert.equal((await login(proof, 'bad')).status, 401);
    }
    assert.equal((await login(await begin(), codeFor(fresh.setup.secret))).status, 429);
    t.mock.timers.tick(301_000);
    const previousStep = codeFor(fresh.setup.secret, Date.now() - step);
    assert.equal((await login(await begin(), previousStep)).status, 200);
    assert.equal((await login(await begin(), previousStep)).status, 401);
});
