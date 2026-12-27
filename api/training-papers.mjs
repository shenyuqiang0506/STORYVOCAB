import {ObjectId} from 'mongodb';
import {parsePaper, studentSections, paperSolutions} from '../shared/exam-paper.mjs';
import {cetSamples} from './cet-samples.mjs';
import {postgraduateSamples, englishTwoExample} from './postgraduate-samples.mjs';
import {personalPaper, personalMistakes, registerCetTraining} from './cet-training.mjs';
import {HttpError} from './errors.mjs';
import {privatePaper, privateMistakes} from './private-papers.mjs';

// Stable across reordering. Increase the revision when changing any questions or answers.
const codes = {bank:'01',longMatch:'02',cloze:'11',reading:'12',gap:'13',order:'14',heading:'15',correspondence:'16'};
function original({source,answers,title,exam,kind,minutes}) {
    const {sections,issues,count} = parsePaper(source,answers);
    if (issues.length) throw new Error(title+' '+issues.join(' '));
    const type = sections[0].mode ?? kind;
    const prefix = exam.startsWith('cet')?'ce':'ad';
    const id = '0000000000000000000'+prefix+exam.at(-1)+codes[type];
    const indices = sections.map((_,i)=>i);
    const keys = Object.fromEntries(sections.flatMap(s=>s.questions.map(q=>[q.number,q.answer])));
    const label = kind==='reading'?'阅读理解':sections[0].title;
    return {_id:new ObjectId(id),revision:1,exam,year:2026,title,kind,type,minutes,
        edition:'原创专项 · '+label,published_count:count,sheet:studentSections(sections,indices),
        keys,solutions:paperSolutions(sections,indices,true,false)};
}

const cet = cetSamples.map(original);
const postgraduate = postgraduateSamples.map(original);
const originals = [...cet,...postgraduate];

export function originalSheets(ids) {
    const wanted = new Set(ids.map(String));
    return originals.filter(p=>wanted.has(String(p._id)));
}

export function paperInfo({_id,exam,year,title,edition,kind,type,minutes,revision,published_count,published_at,private:mine}) {
    return {_id,exam,year,title,edition,kind,type,minutes,revision,published_count,published_at,...(mine && {private:true})};
}

export async function trainingPaper(db,session,_id,revision,withImages=false) {
    const item = originals.find(p=>p._id.equals(_id));
    if (item) return revision===undefined || item.revision===revision ? item : null;
    return await privatePaper(db,session,_id,revision,withImages) ?? personalPaper(db,session,_id,revision);
}

export async function trainingMistakes(db,session,ids) {
    const [papers,mine] = await Promise.all([personalMistakes(db,session,ids),privateMistakes(db,session,ids)]);
    return papers.concat(mine,originals.filter(p=>ids.some(id=>p._id.equals(id)))
        .map(p=>({...paperInfo(p),sheet:p.sheet})));
}

export function registerTrainingPapers(app,db,authorize,training) {
    registerCetTraining(app,db,authorize,training,cet.map(paperInfo));
    app.get('/api/postgraduate',authorize,async (req,res)=>{
        const items = postgraduate.map(paperInfo);
        await training.addProgress(req.session,items);
        res.json({items});
    });
}

export function registerPostgraduateExample(app,requireAdmin) {
    app.get('/api/admin/postgraduate-example',requireAdmin,(req,res)=>{
        if (req.query.exam==='postgraduate2' && req.query.type==='whole') return res.json(englishTwoExample());
        const index = postgraduate.findIndex(p=>p.type===req.query.type && p.exam===req.query.exam);
        if (index<0) throw new HttpError(404,'example_missing','找不到该专项示例。');
        const {exam,source,answers,title} = postgraduateSamples[index];
        res.json({exam,source,answers,title});
    });
}
