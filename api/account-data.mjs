import {HttpError, badInput} from './errors.mjs';

const historyCollections = ['generations', 'practice_sessions', 'study_snapshots', 'jobs'];

export async function keepHistoryWrite(db, userId, version, collection, id) {
    const user = await db.collection('users').findOne({_id: userId}, {projection: {history_version: 1}});
    if ((user?.history_version ?? 0) !== version) {
        await db.collection(collection).deleteOne({_id: id, user_id: userId, history_version: version});
        throw new HttpError(409, 'history_cleared', '学习数据已清空，请重新开始。');
    }
}

export function registerAccountData(app, db, authorize) {
    const users = db.collection('users');
    function emailAccount(req) {
        if (!req.session.email) throw new HttpError(401, 'email_required', '请先登录或绑定邮箱。');
        return req.session.user_id;
    }

    app.post('/api/account/disconnect', authorize, async (req, res) => {
        const userId = emailAccount(req);
        const {service} = req.body ?? {};
        if (service !== 'maimemo' && service !== 'markji') throw badInput('请选择要移除的连接。');
        const update = service === 'maimemo' ? {
            $inc: {maimemo_revision: 1},
            $unset: {token_cipher: '', token_expires_at: '', token_scopes: '', issuer: '', sub: '', maimemo_mode: ''}
        } : {
            $inc: {markji_revision: 1},
            $set: {markji_disconnected: true},
            $unset: {markji_token_cipher: ''}
        };
        await users.updateOne({_id: userId}, update);
        if (service === 'markji') {
            await db.collection('jobs').updateMany({
                user_id: userId, status: 'pending', baseline_ids: {$exists: false}
            }, {
                $set: {status: 'failed', next_retry_at: null, error: '已移除记忆卡凭证，请重新连接后重试。'},
                $unset: {lock_id: '', locked_until: ''}
            });
        }
        res.json({ok: true});
    });

    app.post('/api/account/history/clear', authorize, async (req, res) => {
        const userId = emailAccount(req);
        if (req.body?.confirmed !== true) throw badInput('请确认清空学习数据。');
        const user = await users.findOneAndUpdate({_id: userId}, {$inc: {history_version: 1}}, {returnDocument: 'after'});
        const oldHistory = {user_id: userId, $or: [
            {history_version: {$exists: false}}, {history_version: {$lt: user.history_version}}
        ]};
        await Promise.all(historyCollections.map(name => db.collection(name).deleteMany(oldHistory)));
        res.json({ok: true});
    });
}
