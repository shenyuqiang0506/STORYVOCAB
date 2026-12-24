import {isTargetWord, normalizeWord} from '../shared/cloze.mjs';
import {HttpError} from './errors.mjs';
import {feedbackNames, feedbackValue, hash, readProgress, readStudyRecords, readToday, studySpellings} from './maimemo.mjs';
import {keepHistoryWrite} from './account-data.mjs';

const dateFormat = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
});
export const studyDate = (now = new Date()) => dateFormat.format(now);
const studyConnectionKey = (mode, token, version) => JSON.stringify([mode, token ? hash(token) : null, version]);
const previousDay = (days, now) => studyDate(new Date(now - days * 86400000));

export async function dailyProgress(token, mode) {
    const date = studyDate();
    const progress = await readProgress(token, mode);
    if (date !== studyDate()) throw new HttpError(503, 'study_date_changed', '日期已切换，请刷新学习进度。');
    return {study_date: date, source: mode, ...progress};
}

export function createStudyService(db) {
    const snapshots = db.collection('study_snapshots');
    const inFlight = new Map();
    const failures = new Map();

    async function fetchSnapshot(userId, mode, token, connectionKey, historyVersion) {
        const cached = await snapshots.findOne({
            user_id: userId, study_date: studyDate(), source: mode, connection_key: connectionKey,
            synced_at: {$gte: new Date(Date.now() - 2000)}
        });
        if (cached?.study_date === studyDate()) return cached;
        for (let attempt = 0; attempt < 2; attempt++) {
            const date = studyDate();
            const snapshot = await readToday(token, mode);
            const now = new Date();
            if (studyDate(now) !== date) continue;
            const record = {
                user_id: userId, study_date: date, ...snapshot, synced_at: now, source: mode,
                connection_key: connectionKey, history_version: historyVersion
            };
            const filter = {user_id: userId, study_date: date, $or: [
                {history_version: {$exists: false}}, {history_version: {$lte: historyVersion}}
            ]};
            const saved = await snapshots.findOneAndReplace(filter, record, {upsert: true, returnDocument: 'after'});
            await keepHistoryWrite(db, userId, historyVersion, 'study_snapshots', saved._id);
            return record;
        }
        throw new HttpError(503, 'study_date_changed', '同步时日期已切换，请刷新今日词汇。');
    }

    function sync(userId, mode, token, historyVersion = 0) {
        if (mode === 'email') throw new HttpError(401, 'maimemo_required', '请先连接墨墨，或手动添加目标词。');
        const key = studyConnectionKey(mode, token, historyVersion);
        const previous = inFlight.get(userId);
        if (previous?.key === key) return previous.task;
        // Finish an older credential's sync before letting a new credential replace today's snapshot.
        const ready = previous ? previous.task.catch(() => {}) : Promise.resolve();
        const task = ready.then(() => fetchSnapshot(userId, mode, token, key, historyVersion)).then(record => {
            failures.delete(userId);
            return record;
        }).catch(error => {
            failures.set(userId, {
                date: studyDate(),
                message: error instanceof HttpError ? error.message : '暂时无法保存今日词汇。'
            });
            throw error;
        }).finally(() => {
            if (inFlight.get(userId)?.task === task) inFlight.delete(userId);
        });
        inFlight.set(userId, {key, task});
        return task;
    }

    async function recentWords(userId) {
        const words = await db.collection('generations').distinct('input_words', {
            user_id: userId, created_at: {$gte: new Date(Date.now() - 7 * 86_400_000)}
        });
        return new Set(words.filter(word => typeof word === 'string').map(normalizeWord));
    }

    async function today(userId, mode) {
        const date = studyDate();
        const [snapshot, recentSet] = await Promise.all([
            snapshots.findOne({user_id: userId, study_date: date}, {
                projection: {
                    _id: 0,
                    user_id: 0,
                    connection_key: 0,
                    history_version: 0
                }
            }),
            recentWords(userId),
        ]);
        const failed = failures.get(userId);
        const status = mode === 'email' ? 'disconnected' : failed?.date === date ? 'error' : snapshot ? 'ready' : 'idle';
        return {
            study_date: date,
            items: [],
            synced_at: null,
            possibly_incomplete: false,
            ...snapshot,
            recent_words: [...recentSet],
            status,
            error: status === 'error' ? failed.message : undefined
        };
    }

    // Only snapshots from this credential and history version can supplement a live lookup.
    function history({user_id, mode, history_version = 0}, token, {days, spellings}) {
        const now = Date.now();
        const end = spellings ? 0 : 1; // A word lookup includes today. Suggestions start yesterday.
        const condition = spellings ? {$in: [{$toLower: {$replaceAll: {
            input: '$$item.spelling', find: '’', replacement: "'"
        }}}, spellings]} : {$in: ['$$item.first_response', ['FORGET', 'VAGUE']]};
        return snapshots.aggregate([
            {$match: {user_id, source: mode, connection_key: studyConnectionKey(mode, token, history_version),
                study_date: {$gte: previousDay(days - 1 + end, now), $lte: previousDay(end, now)}}},
            {$sort: {study_date: -1}},
            {$project: {_id: 0, study_date: 1, items: {$filter: {input: '$items', as: 'item', cond: condition}}}}
        ]).toArray();
    }

    async function records(session, token, values) {
        const spellings = studySpellings(values);
        const [records, saved] = await Promise.all([
            readStudyRecords(token, session.mode, spellings),
            history(session, token, {days: 30, spellings})
        ]);
        const feedback = saved.flatMap(({study_date, items}) => items.filter(item => feedbackValue(item.first_response))
            .map(item => ({study_date, spelling: normalizeWord(item.spelling), first_response: item.first_response})));
        return {source: session.mode, records, feedback};
    }

    async function recentDifficult(session, token) {
        const [saved, seen] = await Promise.all([
            history(session, token, {days: 7}), recentWords(session.user_id)
        ]);
        const items = [];
        for (const {study_date, items: daily} of saved) {
            for (const {spelling, first_response} of daily) {
                const key = normalizeWord(spelling);
                if (seen.has(key) || key.length > 60 || !isTargetWord(key)) continue;
                seen.add(key);
                items.push({spelling: key, study_date, first_response});
            }
        }
        return {items};
    }

    async function stats(userId, days) {
        const from = studyDate(new Date(Date.now() - (days - 1) * 86_400_000));
        const recent = await snapshots.find({user_id: userId, study_date: {$gte: from, $lte: studyDate()}})
            .sort({study_date: -1}).toArray();
        const words = new Map();
        const counts = Object.fromEntries(Object.keys(feedbackNames).map(status => [status, 0]));
        let missing = 0;
        for (const {items} of recent) {
            for (const item of items) {
                const status = item.first_response;
                if (Object.hasOwn(counts, status)) counts[status]++;
                else missing++;
                const word = words.get(item.voc_id) ?? {spelling: item.spelling, days: 0, forget: 0, vague: 0};
                word.days++;
                if (status === 'FORGET') word.forget++;
                if (status === 'VAGUE') word.vague++;
                words.set(item.voc_id, word);
            }
        }
        return {
            counts, missing, sample_count: Object.values(counts).reduce((sum, count) => sum + count, 0),
            dates: recent.map(({study_date}) => study_date),
            difficult: [...words.values()].filter(word => word.forget || word.vague)
                .sort((a, b) => b.forget - a.forget || b.vague - a.vague || a.spelling.localeCompare(b.spelling)).slice(0, 30)
        };
    }

    return {today, sync, stats, records, recentDifficult};
}
