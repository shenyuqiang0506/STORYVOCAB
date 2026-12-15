import {randomBytes, randomUUID} from 'node:crypto';
import {Secret, TOTP} from 'otpauth';
import QRCode from 'qrcode';
import {decryptToken, encryptToken} from './auth.mjs';
import {HttpError} from './errors.mjs';
import {hash} from './maimemo.mjs';

const lifetime = 5 * 60 * 1000;
const period = 30;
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

    async function begin() {
        const {version, cipher} = await factors.findOneAndUpdate(
            {_id: 'admin'}, {$setOnInsert: {version: randomUUID()}}, {upsert: true, returnDocument: 'after'}
        );
        const challenge = randomBytes(32).toString('base64url');
        const record = {_id: challengeId(challenge), version, expires_at: new Date(Date.now() + lifetime), attempts: 0};
        let setup;
        if (cipher === undefined) {
            // Each pending enrollment has its own seed. Only a verified one can become active.
            const totp = new TOTP({
                issuer: 'StoryVocab', label: `admin@${hostname}`, secret: new Secret({size: 20}),
                algorithm: 'SHA1', digits: 6, period,
            });
            const secret = totp.secret.base32;
            record.pending_cipher = encryptToken(secret, `admin-totp:${version}`);
            const qr = await QRCode.toDataURL(totp.toString(), {width: 288, margin: 4});
            setup = {secret, qr};
        }
        await challenges.insertOne(record);
        return {challenge, setup, expires_in: lifetime / 1000};
    }

    async function verify({challenge, code} = {}) {
        if (typeof challenge !== 'string' || !/^[\w-]{43}$/.test(challenge)) throw expired();
        const _id = challengeId(challenge);
        const pending = await challenges.findOneAndUpdate(
            {_id, expires_at: {$gt: new Date()}, attempts: {$lt: 5}}, {$inc: {attempts: 1}},
            {returnDocument: 'after'}
        );
        if (!pending) throw expired();
        // The second-factor budget is shared across challenges, even from different clients.
        await limitAdminAttempts(db, 'admin-otp', 10);
        if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw invalid();

        const {version, pending_cipher} = pending;
        const factor = await factors.findOne({_id: 'admin', version});
        if (!factor || Boolean(pending_cipher) !== (factor.cipher === undefined)) throw expired();
        const cipher = pending_cipher ?? factor.cipher;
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

        const consumed = await challenges.deleteOne({_id, expires_at: {$gt: new Date()}});
        if (!consumed.deletedCount) throw expired();
        // Compare and set in MongoDB so two browsers cannot enroll twice or reuse a time step.
        const result = pending_cipher
            ? await factors.updateOne({_id: 'admin', version, cipher: {$exists: false}},
                {$set: {cipher, counter, enrolled_at: new Date()}})
            : await factors.updateOne({_id: 'admin', version, counter: {$lt: counter}}, {$set: {counter}});
        if (!result.modifiedCount) throw expired();
        return version;
    }

    return {begin, verify};
}
