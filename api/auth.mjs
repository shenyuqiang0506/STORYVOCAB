import {createCipheriv, createDecipheriv, randomBytes} from 'node:crypto';
import {registerEmailAuth} from './email-auth.mjs';
import {HttpError, badInput} from './errors.mjs';
import {hash, markjiGrammarVersion, readToday, tokenPage} from './maimemo.mjs';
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

export function encryptToken(token, context = '') {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', tokenKey(), iv);
    if (context) cipher.setAAD(Buffer.from(context));
    return Buffer.concat([iv, cipher.update(token, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
}

export function decryptToken(encrypted, context = '') {
    const data = Buffer.from(encrypted, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', tokenKey(), data.subarray(0, 12));
    if (context) decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(data.subarray(-16));
    return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString('utf8');
}

export async function getStoredToken(db, userId, {markji = false} = {}) {
    const user = await db.collection('users').findOne({_id: userId});
    if (markji && user?.markji_disconnected) {
        throw new HttpError(401, 'markji_required', '请重新连接墨墨记忆卡。');
    }
    const markjiCipher = markji && user?.markji_token_cipher;
    const encrypted = markjiCipher || user?.token_cipher;
    if (!encrypted) throw new HttpError(401, 'maimemo_required', '请先连接墨墨。');
    if (!markjiCipher && user.token_expires_at && user.token_expires_at <= new Date()) {
        throw new HttpError(401, 'maimemo_credentials', '墨墨授权已过期，请在账号页重新连接墨墨。');
    }
    try {
        return decryptToken(encrypted);
    } catch {
        throw new HttpError(503, 'maimemo_credentials', '无法读取保存的凭证。请检查本机加密密钥后重新连接墨墨。');
    }
}

export function registerAuth(app, db, origin) {
    const cookiePrefix = process.env.SESSION_COOKIE_PREFIX || 'sv';
    const sessionCookie = `${cookiePrefix}_session`;
    const browserCookie = `${cookiePrefix}_browser`;
    const guestCookie = `${cookiePrefix}_guest`;
    const sessions = db.collection('sessions');
    const guestBrowsers = db.collection('guest_browsers');
    const transactions = db.collection('auth_transactions');
    const users = db.collection('users');
    const options = {httpOnly: true, sameSite: 'lax', secure: origin.protocol === 'https:', path: '/'};
    const localToken = origin.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(origin.hostname)
        ? process.env.MAIMEMO_TOKEN || undefined : undefined;

    async function current(req) {
        const value = cookie(req, sessionCookie);
        if (!value) return null;
        const session = await sessions.findOne({_id: hash(value), expires_at: {$gt: new Date()}});
        if (!session) return null;
        const user = await users.findOne({_id: session.user_id}, {projection: {
            email: 1, maimemo_mode: 1, history_version: 1, maimemo_revision: 1, markji_revision: 1,
            markji_token_cipher: 1, markji_disconnected: 1
        }});
        const email = user?.email ?? null;
        if (Boolean(email) !== (session.mode === 'email')) return null;
        return {
            ...session, email, login_mode: session.mode,
            history_version: user?.history_version ?? 0,
            maimemo_revision: user?.maimemo_revision,
            markji_revision: user?.markji_revision,
            has_markji_token: Boolean(user?.markji_token_cipher),
            markji_disconnected: Boolean(user?.markji_disconnected),
            mode: email ? user.maimemo_mode ?? 'guest' : session.mode
        };
    }

    async function rememberedGuest(req) {
        const value = cookie(req, guestCookie);
        const record = value && await guestBrowsers.findOne({_id: hash(value), expires_at: {$gt: new Date()}});
        if (!record) return null;
        const claimed = await users.findOne({_id: record.user_id, email: {$exists: true}}, {projection: {_id: 1}});
        return claimed ? null : {value, userId: record.user_id};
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

    async function authorize(req, _res, next) {
        const session = await current(req);
        if (!session) throw new HttpError(401, 'session_required', '请先登录或进入访客模式。');
        req.session = session;
        next();
    }

    registerEmailAuth(app, db, origin, {current, setSession, newAccountId: () => `email:${secret()}`});

    app.get('/api/auth/session', async (req, res) => {
        const session = await current(req);
        const guest = !session || session.login_mode === 'guest' ? await rememberedGuest(req) : null;
        if (session?.login_mode === 'guest') await rememberGuest(res, session.user_id, guest);
        const canAuthorize = session?.mode === 'token' || session?.mode === 'oidc';
        res.json({
            mode: session?.mode ?? null,
            email: session?.email ?? null,
            can_resume_guest: !session && Boolean(guest),
            auth_mode: oidcEnabled() ? 'oidc' : 'fixture',
            token_page: tokenPage,
            env_token: Boolean(localToken),
            can_disconnect_markji: Boolean(session?.has_markji_token || (canAuthorize && !session?.markji_disconnected)),
            can_browse_cards: canAuthorize || Boolean(session?.email),
            can_write: (canAuthorize || Boolean(session?.email)) && markjiGrammarVersion() !== null,
            generation: generationAvailability()
        });
    });

    app.post('/api/auth/guest', async (req, res) => {
        const session = await current(req);
        if (!session || session.login_mode === 'guest') {
            const previous = await rememberedGuest(req);
            const userId = session?.user_id ?? previous?.userId ?? `guest:${secret()}`;
            if (!session) await setSession(req, res, userId, 'guest');
            await rememberGuest(res, userId, previous);
        }
        res.json({ok: true});
    });

    app.get('/api/auth/maimemo/start', async (req, res) => {
        const session = await current(req);
        const browser = cookie(req, browserCookie) ?? secret();
        const state = secret();
        const mode = oidcEnabled() ? 'oidc' : 'fixture';
        if (mode === 'fixture' && session?.email && ['token', 'oidc'].includes(session.mode)) {
            return res.redirect('/account');
        }
        let redirect = `/login/mock?state=${state}`;
        const transaction = {
            _id: hash(state),
            browser: hash(browser),
            mode,
            account_id: session?.email ? session.user_id : null,
            maimemo_revision: session?.maimemo_revision ?? null,
            expires_at: new Date(Date.now() + stateAge)
        };
        if (mode === 'oidc') {
            try {
                tokenKey();
                const result = await beginOidc(origin, state);
                redirect = result.redirect;
                Object.assign(transaction, {nonce: result.nonce, verifier: result.verifier});
            } catch {
                return res.redirect(`${session?.email ? '/account' : '/login'}?auth=exchange`);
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
        const session = await current(req);
        const accountId = session?.email ? session.user_id : null;
        if ((transaction.account_id ?? null) !== accountId) return res.redirect('/?auth=invalid');
        const returnTo = accountId ? '/account' : '/login';
        if (error === 'access_denied') return res.redirect(`${returnTo}?auth=cancelled`);
        if (transaction.mode === 'oidc') {
            try {
                const result = await finishOidc(new URL(req.originalUrl, origin), state, transaction);
                const userId = accountId ?? `oidc:${hash(JSON.stringify([result.issuer, result.sub]))}`;
                const target = accountId ? {
                    _id: userId, email: session.email, maimemo_revision: transaction.maimemo_revision ?? null
                } : {_id: userId, email: {$exists: false}};
                if (!await users.findOne(target, {projection: {_id: 1}})) {
                    return res.redirect(`${returnTo}?auth=${accountId ? 'invalid' : 'email_required'}`);
                }
                // Keep the previous connection unless the new grant can actually read study data.
                try {
                    await readToday(result.token, 'oidc');
                } catch (error) {
                    if (error instanceof HttpError && [401, 403].includes(error.status)) {
                        return res.redirect(`${returnTo}?auth=study_scope`);
                    }
                    throw error;
                }
                const updated = await users.updateOne(target, {
                    $set: {
                        issuer: result.issuer,
                        sub: result.sub,
                        maimemo_mode: 'oidc',
                        token_cipher: encryptToken(result.token),
                        token_expires_at: result.expires_at,
                        token_scopes: result.scope ?? null
                    }
                });
                if (!updated.matchedCount) return res.redirect(`${returnTo}?auth=invalid`);
                if (!accountId) await setSession(req, res, userId, 'oidc');
            } catch {
                return res.redirect(`${returnTo}?auth=exchange`);
            }
        } else {
            if (code !== 'fixture') return res.redirect(`${returnTo}?auth=exchange`);
            if (accountId) {
                await users.updateOne({
                    _id: accountId, maimemo_mode: {$nin: ['token', 'oidc']}, maimemo_revision: transaction.maimemo_revision ?? null
                }, {
                    $set: {maimemo_mode: 'fixture'}
                });
            } else {
                const userId = `fixture:${hash(browser)}`;
                const claimed = await users.findOne({_id: userId, email: {$exists: true}}, {projection: {_id: 1}});
                if (claimed) return res.redirect('/login?auth=email_required');
                await setSession(req, res, userId, 'fixture');
            }
        }
        res.redirect('/study/today');
    });

    app.post('/api/auth/maimemo/token', async (req, res) => {
        if ((await current(req))?.email) {
            throw new HttpError(409, 'email_session_active', '请在账号页更换墨墨 Token。');
        }
        const token = validateMaimemoToken(req.body?.token);
        const userId = `token:${hash(token)}`;
        const legacy = {_id: userId, email: {$exists: false}};
        const requireEmail = () => new HttpError(401, 'email_required', '此 Token 无可恢复的旧会话。请用邮箱登录后连接墨墨。');
        if (!await users.findOne(legacy, {projection: {_id: 1}})) throw requireEmail();
        const token_cipher = encryptToken(token);
        await readToday(token, 'token');
        if (!(await users.updateOne(legacy, {$set: {token_cipher}})).matchedCount) throw requireEmail();
        await setSession(req, res, userId, 'token');
        res.json({ok: true});
    });

    app.post('/api/account/maimemo/token', authorize, async (req, res) => {
        const {user_id, email} = req.session;
        if (!email) throw new HttpError(401, 'email_required', '请先登录或绑定邮箱。');
        const token = validateMaimemoToken(req.body?.token ?? localToken);
        const token_cipher = encryptToken(token);
        await readToday(token, 'token');
        const updated = await users.updateOne({_id: user_id, email, maimemo_revision: req.session.maimemo_revision ?? null}, {
            $set: {token_cipher, maimemo_mode: 'token'},
            $unset: {token_expires_at: '', token_scopes: '', issuer: '', sub: ''}
        });
        if (!updated.matchedCount) throw new HttpError(409, 'connection_changed', '墨墨连接已变更，请重新提交。');
        res.json({ok: true});
    });

    app.post('/api/auth/logout', async (req, res) => {
        const currentSession = await current(req);
        if (currentSession?.login_mode === 'guest') {
            await rememberGuest(res, currentSession.user_id, await rememberedGuest(req));
        }
        const session = cookie(req, sessionCookie);
        if (session) await sessions.deleteOne({_id: hash(session)});
        res.clearCookie(sessionCookie, options);
        res.json({ok: true});
    });

    return authorize;
}
