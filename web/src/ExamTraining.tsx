import {useState} from 'react';
import {examNames, paperKinds} from '../../shared/exam-paper.mjs';
import {Icon} from './Icons';
import {navigate} from './router';
import {useResource} from './useResource';
import {PaperMistakes} from './PaperMistakes';
import {postgraduateTypes} from './postgraduate';

export const tracks = [
    {key:'cet4', label:'四级'}, {key:'cet6', label:'六级'},
    {key:'postgraduate1', label:'考研英语一'}, {key:'postgraduate2', label:'考研英语二'}
] as const;
type Exam = keyof typeof examNames;
const subjects = [
    ['reading','阅读理解','book'], ['vocabulary','词汇训练','layers'],
    ['translation','翻译','translate'], ['writing','写作','pen'],
    ['whole','整卷模拟','paper'], ['mistakes','错题复练','refresh']
] as const;
type Topic = typeof subjects[number][0];
type Progress = {progress?:'active'|'submitted'|'drilling'|null};
type Entry = Progress & {
    _id:string; title:string; year:number; revision:number; published_count:number; edition:string;
    original?:boolean; kind?:string; private?:boolean; minutes?:number; sections:number; focus:string|null;
    mode?:keyof typeof postgraduateTypes; activeFocus?:string|null;
};
type Catalog = {items:Entry[]; years:number[]; pages:number};

export function trainingAction(item:Progress) {
    return item.progress==='active'?'继续作答':item.progress==='drilling'?'继续复练':item.progress==='submitted'?'查看成绩':'开始练习';
}

function destination(exam:Exam,topic:Topic,kind?:string) {
    const p = new URLSearchParams({exam,topic});
    if (topic==='mistakes') p.set('mistakes','all');
    if (kind) p.set('kind',kind);
    return p;
}

function choose(params:URLSearchParams) {
    navigate('/exams?'+params,{replace:true,scroll:false});
}

function paperLink(from:URLSearchParams, item:Entry) {
    const next = new URLSearchParams(from);
    next.set('paper',item._id);
    next.set('v',String(item.revision));
    const focus = item.progress==='active'?item.activeFocus:item.focus;
    if (item.progress==='drilling') next.set('drill','1');
    else if (focus) next.set('focus',focus);
    return '/exams?'+next;
}

type Resume = Pick<Entry,'_id'|'title'|'revision'> & {exam:Exam|'personal';focus?:string;kind?:string;drill:boolean};

function ResumeLink({version}:{version:number}) {
    const {value} = useResource<{item:Resume|null}>('/exam-training/resume',String(version));
    const item = value?.item;
    if (!item) return null;
    const query = new URLSearchParams({paper:item._id,v:String(item.revision)});
    if (item.drill) query.set('drill','1');
    else if (item.focus) query.set('focus',item.focus);
    return <a className="training-resume" href={'/exams?'+query}>
        <span>{item.exam!=='personal' && item.focus && examNames[item.exam]+' · '+paperKinds[item.focus]+' · '}{trainingTitle(item)}</span>
        <b>{item.drill?'继续复练':'继续作答'} <Icon name="arrow" size={16}/></b>
    </a>;
}

function PersonalBanks({version,from}:{version:number;from:URLSearchParams}) {
    const {value,status} = useResource<{items:(Entry & {exam:Exam|'personal'})[]}>('/cet',String(version));
    const mine = value?.items.filter(item=>item.exam==='personal');
    if (status) return status;
    if (!mine?.length) return null;
    return <details className="cet-personal">
        <summary>个人短文 · 15 选 10（{mine.length}）</summary>
        {mine.map(item=><a className="exam-row" key={item._id} href={paperLink(from,item)}>
            <strong>{item.title}</strong><span>{trainingAction(item)} <Icon name="arrow" size={16}/></span>
        </a>)}
    </details>;
}

function VocabularyLinks({exam}:{exam:Exam}) {
    return <nav aria-label="真题词汇" className="training-words">
        {([['all','真题高频词'],['all&new=1','生词候选'],['all&wrong=1','错题词汇'],['queue','复练清单']] as const)
            .map(([key,label])=><a key={key} href={'/exams?words='+key+'&exam='+exam+'&topic=vocabulary'}>
                {label}<Icon name="open" size={15}/></a>)}
    </nav>;
}

function CatalogRows({version,from,exam,kind}:{version:number;from:URLSearchParams;exam:Exam;kind:string}) {
    const page = Number(from.get('page') || 1);
    const year = from.get('year');
    const filter = new URLSearchParams({exam,kind,page:String(page)});
    if (year) filter.set('year',year);
    const {value,status} = useResource<Catalog>('/exam-training?'+filter,String(version));
    const [more,setMore] = useState(false);
    const years = value?.years ?? [];
    function change(field:'year'|'page',next:string) {
        const p = new URLSearchParams(from);
        if (field==='year') p.delete('page');
        if (next) p.set(field,next); else p.delete(field);
        choose(p);
    }
    if (!value || status) return status;
    return <>
        {(years.length>1 || year) && <div className="exam-options-line" role="group" aria-label="训练年份">
            <button aria-pressed={!year} onClick={()=>change('year','')}>全部年份</button>
            {years.filter((y,i)=>more || i<6 || year===String(y)).map(y=>
                <button key={y} aria-pressed={year===String(y)} onClick={()=>change('year',String(y))}>{y}</button>)}
            {years.length>6 && <button aria-expanded={more} onClick={()=>setMore(!more)}>{more?'收起':'更多年份'}</button>}
        </div>}
        {value.items.length ? value.items.map(item=>{
            const other = item.progress==='active' && item.activeFocus!==item.focus;
            const subjective = kind==='translation' || kind==='writing';
            const action = other ? '继续'+(item.activeFocus?paperKinds[item.activeFocus]:'整卷') :
                item.progress==='submitted' && subjective?'查看原稿':trainingAction(item);
            const edition = item.original ? '原创' : (item.private?'私密':'公开')+(item.edition?' · '+item.edition:'');
            const title = item.original ? trainingTitle({...item,exam,focus:other?item.activeFocus:item.focus}) : item.title;
            return <a className="training-row" key={item._id} href={paperLink(from,item)} data-progress={item.progress}>
                <div>
                    <strong>{item.mode && postgraduateTypes[item.mode]+' · '}{title}</strong>
                    <small>{item.year} 年 · {edition} · {other ? '本卷有未完成的作答' : <>
                        {kind==='reading' && item.sections+' 篇 · '}{item.published_count} 题
                        {item.minutes && ' · '+item.minutes+' 分钟'}</>}</small>
                </div>
                <b>{action}<Icon name="arrow" size={16}/></b>
            </a>;
        }) : <p className="exam-empty">该年份暂无练习。<button className="text-button" onClick={()=>change('year','')}>查看全部年份</button></p>}
        {value.pages>1 && <div className="exam-pager">
            <button className="text-button" disabled={page<=1} onClick={()=>change('page',String(page-1))}>上一页</button>
            <span>{page} / {value.pages}</span>
            <button className="text-button" disabled={page>=value.pages} onClick={()=>change('page',String(page+1))}>下一页</button>
        </div>}
    </>;
}

export function trainingTitle({title,exam,focus,kind}:{title:string;exam:Exam|'personal';focus?:string|null;kind?:string}) {
    if (exam!=='personal' && kind==='whole') return (focus && originalTask[exam][focus]) || examNames[exam]+'模拟卷';
    return title;
}

const originalTask:Record<Exam,Record<string,string>> = {
    cet4:{reading:'图书馆的推荐书架与工厂预警',translation:'社区图书馆',writing:'如何用好校园图书馆'},
    cet6:{reading:'城市树荫与数字档案',translation:'用声音记录城市变迁',writing:'实践经验与数据解读'},
    postgraduate1:{translation:'种子图书馆',writing:'种子交换通知与看图作文'},
    postgraduate2:{translation:'换个角度看小镇',writing:'邀请邮件与图表作文'}
};

export function ExamTraining({version,params,goal}:{version:number;params:URLSearchParams;goal?:string}) {
    const track = tracks.find(t=>t.key===params.get('pg') || t.key===params.get('cet'))
        ?? tracks.find(t=>t.key===params.get('exam')) ?? tracks.find(t=>goal?.endsWith(t.label)) ?? tracks[0];
    const exam = track.key;
    const cet = exam.startsWith('cet');
    const topic = subjects.find(([key])=>key===params.get('topic'))?.[0] ?? 'reading';
    const kinds = topic==='reading' ? (cet?['reading','longMatch']:['reading','matching']) :
        topic==='vocabulary' ? [cet?'bank':'cloze'] : [topic];
    const kind = kinds.find(k=>k===params.get('kind')) ?? kinds[0];
    const from = destination(exam,topic,kinds.length>1?kind:undefined);
    for (const k of ['year','page','state','mistakeKind']) if (params.get(k)) from.set(k,params.get(k)!);
    const headings:Record<string,string> = {
        longMatch:'长篇阅读匹配',matching:'新题型',reading:cet?'仔细阅读':'阅读理解',
        cloze:'完形填空',bank:'选词填空 · 15 选 10',whole:'整卷模拟',
        translation:cet?'汉译英':exam==='postgraduate1'?'英译汉 · 句子翻译':'英译汉 · 短文翻译',
        writing:cet?'短文写作':'写作 · 小作文与大作文'
    };
    return <section className="desk-panel exam-training" aria-labelledby="training-title">
        <div className="desk-head">
            <h2 id="training-title">专项训练</h2>
            <div role="group" aria-label="选择专项考试" className="switches training-menu">
                {tracks.map(({key,label})=><button key={key} type="button" aria-pressed={exam===key}
                    onClick={()=>choose(destination(key,topic))}>{label}</button>)}
            </div>
        </div>
        {!params.has('topic') && <ResumeLink version={version}/>}
        <div className="training-layout">
            <div className="training-topics" role="group" aria-label="训练项目">
                {subjects.map(([key,label,icon])=><button key={key} aria-pressed={topic===key}
                    onClick={()=>choose(destination(exam,key))}><Icon name={icon} size={19}/>{label}</button>)}
            </div>
            <div className="training-content" key={exam+topic}>
                {topic==='mistakes' ? <PaperMistakes embedded params={from} version={version}/> : <>
                    {topic==='vocabulary' && <VocabularyLinks exam={exam}/>}
                    {kinds.length>1 ? <div className="training-types" role="group" aria-label="阅读题型">
                        {kinds.map(k=><button key={k} aria-pressed={kind===k} onClick={()=>choose(destination(exam,topic,k))}>
                            {headings[k]}</button>)}
                    </div> : <h3>{headings[kind]}</h3>}
                    <CatalogRows key={from.toString()} {...{version,from,exam,kind}}/>
                    {kind==='bank' && <PersonalBanks {...{version,from}}/>}
                </>}
            </div>
        </div>
    </section>;
}
