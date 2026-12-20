import assert from 'node:assert/strict';
import test from 'node:test';
import {processReading} from '../api/reading/processing.mjs';

const input = {en_paragraphs: ['Trees shade the paths. Gardens shelter birds.', 'Rain fills the pond.']};
const lesson = {
    title: '花园中的树', topic: '自然', focus: '细节理解', guide: '留意树木和花园分别发挥的作用。',
    level: '四级', level_reason: '句子短，词汇以常见动词为主。',
    translations: [{id: 2, zh: '花园给鸟儿提供庇护。'}, {id: 1, zh: '树木为小路遮阴。'}, {id: 3, zh: '雨水注满池塘。'}],
    vocabulary: [{word: 'shade', meaning: '给……遮阴'}, {word: 'shelter', meaning: '庇护'}],
    questions: ['What shades the paths?', 'Where do birds find shelter?', 'What fills the pond?'].map((stem, i) =>
        ({stem, options: ['Trees', 'Gardens', 'Rain', 'Wind'], answer: 'ABC'[i], evidence: i + 1, explanation: '可从对应句中找到直接依据。'}))
};
const models = {deepseek: true, model: 'deepseek-flash'};

test('DeepSeek uses numbered original sentences and validates translations, meanings, level and evidence', async t => {
    const previous = process.env.AI_BASE_URL;
    process.env.AI_BASE_URL = 'https://api.deepseek.com';
    t.after(() => {if (previous) process.env.AI_BASE_URL = previous; else delete process.env.AI_BASE_URL;});
    const run = (patch, finish_reason = 'stop') => processReading(input, models, async (_, options) => {
        const body = JSON.parse(options.body);
        assert.equal(body.thinking.type, 'disabled');
        assert.equal(JSON.parse(body.messages[1].content).sentences[1].en, 'Gardens shelter birds.');
        return Response.json({choices: [{finish_reason, message: {content: JSON.stringify({...lesson, ...patch})}}]});
    });
    const result = await run({});
    assert.deepEqual(result.pairs[0][0], {en: 'Trees shade the paths.', zh: '树木为小路遮阴。'});
    assert.equal(result.questions[2].evidence, 3);
    for (const patch of [{level:'unknown'}, {translations:lesson.translations.slice(1)},
        {translations:lesson.translations.map(x => ({...x,id:1}))},
        {vocabulary: [...lesson.vocabulary, {word:'missing',meaning:'缺失'}]},
        ...[{stem:'只有中文题干'}, {options:['a','b','c','https://example.com']}, {answer:'E'}, {evidence:10}, {options:['a','a','b','c']}, {explanation:''}].map(change =>
            ({questions: lesson.questions.map(q => ({...q,...change}))}))]) {
        await assert.rejects(run(patch), {code: 'reading_invalid'});
    }
    await assert.rejects(run({}, 'length'), {code:'reading_invalid'});
});

test('one public draft gets one shared lesson, failures never publish, repeat or consume learner quota', {
    skip: !process.env.TEST_MONGODB_URI
}, async t => {
    const {MongoClient} = await import('mongodb');
    const {randomUUID} = await import('node:crypto');
    const {createIndexes} = await import('../api/database.mjs');
    const {getUserDailyQuotaUsed} = await import('../api/quotas.mjs');
    const {runReadingJob, setReadingAutomation} = await import('../api/reading/worker.mjs');
    const client = new MongoClient(process.env.TEST_MONGODB_URI);
    const db = client.db('reading_ai_test_' + randomUUID());
    t.after(async () => {await db.dropDatabase(); await client.close();});
    await createIndexes(db);
    for (const [key, value] of Object.entries({AI_MODE:'compatible', AI_BASE_URL:'https://api.deepseek.com',
        AI_MODEL:'deepseek-flash', AI_API_KEY:'test-key'})) {
        const previous = process.env[key];
        process.env[key] = value;
        t.after(() => {if (previous === undefined) delete process.env[key]; else process.env[key] = previous;});
    }
    const rows = db.collection('reading_articles');
    const draft = {...input, provider:'owid', revision:1, state:'draft', vocabulary:[],
        source:{license:'https://creativecommons.org/licenses/by/4.0/'}};
    await rows.insertMany([{...draft,_id:'new',digest:'1'}, {...draft,provider:'manual',_id:'private',digest:'2'},
        {...draft,revision:2,_id:'edited',digest:'3'},
        {...draft,source:{license:'unverified'},_id:'restricted',digest:'5'},
        {...draft,state:'approved',_id:'approved',digest:'6'},
        {...draft,ai:{status:'running',started:new Date(0)},_id:'interrupted',digest:'7'}]);
    let calls = 0;
    const run = () => runReadingJob(db, async () => {
        calls++;
        return Response.json({usage:{prompt_tokens:42,completion_tokens:23,total_tokens:65},
            choices:[{finish_reason:'stop', message:{content:JSON.stringify(calls === 1 ? lesson : {})}}]});
    });
    await run();
    assert.equal(calls, 0);
    assert.equal((await rows.findOne({_id:'interrupted'})).ai.status, 'failed');
    await setReadingAutomation(db,true);
    const results = await Promise.all([run(), run()]);
    const saved = results.find(row => row?.id === 'new');
    assert.equal(saved.status,'ready');
    assert.equal(saved.usage.total_tokens,65);
    await run();
    assert.equal(calls,1);
    await rows.insertOne({...draft,_id:'next',digest:'4'});
    assert.equal((await run()).status,'failed');
    await run();
    assert.equal(calls,2);
    assert.equal(await getUserDailyQuotaUsed(db,'__site_global_tokens__','tokens'),130);
    assert.equal(await getUserDailyQuotaUsed(db,'__site_global__'),1);
    assert.equal(await getUserDailyQuotaUsed(db,'learner'),0);
});
