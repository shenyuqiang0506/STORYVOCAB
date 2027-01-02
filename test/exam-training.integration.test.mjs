import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import express from 'express';
import {MongoClient, ObjectId} from 'mongodb';
import {registerStudentPapers} from '../api/admin-papers.mjs';
import {cetWholeExample} from '../api/cet-whole-example.mjs';
import {createIndexes} from '../api/database.mjs';

const uri = process.env.TEST_MONGODB_URI;

test('exam training catalog and section attempts', {skip:!uri}, async t=>{
    const client = await new MongoClient(uri).connect();
    const db = client.db('storyvocab_exam_test_'+new ObjectId());
    const app = express();
    app.use(express.json());
    registerStudentPapers(app,db,(req,res,next)=>{
        req.session={user_id:req.get('X-Student'),history_version:0};
        next();
    });
    app.use((error,req,res,next)=>res.status(error.status ?? 500).json({message:error.message}));
    const server = app.listen(0,'127.0.0.1');
    t.after(async ()=>{
        await new Promise(resolve=>server.close(resolve));
        await db.dropDatabase();
        await client.close();
    });
    await once(server,'listening');
    await createIndexes(db);
    async function request(path,body,expected=200,user='student') {
        const response = await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
            method:body?'POST':'GET', headers:{'Content-Type':'application/json','X-Student':user},
            body:body ? JSON.stringify(body) : undefined
        });
        const result = await response.json();
        assert.equal(response.status,expected,path+' '+(result.message ?? ''));
        return result;
    }
    const catalog = (exam,kind,extra='')=>'exam-training?exam='+exam+'&kind='+kind+extra;
    const start = (focus,previous=0,minutes=0)=>({revision:1,focus,previous,minutes});
    const answer = (responses={},version=0,action='submit')=>({revision:1,section:0,action,responses,version});

    await t.test('four exams offer the right formats, original full papers and individual translations',async ()=>{
        for (const [exam,count] of Object.entries({cet4:57,cet6:57,postgraduate1:52,postgraduate2:48})) {
            const cet = exam.startsWith('cet');
            const kinds = ['reading','writing','translation','whole',...(cet?['longMatch','bank']:['matching','cloze'])];
            for (const kind of kinds) {
                const {items} = await request(catalog(exam,kind));
                assert.ok(items.length,exam+' '+kind);
                for (const item of items) {
                    assert.equal(item.exam,exam);
                    assert.ok(item.original && !item.sheet && !item.solutions && !item.keys);
                    if (kind==='whole') assert.equal(item.published_count,count);
                    if (kind!=='translation') continue;
                    const path = 'papers/'+item._id;
                    const sheet = await request(path+'?revision=1&focus=translation');
                    assert.ok(sheet.sections.every(s=>s.kind===kind));
                    assert.equal(sheet.minutes,undefined);
                    assert.equal(sheet.published_count,exam==='postgraduate1'?5:1);
                    assert.ok(!sheet.attempt && !sheet.solutions && !sheet.keys && !sheet.answers);
                    const n = sheet.sections[0].questions[0].number;
                    const opened = await request(path+'/attempts',start(kind));
                    assert.ok(!opened.solutions && !opened.score);
                    const submitted = await request(path+'/attempts/'+opened.id,answer({[n]:'My translation'}));
                    assert.equal(submitted.score.total,0);
                    assert.ok(submitted.solutions[n].translation);
                    assert.equal(Object.keys(submitted.solutions).length,item.published_count);
                    assert.equal((await request(path)).attempt,null);
                    assert.equal((await request(path+'?focus=writing')).attempt,null);
                }
            }
            await request(catalog(exam,cet?'cloze':'bank'),null,400);
        }
    });
    const paper = 'papers/'+(await request(catalog('cet4','whole'))).items[0]._id;
    const path = paper+'/attempts';
    await t.test('draft resume, concurrent starts, timeouts and per-section history',async ()=>{
        const writing = await request(paper+'?focus=writing');
        const number = writing.sections[0].questions[0].number;
        const draft = {[number]:'First essay'};
        const [a,b] = await Promise.all([request(path,start('writing')),request(path,start('writing'))]);
        assert.equal(a.id,b.id);
        await request(path+'/'+a.id,answer({46:'A'}),400);
        await request(path+'/'+a.id,answer(draft,0,'save'));
        assert.deepEqual((await request(paper)).attempt.responses,draft);
        const resume = (await request('exam-training/resume')).item;
        assert.equal(resume.focus,'writing');
        assert.ok(!resume.responses && !resume.keys && !resume.sheet);
        assert.equal((await request('exam-training/resume',null,200,'other')).item,null);
        assert.equal((await request(paper+'?focus=translation')).focus,'writing');
        assert.equal((await request(catalog('cet4','whole'))).items[0].activeFocus,'writing');
        await request(path,start('reading'),409);
        await request(paper+'?focus=translation&run=1',null,409);
        await request(path+'/'+a.id,answer(),404,'other');
        await request(path+'/'+a.id,answer(draft,1));
        const second = await request(path,start('writing',a.run,1));
        await request(path+'/'+a.id,{revision:1,action:'check'},409);
        await request(path+'/'+second.id,answer({[number]:'Second essay'},0,'save'));
        await db.collection('paper_attempts').updateOne({_id:new ObjectId(second.id)},{$set:{deadline:new Date(0)}});
        const current = await request(paper+'?focus=writing');
        assert.equal(current.attempt.reason,'timeout');
        assert.equal((await request('exam-training/resume')).item,null);
        assert.equal(current.attempt.responses[number],'Second essay');
        assert.equal(current.history.older,a.run);
        const old = await request(paper+'?focus=writing&run='+a.run);
        assert.equal(old.history.newer,second.run);
        assert.deepEqual(old.attempt.responses,draft);
        await request(paper+'?run='+a.run,null,404);
        await request(paper+'?focus=unknown',null,400);
        await request(path,start(['reading']),400);
    });
    await t.test('reading unlocks its own grading, vocabulary and mistake drills only',async ()=>{
        const before = await request('paper-words?scope=all&exam=cet4');
        assert.ok(before.items.every(row=>!row.wrong));
        assert.ok(!before.items.some(row=>row.forms.some(word=>word.toLowerCase()==='sensors')));
        const reading = await request(paper+'?focus=reading');
        const n = reading.sections[0].questions[0].number;
        const first = await request(path,start('reading'));
        const result = await request(path+'/'+first.id,answer({[n]:'A'}));
        assert.equal(result.score.total,10);
        assert.equal(result.score.blank,9);
        const key = result.score.keys[n];
        const wrong = key==='A'?'B':'A';
        const second = await request(path,start('reading',first.run));
        await request(path+'/'+second.id,answer({[n]:wrong}));
        const {items} = await request('paper-mistakes');
        assert.deepEqual(items[0].questions.map(q=>q.kind),['reading']);
        const after = await request('paper-words?scope=all&exam=cet4');
        assert.ok(after.items.length>before.items.length && after.items.some(row=>row.wrong));
        assert.ok(after.items.some(row=>row.forms.some(word=>word.toLowerCase()==='sensors')));
        const drill = await request(paper+'/drills',{...start(null),numbers:[n]});
        await request(paper+'?focus=reading',null,409);
        const graded = await request(paper+'/drills/'+drill.id,answer({[n]:key}));
        assert.equal(graded.score.correct,1);
        assert.ok((await request('paper-mistakes')).items[0].questions[0].resolved);
        const whole = await request(path,start(null,0,125));
        const final = await request(path+'/'+whole.id,answer());
        assert.equal(final.score.total,55);
        assert.equal((await request(paper+'?focus=reading')).attempt.run,second.run);
    });
    await t.test('only visible publications and owned ready papers affect filters and results',async ()=>{
        const sample = {...cetWholeExample('cet6'),year:2024};
        await request('private-papers',{action:'create',ready:true,...sample});
        const url = catalog('cet6','whole','&year=2024');
        const {items,years} = await request(url);
        assert.deepEqual(years,[2026,2024]);
        assert.equal(items.length,1);
        assert.ok(items[0].private);
        assert.deepEqual((await request(url,null,200,'other')).years,[2026]);
        const privateId = items[0]._id;
        const privateStart = 'papers/'+privateId+'/attempts';
        await request(privateStart,start('writing'),404,'other');
        const draft = await request(privateStart,start('translation'));
        const resumed = await request('papers/'+privateId+'?revision=1');
        assert.equal(resumed.focus,'translation');
        assert.equal(resumed.attempt.id,draft.id);
        await request(privateStart+'/'+draft.id,answer({57:'My version'}));
        assert.equal((await request('papers/'+privateId)).attempt,null);
        const [privatePaper] = await db.collection('private_papers').find().toArray();
        const {sheet,count,revision} = privatePaper;
        const pub = db.collection('exam_papers');
        const published = {exam:'cet6',year:2023,title:'Practice',state:'published',sheet,count,revision,published_count:count};
        await pub.insertOne({...published,digest:'partial',published_count:count-1});
        assert.deepEqual((await request(url)).years,[2026,2024]);
        assert.equal((await request(catalog('cet6','reading','&year=2023'))).items[0].focus,'reading');
        await pub.insertOne({...published,digest:'complete'});
        assert.equal((await request(catalog('cet6','whole','&year=2023'))).items.length,1);
        await pub.updateMany({},{$set:{state:'draft'}});
        assert.deepEqual((await request(catalog('cet6','reading'))).years,[2026,2024]);
    });
});
