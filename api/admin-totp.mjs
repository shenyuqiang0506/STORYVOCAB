import {randomBytes, randomUUID} from 'node:crypto';
import {Secret, TOTP} from 'otpauth';
import QRCode from 'qrcode';
import {decryptToken, encryptToken} from './auth.mjs';
import {HttpError} from './errors.mjs';
import {hash} from './maimemo.mjs';

const lifetime = 5 * 60 * 1000;
const period = 30;
export const alreadyEnrolled = () => new HttpError(409, 'admin_already_enrolled', '已绑定验证器，请刷新页面后使用动态码登录。');
const expired = () => new HttpError(401, 'admin_challenge_expired', '验证已失效，请重新输入管理员密钥。');
const invalid = () => new HttpError(401, 'admin_code_invalid', '验证码无效或已使用，请输入新的 6 位验证码。');

export async function limitAdminAttempts(db, key, max) {
    const bucket = Math.floor(Date.now() / lifetime);
    const {count} = await db.collection('admin_auth_rates').findOneAndUpdate(
        {_id: hash(`${key}:${bucket}`)},
        {$inc: {count: 1}, $setOnInsert: {expires_at: new Date((bucket + 1) * lifetime)}},
        {upsert: true, returnDocument: 'after'}
    );
    if (count > max) throw new HttpError(429, 'admin_auth_rate', '验证次数过多，请 5 分钟后重试。');
}

export function adminTotp(db, accessKey, hostname) {
    const factors = db.collection('admin_totp');
    const challenges = db.collection('admin_challenges');
    const challengeId = value => hash(`admin-challenge:${accessKey}:${value}`);

    async function activeVersion() {
        const factor = await factors.findOne({_id: 'admin', cipher: {$exists: true}}, {projection: {version: 1}});
        return factor?.version;
    }

    async function begin() {
        const {version, cipher} = await factors.findOneAndUpdate(
            {_id: 'admin'}, {$setOnInsert: {version: randomUUID()}}, {upsert: true, returnDocument: 'after'}
        );
        if (cipher !== undefined) throw alreadyEnrolled();
        // Each pending enrollment has its own seed. Only a verified one can become active.
        const totp = new TOTP({
            issuer: 'StoryVocab', label: `admin@${hostname}`, secret: new Secret({size: 20}),
            algorithm: 'SHA1', digits: 6, period,
        });
        const secret = totp.secret.base32;
        const qr = await QRCode.toDataURL(totp.toString(), {width: 288, margin: 4});
        const challenge = randomBytes(32).toString('base64url');
        await challenges.insertOne({
            _id: challengeId(challenge), version, expires_at: new Date(Date.now() + lifetime), attempts: 0,
            pending_cipher: encryptToken(secret, `admin-totp:${version}`),
        });
        return {challenge, setup: {secret, qr}, expires_in: lifetime / 1000};
    }

    async function verify({challenge, code}, source) {
        const factor = await factors.findOne({_id: 'admin'});
        let pending;
        if (challenge !== undefined) {
            if (factor?.cipher !== undefined) throw alreadyEnrolled();
            if (!factor || typeof challenge !== 'string' || !/^[\w-]{43}$/.test(challenge)) throw expired();
            pending = await challenges.findOneAndUpdate(
                {_id: challengeId(challenge), version: factor.version, pending_cipher: {$exists: true},
                    expires_at: {$gt: new Date()}, attempts: {$lt: 5}},
                {$inc: {attempts: 1}}, {returnDocument: 'after'}
            );
            if (!pending) throw expired();
        } else if (!factor?.cipher) {
            throw new HttpError(401, 'admin_enrollment_required', '请刷新页面并先绑定验证器。');
        }
        if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw invalid();
        // Bound logins are public. Limit each source and share a second budget across all sources.
        if (!pending) await limitAdminAttempts(db, `admin-otp:${source}`, 6);
        await limitAdminAttempts(db, 'admin-otp', 10);
        const {version} = factor;
        const cipher = pending ? pending.pending_cipher : factor.cipher;
        let secret;
        try {
            secret = decryptToken(cipher, `admin-totp:${version}`);
        } catch {
            throw new HttpError(503, 'admin_totp_unavailable', '无法读取验证器配置，请检查服务器加密密钥。');
        }

        const timestamp = Date.now();
        const delta = TOTP.validate({token: code, secret, timestamp, period, digits: 6, window: 1});
        if (delta === null) throw invalid();
        const counter = TOTP.counter({timestamp, period}) + delta;
        if (counter <= factor.counter) throw invalid();

        if (pending) {
            const consumed = await challenges.deleteOne({_id: pending._id, expires_at: {$gt: new Date()}});
            if (!consumed.deletedCount) throw expired();
        }
        // Compare and set in MongoDB so two browsers cannot enroll twice or reuse a time step.
        const result = pending
            ? await factors.updateOne({_id: 'admin', version, cipher: {$exists: false}},
                {$set: {cipher, counter, enrolled_at: new Date()}})
            : await factors.updateOne({_id: 'admin', version, counter: {$lt: counter}}, {$set: {counter}});
        if (!result.modifiedCount) throw pending ? expired() : invalid();
        return version;
    }

    return {activeVersion, begin, verify};
}
