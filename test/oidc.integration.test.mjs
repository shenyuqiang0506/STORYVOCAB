import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync, randomBytes, sign} from 'node:crypto';
import test from 'node:test';
import express from 'express';
import {MongoClient} from 'mongodb';
import {registerAuth} from '../api/auth.mjs';
import {createIndexes} from '../api/database.mjs';
import {configureMaimemo} from '../api/maimemo.mjs';

const issuer = 'https://accounts.maimemo.com/oidc';
const clientId = 'storyvocab-test';
const clientSecret = 'test-client-secret';
const uri = process.env.TEST_MONGODB_URI;

test('OIDC binds the grant to the email account, keeps the old token on scope failure, and consumes callbacks once', {
    skip: !uri, timeout: 20_000
}, async t => {
    const mongo = new MongoClient(uri);
    const db = mongo.db(`storyvocab_oidc_test_${randomBytes(6).toString('hex')}`);
    const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
    const jwk = {...publicKey.export({format: 'jwk'}), kid: 'test-key', use: 'sig', alg: 'RS256'};
    const originalFetch = globalThis.fetch;
    const env = {
        MAIMEMO_OIDC_CLIENT_ID: clientId,
        MAIMEMO_OIDC_CLIENT_SECRET: clientSecret,
        MAIMEMO_OIDC_TOKEN_AUTH_METHOD: 'client_secret_basic',
        MAIMEMO_OIDC_SCOPE: 'open.memo.study',
        MAIMEMO_BASE_URL: 'https://study.example.test',
        TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('hex')
    };
    const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
    Object.assign(process.env, env);
    let server;
    t.after(async () => {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
        if (server) await new Promise(resolve => server.close(resolve));
        try {
            await db.dropDatabase();
        } finally {
            await mongo.close();
        }
    });
    let authorization;
    let exchanges = 0;
    let allowStudy = true;
    t.mock.method(globalThis, 'fetch', async (input, options) => {
        const url = String(input);
        if (url === issuer + '/.well-known/openid-configuration') {
            return Response.json({
                issuer, authorization_endpoint: issuer + '/auth', token_endpoint: issuer + '/token',
                jwks_uri: issuer + '/jwks', response_types_supported: ['code'],
                code_challenge_methods_supported: ['S256'], id_token_signing_alg_values_supported: ['RS256']
            });
        }
        if (url === issuer + '/jwks') return Response.json({keys: [jwk]});
        if (url === issuer + '/token') {
            exchanges++;
            const body = new URLSearchParams(options.body);
            assert.equal(body.get('redirect_uri'), authorization.get('redirect_uri'));
            assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),
                authorization.get('code_challenge'));
            const basic = new Headers(options.headers).get('authorization');
            assert.ok(basic?.startsWith('Basic '));
            assert.deepEqual(Buffer.from(basic.slice(6), 'base64').toString().split(':').map(decodeURIComponent),
                [clientId, clientSecret]);
            const now = Math.floor(Date.now() / 1000);
            const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
            const signed = [
                encode({alg: 'RS256', kid: jwk.kid}),
                encode({iss: issuer, sub: 'test-subject', aud: clientId, nonce: authorization.get('nonce'), iat: now, exp: now + 300})
            ].join('.');
            const id_token = signed + '.' + sign('RSA-SHA256', Buffer.from(signed), privateKey).toString('base64url');
            return Response.json({access_token: 'new-test-token', token_type: 'Bearer', id_token, expires_in: 300});
        }
        if (url.startsWith('https://study.example.test/')) {
            return allowStudy ? Response.json({data: {today_items: []}}) : new Response(null, {status: 403});
        }
        return originalFetch(input, options);
    });

    await createIndexes(db);
    configureMaimemo(db);
    const app = express();
    app.use(express.json());
    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    const origin = new URL(`http://127.0.0.1:${server.address().port}`);
    registerAuth(app, db, origin);
    const cookies = new Map();
    async function request(path, body, headers = {}) {
        const response = await originalFetch(new URL(path, origin), {
            redirect: 'manual', method: body ? 'POST' : 'GET',
            headers: {...headers, Cookie: [...cookies.values()].join('; '), 'Content-Type': 'application/json'},
            body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(4000)
        });
        for (const header of response.headers.getSetCookie()) {
            const pair = header.split(';', 1)[0];
            cookies.set(pair.slice(0, pair.indexOf('=')), pair);
        }
        return response;
    }
    const email = 'oidc-test@example.test';
    assert.equal((await request('/api/auth/email/register', {email, password: 'local-test-password'})).status, 201);
    const session = await (await request('/api/auth/session')).json();
    assert.equal((await request('/api/account/maimemo/token', {token: 'previous-test-token'},
        {'X-StoryVocab-Session': session.session_tag})).status, 200);
    const owner = await db.collection('users').findOne({email});
    async function begin() {
        const response = await request('/api/auth/maimemo/start');
        const redirect = new URL(response.headers.get('location'));
        assert.equal(redirect.origin + redirect.pathname, issuer + '/auth');
        authorization = redirect.searchParams;
        assert.equal(authorization.get('scope'), 'openid profile open.memo.study');
        return '/api/auth/maimemo/callback?state=' + authorization.get('state');
    }
    const cancelled = await begin();
    assert.equal((await request(cancelled + '&error=access_denied')).headers.get('location'), '/account?auth=cancelled');
    assert.equal(exchanges, 0);
    allowStudy = false;
    const denied = await begin();
    assert.equal((await request(denied + '&code=test')).headers.get('location'), '/account?auth=study_scope');
    assert.equal((await db.collection('users').findOne({_id: owner._id})).token_cipher, owner.token_cipher);
    allowStudy = true;
    const approved = await begin();
    assert.equal((await request(approved + '&code=test')).headers.get('location'), '/study/today');
    assert.equal((await request(approved + '&code=test')).headers.get('location'), '/?auth=invalid');
    assert.equal(exchanges, 2);
    const updated = await db.collection('users').findOne({_id: owner._id});
    assert.equal(updated.email, email);
    assert.equal(updated.maimemo_mode, 'oidc');
    assert.equal(updated.sub, 'test-subject');
    assert.notEqual(updated.token_cipher, owner.token_cipher);
});
