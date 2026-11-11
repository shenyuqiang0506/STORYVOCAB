import {createCipheriv, createDecipheriv, randomBytes} from 'node:crypto';
import {HttpError, badInput} from './errors.mjs';
import {hash, markjiGrammarVersion, tokenPage} from './maimemo.mjs';
import {beginOidc, finishOidc, oidcEnabled} from './oidc.mjs';
import {generationAvailability} from './stories.mjs';

const sessionAge = 30 * 24 * 60 * 60 * 1000;
const guestBrowserAge = 365 * 24 * 60 * 60 * 1000;
const stateAge = 5 * 60 * 1000;
const secret = () => randomBytes(32).toString('base64url');

export function cookie(req, name) {
    const entry = req.headers.cookie?.split(';').map(item => item.trim()).find(item => item.startsWith(`${name}=`));
    const value = entry?.slice(name.length + 1);
    return /^[\w-]{43}$/.test(value ?? '') ? value : undefined;
}

function tokenKey() {
    const hex = process.env.TOKEN_ENCRYPTION_KEY ?? '';
    if (!/^[a-f\d]{64}$/i.test(hex)) {
        throw new HttpError(503, 'token_key_required', '请在本机 .env 中配置 TOKEN_ENCRYPTION_KEY 后重启 API。');
    }
    return Buffer.from(hex, 'hex');
}

export function validateMaimemoToken(token) {
    if (typeof token !== 'string' || !/^[\x21-\x7e]{8,4096}$/.test(token)) throw badInput('请输入从墨墨官方获取的 Token。');
    return token;
}

export function encryptToken(token) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', tokenKey(), iv);
    return Buffer.concat([iv, cipher.update(token, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
}

export async function getStoredToken(db, userId, {markji = false} = {}) {
    const user = await db.collection('users').findOne({_id: userId});
    const markjiCipher = markji && user?.markji_token_cipher;
    const encrypted = markjiCipher || user?.token_cipher;
    if (!encrypted) throw new HttpError(401, 'maimemo_required', '请先连接墨墨。');
    if (!markjiCipher && user.token_expires_at && user.token_expires_at <= new Date()) {
        throw new HttpError(401, 'maimemo_credentials', '墨墨授权已过期，请重新登录。');
    }
    try {
        const data = Buffer.from(encrypted, 'base64');
        const decipher = createDecipheriv('aes-256-gcm', tokenKey(), data.subarray(0, 12));
        decipher.setAuthTag(data.subarray(-16));
        return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString('utf8');
    } catch {
        throw new HttpError(503, 'maimemo_credentials', '无法读取保存的凭证。请检查本机加密密钥后重新连接墨墨。');
    }
}

export function registerAuth(app, db, study, origin) {
    const cookiePrefix = process.env.SESSION_COOKIE_PREFIX || 'sv';
    const sessionCookie = `${cookiePrefix}_session`;
    const browserCookie = `${cookiePrefix}_browser`;
    const guestCookie = `${cookiePrefix}_guest`;
    const sessions = db.collection('sessions');
    const guestBrowsers = db.collection('guest_browsers');
    const transactions = db.collection('auth_transactions');
    const users = db.collection('users');
    const options = {httpOnly: true, sameSite: 'lax', secure: origin.protocol === 'https:', path: '/'};

    async function current(req) {
        const value = cookie(req, sessionCookie);
        if (!value) return null;
        return sessions.findOne({_id: hash(value), expires_at: {$gt: new Date()}});
    }

    async function rememberedGuest(req) {
        const value = cookie(req, guestCookie);
        const record = value && await guestBrowsers.findOne({_id: hash(value), expires_at: {$gt: new Date()}});
        return record ? {value, userId: record.user_id} : null;
    }

    async function rememberGuest(res, userId, previous) {
        const value = previous?.userId === userId ? previous.value : secret();
        await guestBrowsers.updateOne({_id: hash(value)}, {
            $set: {user_id: userId, expires_at: new Date(Date.now() + guestBrowserAge)}
        }, {upsert: true});
        res.cookie(guestCookie, value, {...options, maxAge: guestBrowserAge});
    }

    async function setSession(req, res, userId, mode) {
        const previous = cookie(req, sessionCookie);
        const sessionId = secret();
        await users.updateOne({_id: userId}, {$setOnInsert: {created_at: new Date(), settings: {}}}, {upsert: true});
        await sessions.insertOne({
            _id: hash(sessionId),
            user_id: userId,
            mode,
            expires_at: new Date(Date.now() + sessionAge)
        });
        if (previous) await sessions.deleteOne({_id: hash(previous)});
        res.cookie(sessionCookie, sessionId, {...options, maxAge: sessionAge});
    }

    app.get('/api/auth/session', async (req, res) => {
        const session = await current(req);
        const guest = !session || session.mode === 'guest' ? await rememberedGuest(req) : null;
        if (session?.mode === 'guest') await rememberGuest(res, session.user_id, guest);
        const canAuthorize = session?.mode === 'token' || session?.mode === 'oidc';
        res.json({
            mode: session?.mode ?? null,
            can_resume_guest: !session && Boolean(guest),
            auth_mode: oidcEnabled() ? 'oidc' : 'fixture',
            token_page: tokenPage,
            env_token: Boolean(process.env.MAIMEMO_TOKEN),
            can_browse_cards: canAuthorize,
            can_write: canAuthorize && markjiGrammarVersion() !== null,
            generation: generationAvailability()
        });
    });

    app.post('/api/auth/guest', async (req, res) => {
        const session = await current(req);
        if (!session || session.mode === 'guest') {
            const previous = await rememberedGuest(req);
            const userId = session?.user_id ?? previous?.userId ?? `guest:${secret()}`;
            if (!session) await setSession(req, res, userId, 'guest');
            await rememberGuest(res, userId, previous);
        }
        res.json({ok: true});
    });

    app.get('/api/auth/maimemo/start', async (req, res) => {
        const browser = cookie(req, browserCookie) ?? secret();
        const state = secret();
        const mode = oidcEnabled() ? 'oidc' : 'fixture';
        let redirect = `/login/mock?state=${state}`;
        const transaction = {
            _id: hash(state),
            browser: hash(browser),
            mode,
            expires_at: new Date(Date.now() + stateAge)
        };
        if (mode === 'oidc') {
            try {
                tokenKey();
                const result = await beginOidc(origin, state);
                redirect = result.redirect;
                Object.assign(transaction, {nonce: result.nonce, verifier: result.verifier});
            } catch {
                return res.redirect('/?auth=exchange');
            }
        }
        await transactions.insertOne(transaction);
        res.cookie(browserCookie, browser, {...options, maxAge: sessionAge});
        res.redirect(redirect);
    });

    app.get('/api/auth/maimemo/callback', async (req, res) => {
        const browser = cookie(req, browserCookie);
        const {state, code, error} = req.query;
        if (!browser || typeof state !== 'string' || !/^[\w-]{43}$/.test(state)) return res.redirect('/?auth=invalid');
        const transaction = await transactions.findOneAndDelete({
            _id: hash(state),
            browser: hash(browser),
            expires_at: {$gt: new Date()}
        });
        if (!transaction) return res.redirect('/?auth=invalid');
        if (error === 'access_denied') return res.redirect('/?auth=cancelled');
        if (transaction.mode === 'oidc') {
            try {
                const result = await finishOidc(new URL(req.originalUrl, origin), state, transaction);
                const userId = `oidc:${hash(JSON.stringify([result.issuer, result.sub]))}`;
                await users.updateOne({_id: userId}, {
                    $set: {
                        issuer: result.issuer,
                        sub: result.sub,
                        token_cipher: encryptToken(result.token),
                        token_expires_at: result.expires_at,
                        token_scopes: result.scope ?? null
                    },
                    $setOnInsert: {created_at: new Date(), settings: {}}
                }, {upsert: true});
                await setSession(req, res, userId, 'oidc');
            } catch {
                return res.redirect('/?auth=exchange');
            }
        } else {
            if (code !== 'fixture') return res.redirect('/?auth=exchange');
            await setSession(req, res, `fixture:${hash(browser)}`, 'fixture');
        }
        res.redirect('/study/today');
    });

    app.post('/api/auth/maimemo/token', async (req, res) => {
        const token = validateMaimemoToken(req.body?.token ?? process.env.MAIMEMO_TOKEN);
        const encrypted = encryptToken(token);
        const userId = `token:${hash(token)}`;
        await study.sync(userId, 'token', token);
        await users.updateOne({_id: userId}, {
            $set: {token_cipher: encrypted},
            $setOnInsert: {created_at: new Date(), settings: {}}
        }, {upsert: true});
        await setSession(req, res, userId, 'token');
        res.json({ok: true});
    });

    app.post('/api/auth/logout', async (req, res) => {
        const currentSession = await current(req);
        if (currentSession?.mode === 'guest') {
            await rememberGuest(res, currentSession.user_id, await rememberedGuest(req));
        }
        const session = cookie(req, sessionCookie);
        if (session) await sessions.deleteOne({_id: hash(session)});
        res.clearCookie(sessionCookie, options);
        res.json({ok: true});
    });

    return async (req, res, next) => {
        const session = await current(req);
        if (!session) throw new HttpError(401, 'session_required', '请先登录或进入访客模式。');
        req.session = session;
        next();
    };
}
