import {randomBytes, scrypt, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {clientIp, normalizeIp} from './client-ip.mjs';
import {HttpError, badInput} from './errors.mjs';
import {hash} from './maimemo.mjs';
import {consumeRegistrationAllowance, rollbackInviteConsumption} from './site-settings.mjs';

const deriveKey = promisify(scrypt);
const scryptOptions = {N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024};
const dummySalt = randomBytes(16);
const dummyKey = Buffer.alloc(32);
const rateWindow = 15 * 60 * 1000;
const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

async function passwordMatches(user, password) {
    const salt = user ? Buffer.from(user.password_salt, 'hex') : dummySalt;
    const expected = user ? Buffer.from(user.password_hash, 'hex') : dummyKey;
    const key = await deriveKey(password, salt, 32, scryptOptions);
    return timingSafeEqual(key, expected) && Boolean(user);
}

function credentials(body, creating) {
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !emailPattern.test(email)) throw badInput('请输入有效的邮箱地址。');
    const password = body?.password;
    if (typeof password !== 'string' || password.length < (creating ? 12 : 1) || password.length > 128) {
        throw badInput(creating ? '密码须为 12–128 个字符。' : '请输入密码。');
    }
    return {email, password};
}

export async function rotatePassword(db, user, password) {
    credentials({email: user.email, password}, true);
    const users = db.collection('users');
    const salt = randomBytes(16);
    const key = await deriveKey(password, salt, 32, scryptOptions);
    // Only one change based on the same verified password can win.
    const result = await users.updateOne({
        _id: user._id, password_hash: user.password_hash, disabled_at: null
    }, {
        $set: {password_salt: salt.toString('hex'), password_hash: key.toString('hex'), last_active_at: new Date()},
        $inc: {credential_version: 1}
    });
    if (!result.matchedCount) {
        throw new HttpError(409, 'credentials_changed', '账号信息已变更，请重新登录。');
    }
    const version = (user.credential_version ?? 0) + 1;
    const older = {user_id: user._id, $or: [
        {credential_version: {$exists: false}}, {credential_version: {$lt: version}}
    ]};
    await Promise.all([
        db.collection('sessions').deleteMany(older),
        db.collection('password_reset_tokens').deleteMany(older)
    ]);
    return version;
}

export function registerEmailAuth(app, db, origin, {current, legacyHistory, setSession, newAccountId}) {
    const users = db.collection('users');
    const limits = db.collection('email_auth_rates');

    async function reserve(key, max) {
        const window = Math.floor(Date.now() / rateWindow);
        const _id = hash(JSON.stringify([key, window]));
        const {count} = await limits.findOneAndUpdate({_id}, {
            $inc: {count: 1},
            $setOnInsert: {expires_at: new Date((window + 1) * rateWindow)}
        }, {upsert: true, returnDocument: 'after'});
        if (count > max) throw new HttpError(429, 'email_auth_rate', '尝试次数过多，请稍后再试。');
    }

    async function limit(req, email, action) {
        const source = clientIp(req, origin) ?? normalizeIp(req.ip) ?? 'unknown';
        await reserve([action, source], action === 'register' ? 12 : 60);
        await reserve([action, source, email], action === 'register' ? 5 : 12);
    }

    app.post('/api/auth/email/register', async (req, res) => {
        const {email, password} = credentials(req.body, true);
        await limit(req, email, 'register');
        const session = await current(req);
        if (session?.email) throw new HttpError(409, 'email_session_active', '当前已登录邮箱账号。');
        const history = req.body.keep_history === true ? session ?? await legacyHistory(req) : null;
        if (req.body.keep_history === true && !history) {
            throw new HttpError(401, 'legacy_session_required', '旧记录凭据已失效。请刷新页面后重试。');
        }
        const upgradingSession = Boolean(session && !session.email && history);
        const allowance = upgradingSession ? null : await consumeRegistrationAllowance(db, req.body?.invite_code);

        const salt = randomBytes(16);
        const key = await deriveKey(password, salt, 32, scryptOptions);
        const userId = history?.user_id ?? newAccountId();
        const now = new Date();
        const account = {email, password_salt: salt.toString('hex'), password_hash: key.toString('hex'), last_active_at: now};
        try {
            if (history) {
                const claimed = await users.updateOne({_id: userId, email: {$exists: false}}, {
                    $set: {...account, maimemo_mode: history.mode}
                });
                if (!claimed.modifiedCount) {
                    throw new HttpError(409, 'history_already_linked', '此历史已绑定邮箱，请使用邮箱登录。');
                }
            } else {
                await users.insertOne({_id: userId, ...account, created_at: now, settings: {}});
            }
        } catch (error) {
            await rollbackInviteConsumption(db, allowance);
            if (error.code === 11000) throw new HttpError(409, 'email_in_use', '该邮箱已注册，请直接登录。');
            throw error;
        }
        await setSession(req, res, userId, 'email');
        res.status(201).json({ok: true});
    });

    app.post('/api/auth/email/login', async (req, res) => {
        const {email, password} = credentials(req.body, false);
        await limit(req, email, 'login');
        const user = await users.findOne({email}, {projection: {password_hash: 1, password_salt: 1, disabled_at: 1, credential_version: 1}});
        if (!await passwordMatches(user, password)) {
            throw new HttpError(401, 'email_credentials', '邮箱或密码不正确。');
        }
        if (user.disabled_at) {
            throw new HttpError(403, 'account_disabled', '该账号已被停用，请联系站点管理员。');
        }
        await setSession(req, res, user._id, 'email', user.credential_version ?? 0);
        res.json({ok: true});
    });

    async function replacePassword(req, res, user, password) {
        const version = await rotatePassword(db, user, password);
        await setSession(req, res, user._id, 'email', version);
        res.json({ok: true});
    }

    app.post('/api/auth/email/reset-password', async (req, res) => {
        const {email, password} = credentials({email: req.body?.email, password: req.body?.new_password}, true);
        await limit(req, email, 'reset');
        const rawToken = typeof req.body?.reset_token === 'string' ? req.body.reset_token.trim() : '';
        if (!rawToken || rawToken.length > 128) {
            throw badInput('请输入有效的一次性重置口令。');
        }
        const consumed = await db.collection('password_reset_tokens').findOneAndDelete({
            _id: hash(`reset:${rawToken}`),
            email,
            expires_at: {$gt: new Date()},
        });
        if (!consumed) {
            throw new HttpError(401, 'invalid_reset_token', '重置口令无效、已过期或已使用。');
        }
        const user = await users.findOne({_id: consumed.user_id, email});
        if (!user) throw new HttpError(404, 'user_not_found', '找不到对应邮箱账号。');
        if (user.disabled_at) {
            throw new HttpError(403, 'account_disabled', '该账号已被停用，请联系站点管理员。');
        }
        if ((consumed.credential_version ?? 0) !== (user.credential_version ?? 0)) {
            throw new HttpError(401, 'invalid_reset_token', '重置口令已失效。');
        }
        await replacePassword(req, res, user, password);
    });

    app.post('/api/account/password', async (req, res) => {
        const session = await current(req);
        if (!session?.email) throw new HttpError(401, 'email_required', '请先登录邮箱账号。');
        const currentPassword = req.body?.current_password;
        if (typeof currentPassword !== 'string' || currentPassword.length < 1 || currentPassword.length > 128) {
            throw badInput('请输入当前密码。');
        }
        const newPassword = req.body?.new_password;
        if (typeof newPassword !== 'string' || newPassword.length < 12 || newPassword.length > 128) {
            throw badInput('新密码须为 12–128 个字符。');
        }
        await limit(req, session.email, 'change_password');
        const user = await users.findOne({_id: session.user_id, email: session.email}, {
            projection: {email: 1, password_hash: 1, password_salt: 1, disabled_at: 1, credential_version: 1}
        });
        if (!await passwordMatches(user, currentPassword)) {
            throw new HttpError(401, 'invalid_current_password', '当前密码不正确。');
        }
        if (user.disabled_at) {
            throw new HttpError(403, 'account_disabled', '该账号已被停用，请联系站点管理员。');
        }
        if (newPassword === currentPassword) {
            throw badInput('新密码不能与当前密码相同。');
        }
        if ((session.credential_version ?? 0) !== (user.credential_version ?? 0)) {
            throw new HttpError(409, 'credentials_changed', '账号信息已变更，请重新登录。');
        }
        await replacePassword(req, res, user, newPassword);
    });
}
