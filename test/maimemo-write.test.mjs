import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {MongoClient} from 'mongodb';
import {createIndexes} from '../api/database.mjs';
import {configureMaimemo, maimemoRequest} from '../api/maimemo.mjs';
import {createMaimemoWrites} from '../api/maimemo-write.mjs';

const uri = process.env.TEST_MONGODB_URI;
const session = {_id:'alice-session',user_id:'alice',mode:'token',history_version:2};
const consent = job => ({id:job.id,confirmed:true,action:job.action});
const api = '/api/v1/memo';
const rateMock = {collection:()=>({updateOne:async()=>({matchedCount:1})})};

test('write errors and malformed responses never trigger a second POST',async t=>{
    configureMaimemo(rateMock);
    let failure;
    const mock = t.mock.method(globalThis,'fetch',async()=>failure());
    for (const status of [401,403,408,429,500,503,200]) {
        failure=()=>new Response('bad',{status});
        const before=mock.mock.callCount();
        await assert.rejects(maimemoRequest('test','/path',{method:'POST',write:true,body:{}}));
        assert.equal(mock.mock.callCount(),before+1);
    }
});

test('a rejected token stops preview before a write and is distinct from missing permission',async t=>{
    configureMaimemo(rateMock);
    const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({
        success:false,errors:[{code:'common_unauthorized',msg:'Authorization failed'}]
    },{status:401}));
    const service=createMaimemoWrites({collection:()=>({findOne:async()=>null})},()=> 'test-only');
    await assert.rejects(service.preview(session,{action:'add',words:['art']}),{
        status:401,code:'maimemo_credentials',message:/身份验证失败/
    });
    assert.equal(mock.mock.callCount(),1);
    assert.match(mock.mock.calls[0].arguments[0],/vocabulary\/query$/);
});

test('notepad pages respect the live ten-item cap and count filtered items in offsets',async t=>{
    configureMaimemo(rateMock);
    const rows=Array.from({length:11},(_,i)=>({
        id:String(i),title:'Book '+i,type:'NOTEPAD',status:i<10?'PUBLISHED':'UNPUBLISHED'
    }));
    const offsets=[];
    t.mock.method(globalThis,'fetch',async url=>{
        const params=new URL(url).searchParams;
        assert.equal(params.get('limit'),'10');
        const offset=Number(params.get('offset'));
        offsets.push(offset);
        return Response.json({data:{notepads:rows.slice(offset,offset+10)}});
    });
    const service=createMaimemoWrites({collection:()=>({findOne:async()=>null})},()=> 'test-only');
    assert.deepEqual(await service.books(session,0),{items:[],next:10});
    assert.deepEqual(await service.books(session,10),{items:[{id:'10',title:'Book 10'}],next:null});
    await assert.rejects(service.preview(session,{action:'notepad',words:['art'],title:'Book 10'}),{code:'invalid_input'});
    assert.deepEqual(offsets,[0,10,0,10]);
});

test('read-only, invalid and oversized requests cannot start writes',async()=>{
    const service = createMaimemoWrites({collection:()=>({})},()=>{throw new Error('Unexpected token lookup');});
    for (const mode of ['fixture','email']) {
        await assert.rejects(service.preview({...session,mode},{action:'add',words:['art']}),{code:'maimemo_read_only'});
    }
    for (const body of [{action:'other',words:['art']},{action:'notepad',words:['art'],title:''},
        {action:'add',words:Array(1001).fill('art')},{action:'advance',words:[]}]) {
        await assert.rejects(service.preview(session,body),{code:'invalid_input'});
    }
});

const todayWord = word => ({voc_id:'id-'+word,voc_spelling:word,order:1,is_finished:false,is_new:false});

async function setup(t) {
    const client = new MongoClient(uri);
    const db = client.db('storyvocab_writes_'+randomUUID());
    t.after(async()=>{await db.dropDatabase();await client.close();});
    await createIndexes(db);
    configureMaimemo(rateMock);
    const context = {
        token:'test-only', planned:new Set(['art']), writes:[], books:[], today:[todayWord('sky')], change:undefined
    };
    const respond = data => Response.json({data});
    t.mock.method(globalThis,'fetch',async(url,options)=>{
        const path = new URL(url).pathname.split(api)[1];
        const body = options.body && JSON.parse(options.body);
        assert.equal(options.headers.Authorization,'Bearer '+context.token);
        if (path==='/vocabulary/query') return respond({voc:body.spellings.filter(word=>word!=='missing')
            .map(spelling=>({id:'id-'+spelling,spelling}))});
        if (path==='/study/query_study_records') return respond({records:body.spellings.filter(word=>context.planned.has(word))
            .map(voc_spelling=>({voc_spelling,voc_id:'id-'+voc_spelling,study_count:2,add_date:'2026-01-01',
                next_study_date:voc_spelling==='due'?'2026-02-01':'2099-01-01'}))});
        if (path==='/study/get_today_items') {
            if (context.todayError) return new Response(null,{status:context.todayError});
            return respond({today_items:context.today.filter(item=>!body.spellings || body.spellings.includes(item.voc_spelling))});
        }
        if (options.method==='GET' && path==='/notepads') return respond({notepads:context.books});
        if (options.method==='GET' && path.startsWith('/notepads/')) {
            if (context.detailError) return new Response(null,{status:context.detailError});
            return respond({notepad:context.books.find(b=>path.endsWith('/'+b.id))});
        }
        context.writes.push({path,body});
        if (context.change) return context.change(body);
        if (path==='/study/add_words') return respond({added_count:1});
        if (path==='/study/advance_study') return respond({advanced_count:body.voc_ids.length});
        if (path.startsWith('/notepads')) {
            const updated = {...body.notepad,id:body.id ?? 'book-new',type:'NOTEPAD'};
            context.books = [...context.books.filter(b=>b.id!==updated.id),updated];
            return respond({notepad:updated});
        }
        throw new Error('Unexpected API call');
    });
    return {db,context,...createMaimemoWrites(db,()=>context.token)};
}

test('confirmation is scoped, consumes a preview once and returns the actual add count', {skip:!uri}, async t=>{
    const {db,context,preview,confirm,check}=await setup(t);
    const job=await preview(session,{action:'add',words:['Art','ART','garden','sky','missing'],advance:true});
    assert.deepEqual(job.pending,['garden','sky']);
    assert.deepEqual(job.skipped,['art']);
    assert.deepEqual(job.missing,['missing']);
    const body=consent(job);
    await assert.rejects(confirm(session,{...body,confirmed:false}),{code:'invalid_input'});
    await assert.rejects(confirm(session,{...body,action:'advance'}),{code:'write_changed'});
    for(const variation of [{user_id:'bob'},{history_version:3},{_id:'new-session'},{maimemo_revision:1}]){
        await assert.rejects(confirm({...session,...variation},body),{code:'write_changed'});
    }
    context.token='changed';
    await assert.rejects(confirm(session,body),{code:'write_changed'});
    context.token='test-only';
    assert.equal(context.writes.length,0);
    const results=await Promise.allSettled([confirm(session,body),confirm(session,body)]);
    assert.ok(results.some(item=>item.value?.state==='done'));
    const done=await confirm(session,body);
    assert.equal(done.count,1);
    assert.deepEqual(await check(session,body),done);
    assert.deepEqual(context.writes,[{path:'/study/add_words',body:{words:[{id:'id-garden'},{id:'id-sky'}],advance:false}}]);
    const stored=await db.collection('maimemo_writes').findOne({_id:job.id});
    assert.ok(!JSON.stringify(stored).includes(context.token));
    assert.ok(!JSON.stringify(done).includes(stored.connection));
});

test('empty today blocks advance until a fresh preview and explicit confirmation', {skip:!uri},async t=>{
    const {db,context,preview,confirm}=await setup(t);
    const request={action:'advance',words:['art','rain','missing']};
    context.today=[];
    const blocked=await preview(session,request);
    assert.equal(blocked.state,'blocked');
    assert.equal(blocked.todayEmpty,true);
    assert.deepEqual(blocked.pending,['art']);
    assert.deepEqual(blocked.skipped,['rain']);
    assert.deepEqual(blocked.missing,['missing']);
    assert.equal(await db.collection('maimemo_writes').countDocuments(),0);
    await assert.rejects(confirm(session,consent(blocked)));
    assert.equal((await preview(session,request)).state,'blocked');
    context.today=[todayWord('sky')];
    const ready=await preview(session,request);
    assert.equal(ready.state,'preview');
    assert.equal(context.writes.length,0);
    context.change=()=>{
        context.today.push(todayWord('art'));
        return Response.json({data:{advanced_count:1}});
    };
    const result=await confirm(session,consent(ready));
    assert.equal(result.count,1);
    assert.deepEqual(result.observed,['art']);
    assert.equal(context.writes.length,1);
});

test('confirmation blocks if today becomes empty, releases the lock and cannot be replayed', {skip:!uri},async t=>{
    const {context,preview,confirm}=await setup(t);
    const request={action:'advance',words:['art']};
    const job=await preview(session,request);
    context.today=[];
    const result=await confirm(session,consent(job));
    assert.equal(result.state,'blocked');
    assert.equal(result.todayEmpty,true);
    assert.equal((await preview(session,{action:'add',words:['rain']})).state,'preview');
    assert.equal((await preview(session,{action:'notepad',words:['art'],title:'Draft'})).state,'preview');
    context.today=[todayWord('sky')];
    assert.equal((await confirm(session,consent(job))).state,'blocked');
    assert.equal((await preview(session,request)).state,'preview');
    assert.equal(context.writes.length,0);
});

test('an unreadable today list stops the write, but a failed readback preserves the receipt', {skip:!uri},async t=>{
    const {context,preview,confirm,check}=await setup(t);
    const request={action:'advance',words:['art']};
    const stale=await preview(session,request);
    context.todayError=403;
    await assert.rejects(confirm(session,consent(stale)),{code:'maimemo_credentials'});
    assert.equal(context.writes.length,0);
    context.todayError=null;
    const ready=await preview(session,request);
    context.change=()=>{
        context.todayError=403;
        return Response.json({data:{advanced_count:1}});
    };
    const done=await confirm(session,consent(ready));
    assert.equal(done.state,'done');
    assert.equal(done.count,1);
    assert.equal(done.observed,undefined);
    context.todayError=null;
    context.today.push(todayWord('art'));
    assert.deepEqual((await check(session,{id:ready.id})).observed,['art']);
    assert.equal(context.writes.length,1);
});

test('advance is an independent operation for planned words, skipping already due words', {skip:!uri},async t=>{
    const {context,preview,confirm,check}=await setup(t);
    context.planned.add('due');
    const job=await preview(session,{action:'advance',words:['art','rain','due']});
    assert.deepEqual(job.pending,['art']);
    assert.equal(job.todayEmpty,false);
    assert.deepEqual(job.skipped,['rain','due']);
    const receipt=await confirm(session,consent(job));
    assert.equal(receipt.count,1);
    assert.deepEqual(receipt.observed,[]);
    assert.deepEqual(context.writes,[{path:'/study/advance_study',body:{voc_ids:['id-art']}}]);
    const beforeSync=await check(session,{id:job.id});
    assert.equal(beforeSync.count,1);
    assert.equal(beforeSync.state,'done');
    assert.deepEqual(beforeSync.observed,[]);
    assert.deepEqual((await preview(session,{action:'advance',words:['art']})).skipped,['art']);
    context.change=()=>new Response(null,{status:403});
    context.planned.add('rain');
    const denied=await preview(session,{action:'advance',words:['rain']});
    const result=await confirm(session,consent(denied));
    assert.equal(result.state,'failed');
    assert.match(result.message,/权限不足/);
    assert.equal(context.writes.length,2);
    const empty=await preview(session,{action:'add',words:['art']});
    assert.equal(empty.pending.length,0);
    await assert.rejects(confirm(session,consent(empty)),{code:'write_changed'});
    context.today=[{voc_id:'id-rain',voc_spelling:'rain',order:1,is_finished:false,is_new:false}];
    const today=await preview(session,{action:'advance',words:['rain']});
    assert.equal(today.todayEmpty,false);
    assert.deepEqual(today.skipped,['rain']);
    context.today.push({voc_id:'id-art',voc_spelling:'art',order:2,is_finished:false,is_new:false});
    assert.deepEqual((await check(session,{id:job.id})).observed,['art']);
    assert.equal(context.writes.length,2);
});

test('same-day advance skips only fully confirmed batches and checks previews again', {skip:!uri},async t=>{
    const {context,preview,confirm,db}=await setup(t);
    context.planned.add('rain');
    const body={action:'advance',words:['art','rain']};
    context.change=()=>Response.json({data:{advanced_count:1}});
    await confirm(session,consent(await preview(session,body)));
    const partial=await preview(session,body);
    assert.deepEqual(partial.pending,body.words);
    const single=await preview(session,{action:'advance',words:['art']});
    await confirm(session,consent(single));
    await assert.rejects(confirm(session,consent(partial)),{code:'write_changed'});
    assert.deepEqual((await preview(session,body)).pending,['rain']);
    await db.collection('maimemo_writes').updateOne({_id:single.id},{$set:{started_at:new Date(Date.now()-86400000)}});
    assert.deepEqual((await preview(session,body)).pending,body.words);
    assert.equal(context.writes.length,2);
});

test('an expired or changed preview cannot write, and a zero quota result is preserved', {skip:!uri},async t=>{
    const {db,context,preview,confirm}=await setup(t);
    const body={action:'add',words:['cloud']};
    const expired=await preview(session,body);
    await db.collection('maimemo_writes').updateOne({_id:expired.id},{$set:{expires_at:new Date(0)}});
    await assert.rejects(confirm(session,consent(expired)),{code:'write_changed'});
    const old=await preview(session,body);
    context.planned.add('cloud');
    await assert.rejects(confirm(session,consent(old)),{code:'write_changed'});
    assert.equal(context.writes.length,0);
    context.planned.delete('cloud');
    context.change=()=>Response.json({added_count:0});
    const fresh=await preview(session,body);
    assert.equal((await confirm(session,consent(fresh))).count,0);
    assert.equal(context.writes.length,1);
});

test('unpublished notebook creation and append preserve original text, chapters and metadata', {skip:!uri},async t=>{
    const {context,preview,confirm,books}=await setup(t);
    context.books=[{id:'public',type:'NOTEPAD',status:'PUBLISHED',title:'Public'},
        {id:'favorites',type:'FAVORITE',status:'UNPUBLISHED',title:'Favorites'}];
    assert.deepEqual((await books(session,0)).items,[]);
    for(const book_id of ['public','favorites']) {
        await assert.rejects(preview(session,{action:'notepad',words:['art'],book_id}),{code:'write_changed'});
    }
    const request={action:'notepad',words:['art','rain'],title:'词境 · 外刊',status:'PUBLISHED'};
    const created=await preview(session,request);
    assert.equal((await confirm(session,consent(created))).count,2);
    assert.equal(context.writes[0].body.notepad.status,'UNPUBLISHED');
    await assert.rejects(preview(session,request),{code:'invalid_input'});
    const book=context.books.at(-1);
    Object.assign(book,{content:'# My chapter\r\nART\r\nRain',tags:['考研'],brief:'Existing'});
    const append={action:'notepad',words:['art','sun'],book_id:book.id};
    const stale=await preview(session,append);
    assert.deepEqual(stale.skipped,['art']);
    book.content+='\nmoon';
    await assert.rejects(confirm(session,consent(stale)),{code:'write_changed'});
    assert.equal(context.writes.length,1);
    const current=await preview(session,append);
    const done=await confirm(session,consent(current));
    assert.equal(done.count,1);
    assert.deepEqual(context.writes[1],{path:'/notepads/book-new',body:{id:book.id,notepad:{
        content:'# My chapter\r\nART\r\nRain\nmoon\nsun',status:'UNPUBLISHED',title:request.title,tags:['考研'],brief:'Existing'
    }}});
    assert.equal((await preview(session,append)).pending.length,0);
});

test('201 notepad summaries require detail readback for create and append, never a second write', {skip:!uri},async t=>{
    const {context,preview,confirm,check}=await setup(t);
    context.change=({notepad})=>{
        const {content,...fields}=notepad;
        const brief={...fields,id:'new-book',type:'NOTEPAD'};
        context.books=[{...brief,content,list:[{type:'WORD',word:'river'}]}];
        return Response.json({data:{notepad:brief}},{status:201});
    };
    const create=await preview(session,{action:'notepad',title:'Draft',words:['art']});
    assert.equal((await confirm(session,consent(create))).count,1);
    const body={action:'notepad',book_id:'new-book',words:['river','rain']};
    const append=await preview(session,body);
    assert.deepEqual(append.pending,['rain']);
    assert.equal((await confirm(session,consent(append))).count,1);
    const last=await preview(session,{...body,words:['garden']});
    const save=context.change;
    context.change=body=>{context.detailError=401;return save(body)};
    assert.equal((await confirm(session,consent(last))).state,'unknown');
    context.detailError=null;
    assert.deepEqual((await check(session,{id:last.id})).observed,['garden']);
    assert.equal(context.writes.length,3);
});

test('unknown results block other writes until read-only verification, including after a lost response', {skip:!uri},async t=>{
    const {context,preview,confirm,check}=await setup(t);
    const request={action:'add',words:['rain']};
    const job=await preview(session,request);
    const other=await preview(session,{action:'advance',words:['art']});
    context.change=()=>{context.planned.add('rain');throw new Error('response lost');};
    const result=await confirm(session,consent(job));
    assert.equal(result.state,'unknown');
    assert.deepEqual(await confirm(session,consent(job)),result);
    assert.deepEqual(await preview(session,request),result);
    await assert.rejects(confirm(session,consent(other)),{code:'write_busy'});
    const checked=await check(session,{id:job.id});
    assert.equal(checked.state,'checked');
    assert.deepEqual(checked.observed,['rain']);
    assert.equal(checked.count,undefined);
    assert.deepEqual((await preview(session,request)).pending,[]);
    assert.equal(context.writes.length,1);
    context.change=()=>Response.json({data:{advanced_count:99}});
    const advanced=await confirm(session,consent(other));
    assert.equal(advanced.state,'unknown');
    context.today=[{voc_id:'id-art',voc_spelling:'art',order:1,is_finished:false,is_new:false}];
    assert.deepEqual((await check(session,{id:other.id})).observed,['art']);
    assert.equal(context.writes.length,2);
});

test('a lost notebook creation response is verified without repeating creation', {skip:!uri},async t=>{
    const {context,preview,confirm,check}=await setup(t);
    const job=await preview(session,{action:'notepad',title:'词境 · 写作表达',words:['art']});
    context.change=({notepad})=>{
        context.books.push({...notepad,id:'created',type:'NOTEPAD'});
        return new Response(null,{status:503});
    };
    assert.equal((await confirm(session,consent(job))).state,'unknown');
    assert.deepEqual((await check(session,{id:job.id})).observed,['art']);
    assert.equal(context.writes.length,1);
});
