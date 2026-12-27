import {lazy, Suspense, useEffect, useState, type ReactNode} from 'react';
import {examNames, paperKinds} from '../../shared/exam-paper.mjs';
import {ReadingCredit} from './ReadingCredit';
import {api, message, type Attribution, type Session} from './api';
import {lazyWithRetry} from './lazy';
import type {PrivateOriginal} from './PaperEditor';
import {postgraduateTypes} from './postgraduate';
import {Icon} from './Icons';
import {navigate, useLocation} from './router';
import {useResource} from './useResource';
import {MistakeReview, PaperMistakes, type Mistake} from './PaperMistakes';
import {StudentPaper} from './PaperTraining';
import type {Sheet} from './ExamSheet';
import type {Attempt} from './usePaperAttempt';

const PrivateEditor = lazy(()=>import('./PaperEditor').then(m=>({default:m.PrivateEditor})));
const PaperVocabulary = lazyWithRetry(()=>import('./PaperVocabulary'));
const privateHome = '/exams?library=private';

type Item = {
    _id: string; revision: number; exam: keyof typeof examNames|'personal'; year: number; kind?:'bank'|'longMatch'|'cloze'|'matching'|'reading'; attribution?:Attribution;
    title: string; edition: string; published_count: number; progress:'active'|'submitted'|'drilling'|null; private?:boolean;
};
type PublicItem = Item & {exam:keyof typeof examNames; private?:false};
type PrivateItem = Omit<PublicItem,'private'|'published_count'|'progress'> & {
    private:true; version:number; ready:boolean; kinds:string[]; issues:number; count:number; progress?:Item['progress'];
};
type Listing = {items:(PublicItem|PrivateItem)[]; pages:number; total:number; years:number[]};

export function ExamLibraryLink() {
    const params = new URLSearchParams(useLocation().search);
    if (params.has('paper') || params.has('mistakes') || params.has('words')) return null;
    const mine = params.get('library')==='private';
    return <nav className="exam-shortcuts" aria-label="试卷和词汇">
        <a href={'/exams?words='+(mine?'private':'public')}>真题词频</a>
        <a href="/exams?words=queue">复练清单</a>
        <a className="button subtle" href={mine?'/exams':privateHome}>
            {mine ? <><Icon name="previous" size={16}/>返回考试训练</> : <>我的私密题库 <Icon name="arrow" size={16}/></>}
        </a>
    </nav>;
}
function PaperDetail({path, back, version, owner, drill}: {drill:boolean; owner:string; path:string; back:string; version:number}) {
    const {value,status} = useResource<Item & Sheet & {mistake?:Mistake;attempt:Attempt|null}>(path, String(version));
    const [local,setLocal] = useState<{base:typeof value; result:Attempt}>();
    // A refreshed publication or cleared history must not inherit the previous tab's answers.
    const attempt = local && local.base===value ? local.result : value?.attempt ?? null;
    return <section className="desk-panel exam-detail">
        <div className="desk-head"><a data-route-back href={back}><Icon name="previous" size={16}/>{back.includes('mistakes=') ? '返回错题本' : back.includes('library=private') ? '返回私密题库' : '返回试卷库'}</a>
            <span>{value?.mistake ? '错题解析' : drill ? '错题复练' : attempt ? attempt.score ? '作答结果' : '第 '+attempt.run+' 次作答' : '试卷预览'}</span></div>
        {status || (value && <>
            <h2>{value.title}</h2>
            <p className="muted small">{value.private && '私密试卷 · '}{value.exam==='personal'?'个人短文':examNames[value.exam]} · {value.year} 年{value.edition && ' · ' + value.edition} · {value.sections.reduce((sum,s)=>sum+s.questions.length,0)} 题</p>
            {value.attribution && <div className="reading-credit small"><ReadingCredit source={value.attribution}/></div>}
            {value.mistake ? <MistakeReview sheet={value} mistake={value.mistake}/> :
            <StudentPaper owner={owner} key={value.revision} paperId={value._id} drill={drill} revision={value.revision}
                sheet={value} attempt={attempt} onAttempt={result=>{
                    setLocal({base:value,result});
                    document.querySelector('.exam-detail')?.scrollIntoView({block:'start'});
                }}/> }
        </>)}
    </section>;
}

function trainingAction(item:{progress?:Item['progress']}) {
    return item.progress==='active'?'继续作答':item.progress==='drilling'?'继续复练':item.progress==='submitted'?'查看成绩':'开始练习';
}

function PostgraduateTraining({version,params}:{version:number; params:URLSearchParams}) {
    type SetItem = Item & {type:keyof typeof postgraduateTypes; minutes:number};
    const {value,status} = useResource<{items:SetItem[]}>('/postgraduate',String(version));
    const exam = (params.get('pg') ?? params.get('exam'))==='postgraduate2'?'postgraduate2':'postgraduate1';
    function switchExam(key:string) {
        const next = new URLSearchParams(params);
        next.set('pg',key);
        navigate('/exams?'+next,{replace:true,scroll:false});
    }
    const items = value?.items.filter(p=>p.exam===exam) ?? [];
    return <section className="desk-panel pg-training">
        <div className="desk-head">
            <h2><Icon name="paper" size={21}/>考研英语专项</h2>
            <div className="exam-modes">
                <button aria-pressed={exam==='postgraduate1'} onClick={()=>switchExam('postgraduate1')}>英语一</button>
                <button aria-pressed={exam==='postgraduate2'} onClick={()=>switchExam('postgraduate2')}>英语二</button>
            </div>
        </div>
        {status || <div className="pg-sets">{items.map(item=>{
            const link = new URLSearchParams(params);
            link.set('pg',exam);
            link.set('paper',item._id);
            link.set('v',String(item.revision));
            if (item.progress==='drilling') link.set('drill','1');
            return <a key={item._id} data-type={item.type} href={'/exams?'+link}>
                <div><strong>{item.kind==='matching' && '新题型 · '}{postgraduateTypes[item.type]}</strong>
                    <small>{item.kind==='reading' && '4 篇 · '}{item.published_count} 题 · {item.minutes} 分钟</small></div>
                <span>{item.title}</span>
                <b>{trainingAction(item)} <Icon name="arrow" size={16}/></b>
            </a>;
        })}</div>}
        <small>原创练习 · 开始前可调整时长或切换自由练习</small>
    </section>;
}

function CetTraining({version,initial}:{version:number; initial:string}) {
    const {value,status} = useResource<{items:Item[]}>('/cet',String(version));
    const [exam,setExam] = useState(initial==='cet6'?'cet6':'cet4');
    const personal = value?.items.filter(item=>item.exam==='personal') ?? [];
    function link(item:Item) {
        return '/exams?paper='+item._id+'&v='+item.revision+'&cet='+exam+(item.progress==='drilling'?'&drill=1':'');
    }
    return <section className="desk-panel cet-training">
        <div className="desk-head">
            <h2><Icon name="paper" size={21}/>四六级阅读专项</h2>
            <div className="exam-modes">
                <button aria-pressed={exam==='cet4'} onClick={()=>setExam('cet4')}>四级</button>
                <button aria-pressed={exam==='cet6'} onClick={()=>setExam('cet6')}>六级</button>
            </div>
        </div>
        {status || <div className="cet-sets">{value?.items.filter(item=>item.exam===exam).map(item=>
            <a key={item._id} href={link(item)}>
                <small>{exam==='cet4'?'CET-4':'CET-6'}　原创训练 · 10 题 · {item.kind==='bank'?10:15} 分钟</small>
                <strong>{item.kind==='bank'?'选词填空 · 15 选 10':'长篇阅读匹配'}</strong>
                <span>{item.title}</span>
                <b>{trainingAction(item)} <Icon name="arrow" size={16}/></b>
            </a>)}</div>}
        {!!personal.length && <details className="cet-personal">
            <summary>最近的个人短文练习（{personal.length}）</summary>
            {personal.map(item=><a className="exam-row" key={item._id} href={link(item)}>
                <span>15 选 10</span><strong>{item.title}</strong><span>{trainingAction(item)} <Icon name="arrow" size={16}/></span>
            </a>)}
        </details>}
    </section>;
}

function PrivateRow({item,link,busy,edit,remove}:{
    item:PrivateItem; link:string; busy:boolean; edit:()=>void; remove:()=>void;
}) {
    const locked = item.progress==='active' || item.progress==='drilling';
    const kinds = item.kinds.includes('whole') ? '整卷' : item.kinds.map(k=>paperKinds[k]).join(' · ');
    return <article className="exam-row private-row">
        <span className="exam-year">{item.year}</span>
        <span><strong>{item.title}</strong>
            <small>{examNames[item.exam]}{item.edition && ' · '+item.edition}{kinds && ' · '+kinds} · {item.count} 题</small>
            {!item.ready && <small className="private-draft">草稿 · {item.issues?item.issues+' 处待核对':'待确认入库'}</small>}
            {locked && <small>交卷后可编辑原卷。</small>}
        </span>
        <div className="private-actions">
            {item.ready ? <>
                <a href={link} className="button subtle">{trainingAction(item)} <Icon name="arrow" size={16}/></a>
                {!locked && <button className="text-button" disabled={busy} onClick={edit}>编辑</button>}
            </> : <button className="button subtle" disabled={busy} onClick={edit}>继续编辑</button>}
            <button className="text-button" disabled={busy} onClick={remove}>删除</button>
        </div>
    </article>;
}

function Library({params,version}: {params: URLSearchParams; version:number}) {
    const mine = params.get('library')==='private';
    const page = Number(params.get('page') || 1);
    const exam = params.get('exam') ?? '';
    const year = params.get('year') ?? '';
    const q = params.get('q') ?? '';
    const kind = params.get('kind') ?? '';
    const [editor,setEditor] = useState<{original?:PrivateOriginal; sample?:boolean}>();
    const [refresh,setRefresh] = useState(0);
    const [busy,setBusy] = useState(false);
    const [error,setError] = useState('');
    const [notice,setNotice] = useState('');
    const {value, status} = useResource<Listing>((mine?'/private-papers?':'/papers?') + params,version+':'+refresh);
    function change(key: string, field: string) {
        const next = new URLSearchParams(params);
        if (field) next.set(key,field);
        else next.delete(key);
        if (key !== 'page') next.delete('page');
        navigate('/exams' + (next.size ? '?' + next : ''), {replace:true,scroll:false});
    }
    async function manage(item:PrivateItem,remove=false) {
        if (busy) return;
        if (remove && !window.confirm('永久删除「'+item.title+'」及其附图、所有版本的作答记录和错题？此操作无法撤销。')) return;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            if (remove) {
                await api('/private-papers',{body:{action:'delete',id:item._id,version:item.version,confirmed:true}});
                if (page>1 && value?.items.length===1) change('page',String(page-1));
                setNotice('已删除试卷和作答记录。');
                setRefresh(v=>v+1);
            } else {
                setEditor({original:await api<PrivateOriginal>('/private-papers/'+item._id)});
            }
        } catch (err) {
            setError(message(err));
            setRefresh(v=>v+1);
        } finally {
            setBusy(false);
        }
    }
    const filtered = Boolean(exam || year || q || kind || page>1);
    const years = value?.years ?? [];
    return <section className={'desk-panel exam-library'+(mine?' private-library':'')}>
        <div className="desk-head"><h2><Icon name="paper" size={21}/>{mine?'我的私密题库':'试卷库'}</h2>
            {value && <span className="library-total">共 {value.total} 份试卷</span>}
            {mine ? <button className="button primary" disabled={busy} onClick={()=>{
                setError('');setNotice('');setEditor({});
            }}><Icon name="plus" size={16}/>导入试卷</button> :
                <a className="button subtle" href="/exams?mistakes=all">个人错题本 <Icon name="arrow" size={16}/></a>}</div>
        {mine && <div className="private-info muted small">
            <span>只有你能看到这些试卷。可以先存草稿，补齐答案后再练习。</span>
            <a href={privateHome+'&mistakes=all'}>私密试卷错题本 <Icon name="arrow" size={15}/></a>
        </div>}
        <form className="exam-filters" onSubmit={e=>{
            e.preventDefault();
            change('q',String(new FormData(e.currentTarget).get('q')).trim());
        }}>
            <select aria-label="筛选考试" value={exam} onChange={e=>change('exam',e.target.value)}>
                <option value="">全部考试</option>
                {Object.entries(examNames).map(([key,name])=><option key={key} value={key}>{name}</option>)}
            </select>
            <select aria-label="筛选年份" value={year} onChange={e=>change('year',e.target.value)}>
                <option value="">全部年份</option>
                {year && !years.includes(Number(year)) && <option>{year}</option>}
                {years.map(y=><option key={y} value={y}>{y} 年</option>)}
            </select>
            {mine && <select aria-label="筛选题型" value={kind} onChange={e=>change('kind',e.target.value)}>
                <option value="">全部题型</option>
                {Object.entries(paperKinds).map(([key,name])=><option key={key} value={key}>{name}</option>)}
            </select>}
            <div><input key={q} type="search" name="q" defaultValue={q} maxLength={100} aria-label="试卷名称或卷别" placeholder="搜索名称或卷别"/>
                <button className="button subtle" aria-label="搜索试卷"><Icon name="search" size={18}/></button></div>
            {filtered && <a href={mine?privateHome:'/exams'}>清空筛选</a>}
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        {notice && <p className="library-notice small" role="status">{notice}</p>}
        {status || (value && (value.items.length ? <>
            {value.items.map(item => {
                const link = new URLSearchParams(params);
                link.set('paper',item._id);
                link.set('v',String(item.revision));
                if (item.progress==='drilling') link.set('drill','1');
                if (item.private) return <PrivateRow key={item._id} item={item} link={'/exams?'+link} busy={busy}
                    edit={()=>void manage(item)} remove={()=>void manage(item,true)}/>;
                return <a className="exam-row" key={item._id} href={'/exams?' + link}>
                    <span className="exam-year">{item.year}</span>
                    <span><strong>{item.title}</strong><small>{examNames[item.exam]}{item.edition && ' · ' + item.edition} · {item.published_count} 题</small></span>
                    <span>{item.progress==='drilling' ? '继续复练' : item.progress==='active' ? '继续作答' : item.progress==='submitted' ? '查看成绩' : '查看试卷'} <Icon name="arrow" size={17}/></span>
                </a>;
            })}
            {value.pages>1 && <div className="exam-pager">
                <button className="text-button" disabled={page<=1} onClick={()=>change('page',String(page-1))}>上一页</button>
                <span>{page} / {value.pages}</span>
                <button className="text-button" disabled={page>=value.pages} onClick={()=>change('page',String(page+1))}>下一页</button>
            </div>}
        </> : mine && !filtered ? <div className="private-empty">
            <h3>导入第一份真题</h3>
            <p>粘贴题面，或选择文字版 PDF、Markdown、TXT 文件。可导入整卷、专项或单篇阅读。</p>
            <button className="text-button" onClick={()=>setEditor({sample:true})}>查看录入示例 <Icon name="arrow" size={16}/></button>
        </div> : <p className="exam-empty">{filtered ? '没有符合条件的试卷，请调整筛选条件。' : '暂无已发布的试卷。你可以先从下方的分级阅读开始练习。'}</p>))}
        {mine && editor && <Suspense fallback={<p role="status">正在打开编辑器…</p>}>
            <PrivateEditor {...editor} close={()=>setEditor(undefined)} saved={ready=>{
                if (!editor.original || page>1) navigate(privateHome,{replace:true,scroll:false});
                setNotice(ready?'已保存到私密题库。':'已保存草稿，可随时继续编辑。');
                setEditor(undefined);
                setRefresh(v=>v+1);
            }}/>
        </Suspense>}
    </section>;
}

export function ExamPapers({children,owner,mode}: {children:ReactNode; owner:string; mode:Session['mode']}) {
    const {search} = useLocation();
    const [version, setVersion] = useState(0);
    useEffect(() => {
        function refresh() {if (!document.hidden) setVersion(v=>v+1);}
        document.addEventListener('visibilitychange',refresh);
        return () => document.removeEventListener('visibilitychange',refresh);
    },[]);
    const query = new URLSearchParams(search);
    if (query.has('words')) return <Suspense fallback={<p role="status">正在打开真题词汇…</p>}>
        <PaperVocabulary key={owner+mode+search} params={query} version={version} mode={mode}/>
    </Suspense>;
    const params = new URLSearchParams();
    const mine = query.get('library')==='private';
    if (mine) {
        params.set('library','private');
        if (query.get('kind')) params.set('kind',query.get('kind')!);
    }
    for (const field of ['exam','year','q','page','cet','pg']) {
        const value = query.get(field);
        if (value) params.set(field,value);
    }
    const book = query.get('mistakes');
    if (book) {
        params.set('mistakes',book);
        if (query.has('state')) params.set('state',query.get('state')!);
    }
    const id = query.get('paper');
    if (id) {
        const search = new URLSearchParams();
        if (query.has('v')) search.set('revision',query.get('v')!);
        const drill = query.get('drill')==='1';
        if (drill) search.set('drill','1');
        if (query.has('mistake')) search.set('mistake',query.get('mistake')!);
        const path = '/papers/' + (/^[0-9a-f]{24}$/i.test(id) ? id : 'invalid') + (search.size?'?'+search:'');
        return <PaperDetail owner={owner} key={owner+path} drill={drill} version={version} path={path} back={'/exams'+(params.size?'?'+params:'')}/>;
    }
    if (book) return <PaperMistakes key={owner} params={params} version={version}/>;
    if (mine) return <Library key={owner} version={version} params={params}/>;
    return <><PostgraduateTraining version={version} params={params}/>
        <CetTraining version={version} initial={params.get('cet') ?? params.get('exam') ?? ''}/>
        <Library params={params} version={version} key={owner+search}/>{children}</>;
}
