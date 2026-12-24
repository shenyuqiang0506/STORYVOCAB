import {createCipheriv, createDecipheriv, randomBytes} from 'node:crypto';
import {loadModels} from './ai-settings.mjs';
import {clientIp} from './client-ip.mjs';
import {registerEmailAuth} from './email-auth.mjs';
import {HttpError, badInput} from './errors.mjs';
import {hash, readToday, tokenPage} from './maimemo.mjs';
import {beginOidc, finishOidc, oidcEnabled} from './oidc.mjs';
import {getSiteSettings} from './site-settings.mjs';
import {generationAvailability} from './stories.mjs';

const sessionAge = 30 * 24 * 60 * 60 * 1000;
const stateAge = 5 * 60 * 1000;
const secret = () => randomBytes(32).toString('base64url');

// Historical guest/fixture cookies can only be used when claiming history.
export function validSessionModes(user) {
    if (!user || user.disabled_at) return [];
    return user.email ? ['email'] : ['token', 'oidc'];
}

export function cookie(req, name) {
    const entry = req.headers.cookie?.split(';').map(item => item.trim()).find(item => item.startsWith(`${name}=`));
    const value = entry?.slice(name.length + 1);
    return /^[\w-]{43}$/.test(value ?? '') ? value : undefined;
}

function tokenKey() {
    const hex = process.env.TOKEN_ENCRYPTION_KEY ?? '';
    if (!/^[a-f\d]{64}$/i.test(hex)) {
        throw new HttpError(503, 'token_key_required', '暂时无法完成验证，请联系管理员。');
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

export async function getStoredToken(db, userId) {
    const user = await db.collection('users').findOne({_id: userId});
    const encrypted = user?.token_cipher;
    if (!encrypted) throw new HttpError(401, 'maimemo_required', '请先连接墨墨。');
    if (user.token_expires_at && user.token_expires_at <= new Date()) {
        throw new HttpError(401, 'maimemo_credentials', '墨墨授权已过期，请在账号页重新连接墨墨。');
    }
    try {
        return decryptToken(encrypted);
    } catch {
        throw new HttpError(503, 'maimemo_credentials', '暂时无法使用已保存的墨墨授权，请联系管理员。');
    }
}

export function registerAuth(app, db, origin) {
    const cookiePrefix = process.env.SESSION_COOKIE_PREFIX || 'sv';
    const sessionCookie = `${cookiePrefix}_session`;
    const browserCookie = `${cookiePrefix}_browser`;
    const guestCookie = `${cookiePrefix}_guest`;
    const sessions = db.collection('sessions');
    const transactions = db.collection('auth_transactions');
    const users = db.collection('users');
    const options = {httpOnly: true, sameSite: 'lax', secure: origin.protocol === 'https:', path: '/'};
    const localToken = origin.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(origin.hostname)
        ? process.env.MAIMEMO_TOKEN || undefined : undefined;

    // This is a public fingerprint, never a bearer credential. A second tab may
    // have replaced the cookie since the first tab rendered its account page.
    const sessionTag = id => hash('client-session:' + id);
    function checkSessionTag(req, id) {
        const expected = req.get('X-StoryVocab-Session');
        if ((expected !== undefined || /^\/api\/(account|study\/writes)\//i.test(req.path)) && expected !== sessionTag(id)) {
            throw new HttpError(409, 'session_changed', '登录状态已变更，请刷新页面后重试。');
        }
    }

    async function current(req) {
        const value = cookie(req, sessionCookie);
        if (!value) return null;
        const session = await sessions.findOne({_id: hash(value), expires_at: {$gt: new Date()}});
        if (!session) return null;
        checkSessionTag(req, session._id);
        const user = await users.findOne({_id: session.user_id}, {projection: {
            email: 1, maimemo_mode: 1, history_version: 1, maimemo_revision: 1, disabled_at: 1,
            last_active_at: 1, last_active_ip: 1, credential_version: 1, study_goal: 1, goal_version: 1,
        }});
        if (!validSessionModes(user).includes(session.mode) ||
            (session.credential_version ?? 0) !== (user.credential_version ?? 0)) return null;
        const ip = clientIp(req, origin);
        const now = new Date();
        // Keep reads such as generation polling from writing on every request.
        if (ip !== user.last_active_ip || req.method === 'POST' || !user.last_active_at ||
            now.getTime() - user.last_active_at.getTime() >= 60_000) {
            await users.updateOne({_id: session.user_id}, {
                $set: {last_active_at: now, last_active_ip: ip}
            }).catch(() => {});
        }
        const email = user.email ?? null;
        return {
            ...session, email, study_goal: user.study_goal ?? null, goal_version: user.goal_version ?? 0,
            history_version: user?.history_version ?? 0,
            maimemo_revision: user?.maimemo_revision,
            mode: email ? user.maimemo_mode ?? 'email' : session.mode
        };
    }

    // Old browser credentials can only attach history during email registration.
    // They never authorize a request or create a new anonymous session.
    async function legacyHistory(req) {
        const value = cookie(req, sessionCookie);
        const previous = value && await sessions.findOne({
            _id: hash(value), mode: {$in: ['guest', 'fixture']}, expires_at: {$gt: new Date()}
        });
        const remembered = cookie(req, guestCookie);
        const record = !previous && remembered && await db.collection('guest_browsers').findOne({
            _id: hash(remembered), expires_at: {$gt: new Date()}
        });
        const browser = cookie(req, browserCookie);
        const user_id = previous?.user_id ?? record?.user_id ?? (browser && `fixture:${hash(browser)}`);
        if (!user_id) return null;
        const user = await users.findOne({_id: user_id, email: {$exists: false}}, {projection: {_id: 1}});
        return user ? {user_id, mode: user_id.startsWith('fixture:') ? 'fixture' : null} : null;
    }

    async function setSession(req, res, userId, mode, version = 0) {
        const previous = cookie(req, sessionCookie);
        const sessionId = secret();
        const now = new Date();
        await users.updateOne({_id: userId}, {
            $set: {last_active_at: now, last_active_ip: clientIp(req, origin)},
            $setOnInsert: {created_at: now, settings: {}}
        }, {upsert: mode !== 'email'});
        await sessions.insertOne({
            _id: hash(sessionId),
            user_id: userId,
            credential_version: version,
            mode,
            expires_at: new Date(Date.now() + sessionAge)
        });
        if (mode === 'email') {
            const user = await users.findOne({_id: userId}, {projection: {credential_version: 1, disabled_at: 1}});
            if (!user || user.disabled_at || (user.credential_version ?? 0) !== version) {
                await sessions.deleteOne({_id: hash(sessionId)});
                throw new HttpError(409, 'credentials_changed', '账号信息已变更，请重新登录。');
            }
        }
        if (previous) await sessions.deleteOne({_id: hash(previous)});
        res.cookie(sessionCookie, sessionId, {...options, maxAge: sessionAge});
    }

    async function authorize(req, _res, next) {
        const session = await current(req);
        if (!session) throw new HttpError(401, 'session_required', '请先登录。');
        req.session = session;
        next();
    }

    registerEmailAuth(app, db, origin, {current, legacyHistory, setSession, newAccountId: () => `email:${secret()}`});

    app.get('/api/auth/session', async (req, res) => {
        const [session, site, models] = await Promise.all([current(req), getSiteSettings(db), loadModels(db)]);
        res.json({
            mode: session?.mode ?? null,
            study_goal: session?.study_goal ?? null,
            goal_version: session?.goal_version ?? 0,
            session_tag: session ? sessionTag(session._id) : null,
            email: session?.email ?? null,
            can_keep_history: !session && Boolean(await legacyHistory(req)),
            auth_mode: oidcEnabled() ? 'oidc' : 'fixture',
            token_page: tokenPage,
            env_token: Boolean(localToken),
            registration_mode: site.registration_mode,
            announcement: site.announcement || null,
            generation: site.ai_paused ? {mode: 'unavailable', paused: true} : generationAvailability(models)
        });
    });

    app.get('/api/auth/maimemo/start', async (req, res) => {
        const session = await current(req);
        const browser = cookie(req, browserCookie) ?? secret();
        const state = secret();
        const mode = oidcEnabled() ? 'oidc' : 'fixture';
        if (mode === 'fixture' && !session?.email) return res.redirect('/login?auth=email_required');
        if (mode === 'fixture' && ['token', 'oidc'].includes(session.mode)) {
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
            if (!accountId) return res.redirect('/login?auth=email_required');
            if (code !== 'fixture') return res.redirect(`${returnTo}?auth=exchange`);
            await users.updateOne({
                _id: accountId, maimemo_mode: {$nin: ['token', 'oidc']}, maimemo_revision: transaction.maimemo_revision ?? null
            }, {
                $set: {maimemo_mode: 'fixture'}
            });
        }
        res.redirect('/');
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
        const session = cookie(req, sessionCookie);
        if (session) checkSessionTag(req, hash(session));
        if (session) await sessions.deleteOne({_id: hash(session)});
        res.clearCookie(sessionCookie, options);
        res.json({ok: true});
    });

    return authorize;
}
