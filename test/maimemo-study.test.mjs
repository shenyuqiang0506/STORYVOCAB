import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {MongoClient} from 'mongodb';
import {configureMaimemo, hash, readProgress, readStudyRecords, readToday, readWordStatuses, studySpellings} from '../api/maimemo.mjs';
import {createStudyService, dailyProgress, studyDate} from '../api/study.mjs';

function mockStudy(t, respond) {
    configureMaimemo({collection: () => ({updateOne: async () => ({matchedCount: 1})})});
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        calls.push({url, ...options, body: JSON.parse(options.body)});
        return respond();
    });
    return calls;
}

test('progress uses a read-only POST, handles either envelope and avoids a misleading denominator', async t => {
    let result = {data: {progress: {finished: 3, total: 11, study_time: 123456}}};
    const calls = mockStudy(t, () => Response.json(result));
    assert.deepEqual(await dailyProgress('test', 'token'), {
        source: 'token', study_date: studyDate(), finished: 3, total: 11, study_time_ms: 123456
    });
    assert.equal(calls[0].method, 'POST');
    assert.match(calls[0].url, /\/memo\/study\/get_study_progress$/);
    assert.deepEqual(calls[0].body, {});
    assert.equal(calls[0].headers.Authorization, 'Bearer test');
    for (const total of [0, 1]) {
        result = {progress: {finished: 2, total, study_time: 0}};
        assert.deepEqual(await readProgress('test', 'oidc'), {finished: 2, total: null, study_time_ms: 0});
    }
    for (const progress of [null, {}, {finished: 1, total: 2, study_time: -1}, {finished: '2', total: 10, study_time: 55}]) {
        result = {progress};
        await assert.rejects(readProgress('test', 'token'), {code: 'maimemo_invalid_response'});
    }
});

test('progress from yesterday is not displayed as today after Beijing midnight', async t => {
    t.mock.timers.enable({apis: ['Date'], now: Date.parse('2026-12-22T15:59:59Z')});
    mockStudy(t, () => {
        t.mock.timers.tick(1000);
        return Response.json({progress: {finished: 10, total: 20, study_time: 60000}});
    });
    await assert.rejects(dailyProgress('test', 'token'), {code: 'study_date_changed'});
});

test('specific spelling requests are bounded and normalized before contacting MaiMemo', () => {
    assert.deepEqual(studySpellings([' Art ', 'ART', "can’t", "can't"]), ['art', "can't"]);
    for (const invalid of [null, [], [''], ['two words'], [null], ['a'.repeat(61)], Array(1001).fill('word')]) {
        assert.throws(() => studySpellings(invalid), {code: 'invalid_input'});
    }
});

const art = {
    voc_id: 'abc', voc_spelling: 'Art', add_date: '2026-11-09T15:59:59.000Z', first_study_date: '2026-11-09T16:00:00Z',
    last_study_date: '2026-12-11', next_study_date: '2026-12-20T00:00:00+08:00', last_response: 'VAGUE', study_count: 4
};
test('study records use Beijing dates, limit disclosure and keep missing data distinct from zero', async t => {
    let result = {data: {records: [art]}};
    const calls = mockStudy(t, () => Response.json(result));
    const read = () => readStudyRecords('test', 'oidc', ['art']);
    assert.deepEqual(await read(), [{
        spelling: 'art', add_date: '2026-11-09', first_study_date: '2026-11-10', last_study_date: '2026-12-11',
        next_study_date: '2026-12-20', last_response: 'VAGUE', study_count: 4
    }]);
    assert.match(calls[0].url, /\/memo\/study\/query_study_records$/);
    assert.equal(calls[0].method, 'POST');
    assert.deepEqual(calls[0].body, {spellings: ['art'], limit: 1000});
    result = {records: []};
    assert.deepEqual(await read(), []);
    result = {records: [{voc_spelling: 'art', add_date: '2026-12-10', study_count: 0}]};
    assert.deepEqual(await read(), [{spelling: 'art', add_date: '2026-12-10', study_count: 0,
        first_study_date: null, last_study_date: null, next_study_date: null, last_response: null}]);
    for (const records of [null, [null], [{...art, study_count: -1}], [{...art, voc_spelling: 'other'}],
        [{...art, last_study_date: '2026-02-30'}], [{...art, add_date: 'yesterday'}]]) {
        result = {records};
        await assert.rejects(read(), {code: 'maimemo_invalid_response'});
    }
});

test('fixture needs no network and permission failures do not turn into empty results', async t => {
    const calls = mockStudy(t, () => new Response(null, {status: 403}));
    assert.equal((await dailyProgress(undefined, 'fixture')).finished, 4);
    assert.equal((await readStudyRecords(undefined, 'fixture', ['sketch']))[0].study_count, 0);
    assert.equal(calls.length, 0);
    await assert.rejects(dailyProgress('token', 'oidc'), {code: 'maimemo_credentials'});
    await assert.rejects(readStudyRecords('token', 'token', ['art']), {code: 'maimemo_credentials'});
    await assert.rejects(readWordStatuses('token', 'token', ['art']), {code: 'maimemo_credentials'});
});

test('reading word batches send sorted spellings only and require explicit evidence for unlearned', async t => {
    const pending = {voc_spelling:'sketch', study_count:0, add_date:'2026-12-10', next_study_date:'2026-12-25'};
    const calls = mockStudy(t, () => Response.json({data:{records:[
        art, pending, {...pending,voc_spelling:'note',last_response:'FORGET'},
        {...pending,voc_spelling:'conflict'}, {...art,voc_spelling:'conflict'}
    ]}}));
    const words = ['Sketch','new','Note','ART','art','conflict'];
    const result = await readWordStatuses('test','token',words);
    assert.deepEqual(result, {source:'token',items:[
        {spelling:'art',status:'learned'}, {spelling:'conflict',status:'unknown'},
        {spelling:'new',status:'unknown'}, {spelling:'note',status:'unknown'},
        {spelling:'sketch',status:'unlearned'}
    ]});
    assert.deepEqual(calls[0].body,{spellings:['art','conflict','new','note','sketch'],limit:1000});
    await assert.rejects(readWordStatuses('test','token',Array(1001).fill('x')), {code:'invalid_input'});
    assert.equal(calls.length,1);
});

test('a new word with a synthetic first study day stays unlearned until feedback',async t=>{
    const day='2026-12-22T16:00:00.000Z';
    const none='STUDY_RESPONSE_UNSPECIFIED';
    const row={voc_spelling:'art',voc_id:'a',first_response:none,is_finished:false,is_new:true,order:1};
    const record={voc_spelling:'art',add_date:day,first_study_date:day,last_study_date:day,study_count:1,last_response:none};
    let today_items=[row];
    configureMaimemo({collection:()=>({updateOne:async()=>({matchedCount:1})})});
    t.mock.method(globalThis,'fetch',async url=>Response.json({data:url.endsWith('get_today_items')?
        {today_items}:{records:[record]}}));
    assert.equal((await readToday('test','token')).items[0].first_response,null);
    assert.equal((await readStudyRecords('test','token',['art']))[0].last_response,null);
    const status=async()=>(await readWordStatuses('test','token',['art'])).items[0].status;
    assert.equal(await status(),'unlearned');
    today_items=[];
    assert.equal(await status(),'unknown');
    today_items=[{...row,first_response:'FAMILIAR'}];
    assert.equal(await status(),'learned');
});

const uri = process.env.TEST_MONGODB_URI;
test('history and recent unpractised words stay isolated by user, token, version and date', {
    skip: !uri, timeout: 15000
}, async t => {
    const client = new MongoClient(uri);
    const db = client.db('storyvocab_study_test_' + randomUUID());
    t.after(async () => {await db.dropDatabase(); await client.close();});
    const study = createStudyService(db);
    const session = {user_id: 'owner', mode: 'token', history_version: 1};
    const token = 'test-token';
    const day = n => studyDate(new Date(Date.now() - n * 86400000));
    const item = (spelling, first_response = 'FORGET') => ({spelling, first_response});
    const snap = (offset, items, user = 'owner', credential = token, version = 1) => ({
        user_id: user, source: 'token', history_version: version, items, study_date: day(offset),
        connection_key: JSON.stringify(['token', hash(credential), version])
    });
    await db.collection('study_snapshots').insertMany([
        snap(0, [item('art'), item('today')]),
        snap(1, [item('Art', 'VAGUE'), item('seen'), item('known', 'FAMILIAR'), item('two words')]),
        snap(2, [item('art'), item('prior')]),
        snap(3, [item('other'), item('art')], 'another'),
        snap(4, [item('old'), item('art')], 'owner', 'old-token'),
        snap(5, [item('cleared'), item('art')], 'owner', token, 0),
        snap(7, [item('last')]), snap(8, [item('too-old')]), snap(30, [item('art')])
    ]);
    await db.collection('generations').insertMany([
        {user_id: 'owner', created_at: new Date(), input_words: ['SEEN']},
        {user_id: 'another', created_at: new Date(), input_words: ['prior']}
    ]);
    assert.deepEqual((await study.recentDifficult(session, token)).items, [
        {...item('art', 'VAGUE'), study_date: day(1)}, {...item('prior'), study_date: day(2)},
        {...item('last'), study_date: day(7)}
    ]);
    const calls = mockStudy(t, () => Response.json({records: [{...art, last_response: 'FAMILIAR'}]}));
    await assert.rejects(study.records(session, token, []), {code: 'invalid_input'});
    assert.equal(calls.length, 0);
    const result = await study.records(session, token, ['ART', 'art']);
    assert.equal(result.records[0].last_response, 'FAMILIAR');
    assert.deepEqual(result.feedback, [0, 1, 2].map(n => ({
        study_date: day(n), spelling: 'art', first_response: n === 1 ? 'VAGUE' : 'FORGET'
    })));
    assert.equal((await study.today('owner', 'token')).items[0].first_response, 'FORGET');
});
