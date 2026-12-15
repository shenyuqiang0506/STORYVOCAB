import {randomUUID} from 'node:crypto';
import {connectDatabase} from './database.mjs';

if (process.argv[2] !== '--confirm') {
    console.error('此操作会撤销所有后台会话，并要求下次登录时重新绑定 Google Authenticator。确认后加 --confirm 执行。');
    process.exitCode = 1;
} else {
    const {client, db} = await connectDatabase();
    try {
        // Changing the version also invalidates outstanding challenges and sessions.
        const result = await db.collection('admin_totp').replaceOne({_id: 'admin'}, {version: randomUUID()});
        console.log(result.matchedCount ? '已重置，请立即使用管理员密钥绑定新设备。' : '尚未绑定验证器。');
    } finally {
        await client.close();
    }
}
