import {badInput} from './errors.mjs';
import {paperQuery} from './paper-input.mjs';

const skills = ['reading','translation','writing','bank','longMatch','cloze','matching'];
const size = 8;

// A section is a server-defined set. Clients cannot request arbitrary question numbers or keys.
export function focusedSections(sheet, focus) {
    if (focus == null) return sheet;
    if (!skills.includes(focus)) throw badInput('请选择有效的专项。');
    const sections = sheet.filter(s=>s.kind===focus);
    if (!sections.length || sections.length===sheet.length) throw badInput('本卷没有可单独练习的该类题目。');
    return sections;
}

export function registerExamCatalog(app,db,authorize,training,originals) {
    // The landing page can resume the latest visible draft, including one in another exam.
    app.get('/api/exam-training/resume',authorize,async (req,res)=>{
        const {user_id,history_version} = req.session;
        const owner = {user_id,history_version};
        await training.expire(owner);
        const pending = await Promise.all(['paper_attempts','paper_drills'].map(async (collection,i)=>{
            const projection = {paper_id:1,revision:1,focus:1,started_at:1};
            const rows = await db.collection(collection).find({...owner,submitted_at:null},{projection})
                .sort({started_at:-1}).limit(8).toArray();
            return rows.map(row=>({...row,drill:i===1}));
        }));
        const latest = pending.flat().sort((a,b)=>b.started_at-a.started_at);
        if (!latest.length) return res.json({item:null});
        const ids = latest.map(row=>row.paper_id);
        const projection = {exam:1,title:1,revision:1};
        const sources = await Promise.all([
            db.collection('exam_papers').find({_id:{$in:ids},state:'published','sheet.0':{$exists:true}},{projection}).toArray(),
            db.collection('private_papers').find({...owner,_id:{$in:ids},ready:true},{projection}).toArray(),
            db.collection('cet_training').find({...owner,_id:{$in:ids}},{projection}).toArray()
        ]);
        const byId = new Map([...originals,...sources.flat()].map(p=>[String(p._id),p]));
        for (const {paper_id,revision,focus,drill} of latest) {
            const paper = byId.get(String(paper_id));
            if (paper && paper.revision===revision) {
                return res.json({item:{_id:paper_id,title:paper.title,exam:paper.exam,kind:paper.kind,revision,focus,drill}});
            }
        }
        res.json({item:null});
    });
    app.get('/api/exam-training',authorize,async (req,res)=>{
        const {filter,page} = paperQuery(req.query);
        const {exam,year} = filter;
        const {kind} = req.query;
        if (!exam || !(exam.startsWith('cet') ? ['reading','translation','writing','whole','bank','longMatch']
            : ['reading','translation','writing','whole','cloze','matching']).includes(kind)) {
            throw badInput('请选择考试和对应的专项。');
        }
        const whole = kind==='whole';
        // A partial publication must never be labelled as a complete mock exam.
        const match = {exam,...(whole ? {'sheet.kind':{$all:['reading','translation','writing']},
            $expr:{$eq:['$count','$published_count']}} : {'sheet.kind':kind})};
        const {user_id,history_version} = req.session;
        const projection = {exam:1,year:1,title:1,edition:1,revision:1,private:1,
            parts:{$map:{input:'$sheet',as:'part',in:{kind:'$$part.kind',mode:'$$part.mode',count:{$size:'$$part.questions'}}}}};
        const from = visibility=>[{$match:{...visibility,...match}},{$project:projection}];
        const [result] = await db.collection('exam_papers').aggregate([
            ...from({state:'published'}),
            {$unionWith:{coll:'private_papers',pipeline:from({user_id,history_version,ready:true})}},
            {$facet:{
                years:[{$group:{_id:'$year'}}],
                list:[...(year?[{$match:{year}}]:[]),{$sort:{year:-1,_id:-1}},
                    {$skip:(page-1)*size},{$limit:size}],
                total:[...(year?[{$match:{year}}]:[]),{$count:'count'}]
            }}
        ]).toArray();
        const builtins = originals.filter(p=>p.exam===exam && (p.kind===kind ||
            (p.kind==='whole' && ['translation','writing',...(exam.startsWith('cet')?['reading']:[])].includes(kind))));
        const years = new Set([...result.years.map(y=>y._id),...builtins.map(p=>p.year)]);
        const samples = page===1 ? builtins.filter(p=>!year || p.year===year).map(p=>({
            _id:p._id,exam:p.exam,year:p.year,title:p.title,edition:p.edition,revision:p.revision,
            original:true,kind:p.kind,minutes:p.minutes,parts:p.sheet.map(s=>({kind:s.kind,mode:s.mode,count:s.questions.length}))
        })) : [];
        const items = [...samples,...result.list].map(({parts,...item})=>{
            const subset = whole ? parts : parts.filter(s=>s.kind===kind);
            const focus = subset.length===parts.length ? null : kind;
            return {...item,focus,mode:subset[0].mode,minutes:focus?undefined:item.minutes,
                sections:subset.length,published_count:subset.reduce((n,s)=>n+s.count,0)};
        });
        await training.addProgress(req.session,items);
        res.json({items,years:[...years].sort((a,b)=>b-a),pages:Math.max(1,Math.ceil((result.total[0]?.count ?? 0)/size))});
    });
}
