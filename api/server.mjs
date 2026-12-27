import {finishTimedPapers} from './paper-attempts.mjs';
import {startReadingWorker} from './reading/worker.mjs';
import {startReadingSync} from './reading/library.mjs';
import express from 'express';
import {registerAccountData} from './account-data.mjs';
import {registerAdmin} from './admin.mjs';
import {registerStudentPapers} from './admin-papers.mjs';
import {getStoredToken, registerAuth} from './auth.mjs';
import {connectDatabase, createIndexes} from './database.mjs';
import {findWord} from './dictionary.mjs';
import {HttpError, badInput, isServerFault} from './errors.mjs';
import {configureMaimemo, readWordStatuses} from './maimemo.mjs';
import {registerMaimemoWrites} from './maimemo-write.mjs';
import {recoverDailyQuotas} from './quotas.mjs';
import {findMasteryForWord, userReviews} from './reviews.mjs';
import {registerStories, wordContexts} from './stories.mjs';
import {createStudyService, dailyProgress} from './study.mjs';

const {client, db} = await connectDatabase();
await createIndexes(db);
async function reconcileQuotas() {
    try {
        await recoverDailyQuotas(db);
    } catch (error) {
        console.error('Request failed:', 'quota_recovery', error.name);
    }
}
await reconcileQuotas();
const recovery = setInterval(reconcileQuotas, 60_000).unref();
const paperTimer = setInterval(() => {
    finishTimedPapers(db).catch(error => console.error('Request failed:', 'paper_timeout', error.name));
}, 15_000).unref();
configureMaimemo(db);
const app = express();
const study = createStudyService(db);
const origin = new URL(process.env.PUBLIC_ORIGIN ?? 'http://127.0.0.1:5173');
app.disable('x-powered-by');

app.get('/api/health', async (_req, res) => {
    try {
        await db.command({ping: 1}, {timeoutMS: 2200});
        res.json({status: 'ok', mongo: 'ok'});
    } catch {
        res.status(503).json({status: 'unavailable', mongo: 'unavailable'});
    }
});

app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    if (req.get('Host') !== origin.host || (req.get('Origin') && req.get('Origin') !== origin.origin) ||
        req.get('Sec-Fetch-Site') === 'cross-site' && req.method !== 'GET') {
        throw new HttpError(403, 'origin_denied', '请通过词境 Web 地址访问。');
    }
    next();
});
const parseJson = express.json({limit: '256kb'});
app.use('/api', (req, res, next) => {
    // Parse paper attachments only after the corresponding session is verified.
    if (req.method === 'POST' && ['/admin/papers','/private-papers'].includes(req.path)) return next();
    return parseJson(req, res, next);
});

const authorize = registerAuth(app, db, origin);
registerAccountData(app, db, authorize);
registerAdmin(app, db, origin);
registerStudentPapers(app, db, authorize);
registerStories(app, db, authorize);
registerMaimemoWrites(app, db, authorize, studyToken);

app.get('/api/dictionary', authorize, async (req, res) => {
    const rawWord = req.query.word;
    const entry = findWord(rawWord);
    const [contexts, reviews] = await Promise.all([
        wordContexts(db, req.session.user_id, rawWord, entry?.word ?? null),
        userReviews(db, req.session.user_id),
    ]);
    const mastery = findMasteryForWord(reviews, entry?.word ?? rawWord) ?? findMasteryForWord(reviews, rawWord);
    res.json({entry, contexts, mastery, maimemo: req.session.mode !== 'email'});
});

async function studyToken({mode, user_id}) {
    if (mode === 'fixture') return undefined;
    if (mode !== 'token' && mode !== 'oidc') throw new HttpError(401, 'maimemo_required', '请先连接墨墨。');
    return getStoredToken(db, user_id);
}

app.get('/api/study/progress', authorize, async (req, res) => {
    res.json(await dailyProgress(await studyToken(req.session), req.session.mode));
});

app.post('/api/study/records', authorize, async (req, res) => {
    res.json(await study.records(req.session, await studyToken(req.session), req.body?.spellings));
});

app.post('/api/study/word-status', authorize, async (req, res) => {
    res.json(await readWordStatuses(await studyToken(req.session), req.session.mode, req.body?.spellings));
});

app.get('/api/study/recent-difficult', authorize, async (req, res) => {
    res.json(await study.recentDifficult(req.session, await studyToken(req.session)));
});

app.get('/api/study/today', authorize, async (req, res) => {
    res.json(await study.today(req.session.user_id, req.session.mode));
});

app.post('/api/study/sync', authorize, async (req, res) => {
    const {user_id, mode, history_version} = req.session;
    const token = await studyToken(req.session);
    await study.sync(user_id, mode, token, history_version);
    res.json(await study.today(user_id, mode));
});

app.get('/api/stats/forget', authorize, async (req, res) => {
    const days = Number(req.query.days ?? 30);
    if (!Number.isInteger(days) || days < 1 || days > 90) throw badInput('统计天数须为 1–90。');
    res.json(await study.stats(req.session.user_id, days));
});

app.use('/api', (_req, _res, next) => next(new HttpError(404, 'not_found', '找不到这个接口。')));
app.use((error, _req, res, _next) => {
    if (error instanceof HttpError && isServerFault(error)) console.error('Request failed:', error.code);
    if (error instanceof HttpError) return res.status(error.status).json({
        code: error.code,
        message: error.message,
        details: error.details
    });
    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
        return res.status(400).json({code: 'invalid_json', message: '请求内容格式无效或超出大小限制。'});
    }
    console.error('Request failed:', error.name);
    return res.status(503).json({code: 'service_unavailable', message: '词境服务暂不可用，请稍后重试。'});
});

const stopReadingWorker = process.env.TEST_MONGODB_URI ? null : startReadingWorker(db);
const stopReadingSync = process.env.READING_SYNC === 'off' || process.env.TEST_MONGODB_URI
    ? null : startReadingSync(db);
const server = app.listen(3000, '0.0.0.0', () => console.log('StoryVocab API listening on :3000'));
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
        stopReadingWorker?.();
        stopReadingSync?.();
        clearInterval(recovery);
        clearInterval(paperTimer);
        server.close(() => client.close());
    });
}
