import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {connectDatabase} from './database.mjs';
import {rotatePassword} from './email-auth.mjs';
import {recordAdminAudit} from './admin-audit.mjs';
import {hash} from './maimemo.mjs';
import {HttpError} from './errors.mjs';

async function readPassword() {
    if (!process.stdin.isTTY) {
        let input = '';
        process.stdin.setEncoding('utf8');
        for await (const chunk of process.stdin) {
            input += chunk;
            if (input.length > 130) throw new Error();
        }
        return input.replace(/\r?\n$/, '');
    }
    const screen = new Writable({write(_chunk, _encoding, done) { done(); }});
    const prompt = createInterface({input: process.stdin, output: screen, terminal: true, historySize: 0});
    try {
        process.stderr.write('请输入新密码（12–128 个字符） ');
        const password = await prompt.question('');
        process.stderr.write('\n请再次输入新密码 ');
        if (password !== await prompt.question('')) throw new HttpError(400, 'mismatch', '两次密码不一致。');
        return password;
    } finally {
        prompt.close();
        process.stderr.write('\n');
    }
}

async function main() {
    if (process.argv.length !== 3 || !process.env.MONGODB_URI) {
        throw new HttpError(400, 'usage', '请在配置 MONGODB_URI 的 API 容器内执行 node api/reset-user-password.mjs 邮箱');
    }
    const email = process.argv[2].trim().toLowerCase();
    const password = await readPassword();
    const {client, db} = await connectDatabase();
    try {
        const user = await db.collection('users').findOne({email});
        if (!user || user.disabled_at) throw new HttpError(400, 'missing', '未找到可用邮箱账号。');
        await rotatePassword(db, user, password);
        await recordAdminAudit(db, 'user.password_cli', hash(String(user._id)).slice(0, 12));
        console.log('密码已重置，旧登录会话和重置口令已失效。');
    } finally {
        await client.close();
    }
}

main().catch(error => {
    console.error(error instanceof HttpError ? error.message : '重置未能确认完成，请检查数据库和账号状态。');
    process.exitCode = 1;
});
