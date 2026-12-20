import {loadModels} from '../ai-settings.mjs';
import {recordAdminAudit} from '../admin-audit.mjs';
import {badInput} from '../errors.mjs';
import {withQuota} from '../quotas.mjs';
import {getSiteSettings} from '../site-settings.mjs';
import {processReading} from './processing.mjs';

function configured(models) {
    return Boolean(models.deepseek && models.model && process.env.AI_MODE === 'compatible' && process.env.AI_API_KEY?.trim());
}

export async function readingAutomation(db) {
    const [models, settings, pref] = await Promise.all([loadModels(db), getSiteSettings(db),
        db.collection('site_settings').findOne({_id: 'reading_ai'})]);
    return {available: configured(models), model: models.model, paused: settings.ai_paused, enabled: pref?.enabled === true};
}

export async function setReadingAutomation(db, enabled) {
    if (typeof enabled !== 'boolean' || (enabled && !configured(await loadModels(db)))) {
        throw badInput('请先在服务器配置 DeepSeek 官方接口。');
    }
    await db.collection('site_settings').updateOne({_id:'reading_ai'}, {$set:{enabled}}, {upsert:true});
    await recordAdminAudit(db, 'reading.automation', 'reading', {enabled});
    return readingAutomation(db);
}

const automatic = {provider: {$in: ['plos','owid']}, revision: 1, ai: {$exists:false},
    'source.license': 'https://creativecommons.org/licenses/by/4.0/', vocabulary: {$size:0}};

// Show drafts that will be picked up on the next tick without claiming them.
// Turning automation off must leave unclaimed drafts editable.
export async function showPendingReadings(db, rows) {
    const ids = rows.filter(row => row.state === 'draft' && row.revision === 1 && !row.ai).map(row => row._id);
    if (!ids.length) return;
    const {available, enabled, paused, model} = await readingAutomation(db);
    if (!available || !enabled || paused) return;
    const pending = await db.collection('reading_articles').distinct('_id', {...automatic, state:'draft', _id:{$in:ids}});
    for (const row of rows) {
        if (pending.includes(row._id)) row.ai = {status:'queued', model};
    }
}

// Older drafts have only the last response. Keep it when replacing the job status.
export function legacyCharge(row) {
    if (row.legacy_charge) return row.legacy_charge;
    const ai = row.ai;
    if (!ai?.started || !ai.model || ai.tracked || !ai.usage) return;
    return {article: row._id, model: ai.model, at: ai.started, usage: ai.usage};
}

export function queueReading(row, model, supplement) {
    if (supplement ? (!row.pairs?.length || row.analyses?.length) : row.pairs) {
        throw badInput('请检查文章加工状态，已有内容不能重复加工。');
    }
    const previous = legacyCharge(row);
    return {ai: {status:'queued', model, supplement}, ...(previous && {legacy_charge:previous})};
}

export async function runReadingJob(db, request = fetch) {
    const articles = db.collection('reading_articles');
    const now = new Date();
    // Expired claims require explicit retry. A lost response may already have been billed.
    await articles.updateMany({state:'draft', 'ai.status':'running', 'ai.started':{$lt:new Date(+now - 180000)}},
        {$set:{'ai.status':'failed', 'ai.error':'上次加工中断，请核对后重试。'}, $inc:{revision:1}});
    const {model, available, paused, enabled} = await readingAutomation(db);
    if (!available || paused) return;
    const conditions = [{'ai.status':'queued'}];
    if (enabled) conditions.push(automatic);
    const row = await articles.findOneAndUpdate({state:'draft', $or:conditions},
        {$set:{'ai.status':'running', 'ai.started':now, 'ai.model':model, 'ai.tracked':true}, $inc:{revision:1}},
        {sort:{'ai.status':-1, updated_at:1},returnDocument:'after'});
    if (!row) return;
    const filter = {_id:row._id, revision:row.revision, state:'draft', 'ai.status':'running'};
    let usage;
    const supplement = row.ai.supplement === true;
    const info = status => ({status, started:now, finished:new Date(), model, usage, supplement, tracked:true});
    let result;
    try {
        result = await withQuota(db, '__reading_editor__', 'reading', async (reserve, receipt) => {
            await reserve();
            const lesson = await processReading(row, {model}, request, {
                db, supplement, readingId:row._id, reportUsage: raw => {usage = raw;}
            });
            const ai = info('ready');
            const saved = await articles.updateOne(filter, {$set:{...lesson, ai, updated_at:new Date()},
                $inc:{revision:1}, $push:{quota_receipts:receipt}});
            if (!saved.matchedCount) throw new Error('Draft changed');
            return ai;
        });
    } catch (err) {
        result = {...info('failed'), error: ['reading_invalid','global_quota_reached','ai_paused','daily_quota_reached'].includes(err.code)
            ? err.message : err.code === 'model_timeout' ? '模型响应超时，请稍后重试。' : '加工未完成，请检查模型配置或稍后重试。'};
        const saved = await articles.updateOne(filter, {$set:{ai:result, updated_at:new Date()},$inc:{revision:1}});
        if (!saved.matchedCount) return;
    }
    await recordAdminAudit(db, 'reading.process', row._id, {model, supplement, status: result.status, tokens: usage?.total_tokens});
    return {id:row._id, ...result};
}

export function startReadingWorker(db) {
    let stopped = false;
    let timer;
    const tick = async () => {
        let worked = false;
        try {worked = !!await runReadingJob(db);}
        catch (e) {console.warn('Reading processing unavailable:', e.name);}
        if (!stopped) timer = setTimeout(tick, worked ? 1000 : 10000).unref();
    };
    timer = setTimeout(tick, 4000).unref();
    return () => {stopped = true; clearTimeout(timer);};
}
