import {randomUUID} from 'node:crypto';
import {recordAdminAudit} from './admin-audit.mjs';
import {badInput, HttpError, text} from './errors.mjs';
import {indexedFields, liveFilter, readingSources} from './reading/library.mjs';
import {legacyCharge, queueReading, readingAutomation, setReadingAutomation, showPendingReadings} from './reading/worker.mjs';
import {checkAnalyses, checkQuestions, sentencePairs} from './reading/processing.mjs';
import {readingCostReport} from './reading/costs.mjs';
import {inventory, validateEdition} from './reading/inventory.mjs';

const conflict = () => new HttpError(409, 'reading_changed', '文章已变更，请重新打开。');
const missing = () => new HttpError(404, 'reading_not_found', '找不到这篇外刊。');
const stateOf = row => row.state !== 'approved' ? row.state : row.publish_at > new Date() ? 'scheduled' : 'published';
const brief = row => ({id: row.id, ai: row.ai, revision: row.revision, state: stateOf(row), title: row.title, level: row.level,
    publication: row.source.publication, updated_at: row.updated_at, word_count: row.word_count, publish_at: row.publish_at});

function manualSource(source = {}) {
    if (!source || !Array.isArray(source.authors) || source.authors.length > 50) throw badInput('请填写作者。');
    const date = text(source.date, 10, '原刊日期', true);
    if (date && (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0,10) !== date)) throw badInput('请检查原刊日期。');
    return {
        publication: text(source.publication, 100, '刊物名称', true),
        original_title: text(source.original_title, 400, '原题', true),
        authors: source.authors.map(a => text(a, 130, '作者')), date,
        url: text(source.url, 600, '出处', true), copyright: text(source.copyright, 300, '署名', true),
        license: text(source.license, 300, '使用许可', true), changes: text(source.changes, 500, '修改说明', true)
    };
}

function draft(body, current) {
    const lines = (values, label, optional) => {
        if (!Array.isArray(values) || values.length > 30) throw badInput(label + '最多 30 段。');
        return values.map(value => text(value, 5000, label, optional));
    };
    const en_paragraphs = lines(body.en_paragraphs, '英文正文', false);
    const zh_paragraphs = lines(body.zh_paragraphs ?? [], '中文译文', true);
    if (!en_paragraphs.length || zh_paragraphs.length > en_paragraphs.length) throw badInput('请检查正文和译文的段落数。');
    if (!Array.isArray(body.vocabulary) || body.vocabulary.length > 20) throw badInput('请填写至多 20 个重点词。');
    const provider = current?.provider ?? 'manual';
    const fields = {
        provider, source: provider === 'manual' ? manualSource(body.source) : current.source,
        title: text(body.title, 150, '标题'), topic: text(body.topic, 25, '主题', true),
        focus: text(body.focus, 40, '训练重点', true), level: text(body.level, 30, '难度', true),
        guide: text(body.guide, 500, '导读', true), en_paragraphs, zh_paragraphs,
        vocabulary: body.vocabulary.map(v => ({
            word: text(v?.word, 60, '重点词'), meaning: text(v?.meaning, 300, '释义', true)
        }))
    };
    const indexed = indexedFields(fields);
    if (!indexed.word_count || indexed.word_count > 2000) throw badInput('请截取 1–2000 词的英文正文。');
    if (current?.pairs) {
        if (JSON.stringify(en_paragraphs) !== JSON.stringify(current.en_paragraphs)) {
            if (body.clearLesson !== true) throw badInput('修改英文后需要重新加工，请确认清除旧题和旧译文。');
            return {...fields, ...indexed, pairs:null, questions:null, analyses:null, ai:null, level_reason:'', zh_paragraphs:[]};
        }
        fields.pairs = sentencePairs(en_paragraphs, body.translations);
        fields.questions = checkQuestions(body.questions, fields.pairs.flat().length);
        if (current.analyses?.length || body.analyses !== undefined) {
            fields.analyses = checkAnalyses(body.analyses ?? current.analyses, fields.pairs.flat().length);
        }
        fields.level_reason = text(body.level_reason, 300, '分级依据');
    }
    return {...fields, ...indexed};
}

const slotConflict = () => new HttpError(409, 'reading_slot_changed', '排期已变化或时段已占用，请刷新排期后重试。');

async function approve(db, row, body) {
    if (body.confirmed !== true) throw badInput('请先确认完成审核。');
    validateEdition(row);
    if (body.action === 'schedule') {
        const {slots} = await inventory(db);
        if (!slots.some(s => s.time === body.schedule && s.candidate?.id === row.id)) throw slotConflict();
    }
    let publish_at = new Date();
    if (body.schedule) {
        const time = text(body.schedule, 16, '北京时间');
        const ms = Date.parse(time + ':00+08:00');
        if (!Number.isFinite(ms) || new Date(ms + 28800000).toISOString().slice(0, 16) !== time || ms <= Date.now()) {
            throw badInput('请选择未来的北京时间。');
        }
        publish_at = new Date(ms);
    }
    // Existing manual bookings may predate the unique issue index.
    if (body.schedule && /T(06|12|18):00$/.test(body.schedule.trim())) {
        if (await db.collection('reading_articles').findOne({state:'approved',publish_at},{projection:{_id:1}})) {
            throw slotConflict();
        }
        return {state:'approved', publish_at, issue_at:publish_at};
    }
    return {state: 'approved', publish_at};
}

export function registerAdminReadings(app, db, requireAdmin) {
    const base = '/api/admin/readings';
    const articles = db.collection('reading_articles');
    const sources = readingSources(db);
    app.get(base, requireAdmin, async (req, res) => {
        const filters = {draft: {state: 'draft'}, reviewed: {state:'reviewed'}, published: liveFilter(), archived: {state: 'archived'},
            scheduled: {state: 'approved', publish_at: {$gt: new Date()}}};
        const state = req.query.state ?? 'draft';
        const page = Number(req.query.page ?? 1);
        if (!Object.hasOwn(filters, state) || !Number.isSafeInteger(page) || page < 1 || page > 10000) {
            throw badInput('状态或页码不正确。');
        }
        const [rows, counts] = await Promise.all([
            articles.find(filters[state], {projection: {words: 0, en_paragraphs: 0, zh_paragraphs: 0, pairs: 0, questions: 0, analyses: 0}})
                .sort(state === 'scheduled' ? {publish_at: 1} : {updated_at: -1, _id: 1})
                .skip((page - 1) * 15).limit(15).toArray(),
            Promise.all(Object.entries(filters).map(async ([key, filter]) => [key, await articles.countDocuments(filter)]))
        ]);
        await showPendingReadings(db, rows);
        res.json({items: rows.map(brief), counts: Object.fromEntries(counts)});
    });
    app.get(base + '/plan', requireAdmin, async (_req, res) => {
        res.json(await inventory(db));
    });
    app.get(base + '/costs', requireAdmin, async (_req, res) => res.json(await readingCostReport(db)));
    app.get(base + '/automation', requireAdmin, async (_req,res) => res.json(await readingAutomation(db)));
    app.post(base + '/automation', requireAdmin, async (req,res) =>
        res.json(await setReadingAutomation(db, req.body?.enabled)));
    app.get(base + '/sources', requireAdmin, async (_req, res) => res.json(await sources.catalog()));
    app.post(base + '/collect', requireAdmin, async (req, res) => {
        const {provider} = req.body ?? {};
        if (!['plos', 'owid'].includes(provider)) throw badInput('请选择可采集正文的来源。');
        const {collectBatch} = await import('./reading/pipeline.mjs');
        const {items} = (await sources.catalog())[provider];
        const batch = await collectBatch(db, provider, items, fetch, {manual:true});
        await recordAdminAudit(db, 'reading.collect', provider, {added: batch.added});
        res.json(batch);
    });
    app.get(base + '/:id', requireAdmin, async (req, res) => {
        const row = await articles.findOne({_id: req.params.id}, {projection: {digest: 0, words: 0, quota_receipts: 0, legacy_charge: 0}});
        if (!row) throw missing();
        await showPendingReadings(db, [row]);
        res.json({...row, state: stateOf(row)});
    });
    async function change(body, batch = false) {
        const {action, revision} = body;
        const updated_at = new Date();
        let result;
        try {
            if (action === 'create') {
                const id = randomUUID();
                result = {...draft(body), _id: id, id, revision: 1, state: 'draft', updated_at};
                await articles.insertOne(result);
            } else {
                const id = text(body.id, 200, '文章编号');
                if (!Number.isSafeInteger(revision)) throw conflict();
                const filter = {_id: id, revision};
                const row = await articles.findOne(filter);
                if (!row) throw conflict();
                if (['running','queued'].includes(row.ai?.status)) {
                    throw new HttpError(409, 'reading_busy', '文章正在加工，完成后再编辑。');
                }
                let changes;
                if (['process', 'analyze'].includes(action) && row.state === 'draft') {
                    if (body.confirmed !== true) throw badInput('请确认将英文选段发送给 DeepSeek。');
                    const config = await readingAutomation(db);
                    if (!config.available || config.paused) throw badInput('DeepSeek 未配置或已暂停。');
                    changes = queueReading(row, config.model, action === 'analyze');
                } else if (action === 'save' && row.state === 'draft') changes = draft(body, row);
                else if (action === 'review' && row.state === 'draft') {
                    if (body.confirmed !== true || row.ai?.status === 'failed') throw badInput('请先核对加工结果、内容和使用许可。');
                    validateEdition(row);
                    changes = {state:'reviewed', publish_at:null};
                } else if (['publish','schedule'].includes(action) && (row.state === 'reviewed' || (!batch && row.state === 'draft'))) {
                    changes = await approve(db, row, body);
                }
                else if (action === 'archive' && row.state !== 'archived') changes = {state: 'archived', publish_at: null};
                else if (action === 'reopen' && row.state !== 'draft') changes = {state: 'draft', publish_at: null};
                else throw badInput('当前文章状态不支持此操作。');
                if (changes.publish_at === null) changes.issue_at = null;
                if (changes.ai === null && legacyCharge(row)) changes.legacy_charge = legacyCharge(row);
                result = await articles.findOneAndUpdate(filter, {$set: {...changes, updated_at}, $inc: {revision: 1}},
                    {returnDocument: 'after'});
                if (!result) throw conflict();
            }
        } catch (error) {
            if (error.code === 11000 && error.keyPattern?.issue_at) throw slotConflict();
            if (error.code === 11000) throw new HttpError(409, 'duplicate_reading', '该出处或相同正文已收录。');
            throw error;
        }
        await recordAdminAudit(db, 'reading.' + action, result.id, {revision: result.revision, publish_at: result.publish_at});
        return brief(result);
    }
    app.post(base, requireAdmin, async (req, res) => res.json(await change(req.body ?? {})));
    app.post(base + '/batch', requireAdmin, async (req,res) => {
        const {items,action,confirmed} = req.body ?? {};
        if (!['review','publish','schedule'].includes(action) || confirmed !== true ||
            !Array.isArray(items) || !items.length || items.length > 15 ||
            items.some(item => !item?.id || typeof item.id !== 'string' || !Number.isSafeInteger(item.revision)) ||
            new Set(items.map(item => item.id)).size !== items.length) throw badInput('请确认本页选中的稿件。');
        const done = [], failed = [];
        for (const {id,revision,schedule} of items) {
            try {
                done.push(await change({id,revision,action,confirmed,schedule:action === 'schedule' ? schedule : undefined},true));
            } catch (error) {
                if (!(error instanceof HttpError) || error.status >= 500) throw error;
                failed.push({id,message:error.message});
            }
        }
        res.json({done,failed});
    });
}
