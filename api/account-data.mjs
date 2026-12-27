import {validGoal} from '../shared/study-plan.mjs';
import {abortUserGenerations} from './active-tasks.mjs';
import {HttpError, badInput} from './errors.mjs';
import {invalidateUserReviews} from './reviews.mjs';

const historyCollections = ['generations', 'practice_sessions', 'private_papers', 'paper_attempts', 'paper_drills', 'paper_word_lists', 'cet_training', 'study_snapshots', 'story_feedback', 'maimemo_writes'];

export async function keepHistoryWrite(db, userId, version, collection, id) {
    const user = await db.collection('users').findOne({_id: userId}, {projection: {history_version: 1, disabled_at: 1}});
    if (user?.disabled_at) {
        await db.collection(collection).deleteOne({_id: id, user_id: userId});
        throw new HttpError(403, 'account_disabled', '该账号已被停用，请联系站点管理员。');
    }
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

    app.post('/api/account/study-goal', authorize, async (req, res) => {
        const {goal, version} = req.body ?? {};
        if (!Number.isSafeInteger(version) || version < 0 || (goal !== null && !validGoal(goal))) {
            throw badInput('请检查考试目标、考试日期和兴趣主题。');
        }
        const study_goal = goal && {exam: goal.exam, date: goal.date, topics: goal.topics};
        const result = await users.updateOne({
            _id: req.session.user_id, disabled_at: null,
            ...(version === 0 ? {$or: [{goal_version: 0}, {goal_version: {$exists: false}}]} : {goal_version: version})
        }, {$set: {study_goal}, $inc: {goal_version: 1}});
        if (!result.matchedCount) {
            throw new HttpError(409, 'goal_changed', '学习目标已在其他设备更新，请刷新页面后再修改。');
        }
        res.json({study_goal, goal_version: version + 1});
    });

    app.post('/api/account/disconnect', authorize, async (req, res) => {
        const userId = emailAccount(req);
        const {service} = req.body ?? {};
        if (service !== 'maimemo') throw badInput('请选择要移除的连接。');
        await users.updateOne({_id: userId}, {
            $inc: {maimemo_revision: 1},
            $unset: {token_cipher: '', token_expires_at: '', token_scopes: '', issuer: '', sub: '', maimemo_mode: ''}
        });
        res.json({ok: true});
    });

    app.post('/api/account/history/clear', authorize, async (req, res) => {
        const userId = emailAccount(req);
        if (req.body?.confirmed !== true) throw badInput('请确认清空学习数据。');
        const user = await users.findOneAndUpdate({_id: userId}, {
            $inc: {history_version: 1}, $unset: {reading_favorites: '', reading_words: '', reading_origins: ''}
        }, {returnDocument: 'after'});
        abortUserGenerations(db, userId);
        const oldHistory = {user_id: userId, $or: [
            {history_version: {$exists: false}}, {history_version: {$lt: user.history_version}}
        ]};
        await Promise.all(historyCollections.map(name => db.collection(name).deleteMany(oldHistory)));
        invalidateUserReviews(db, userId);
        res.json({ok: true});
    });
}
