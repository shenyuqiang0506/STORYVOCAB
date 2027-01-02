import {lazy, Suspense, useEffect, useState, type ReactNode} from 'react';
import {examNames, paperKinds} from '../../shared/exam-paper.mjs';
import {ReadingCredit} from './ReadingCredit';
import {api, message, type Attribution, type Session} from './api';
import {lazyWithRetry} from './lazy';
import type {PrivateOriginal} from './PaperEditor';
import {ExamTraining, tracks, trainingAction, trainingTitle} from './ExamTraining';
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
    _id: string; revision: number; exam: keyof typeof examNames|'personal'; year: number; kind?:string; attribution?:Attribution;
    title: string; edition: string; published_count: number; progress:'active'|'submitted'|'drilling'|null; private?:boolean;
};
type PublicItem = Item & {exam:keyof typeof examNames; private?:false};
type PrivateItem = Omit<PublicItem,'private'|'published_count'|'progress'> & {
    private:true; version:number; ready:boolean; kinds:string[]; issues:number; count:number; progress?:Item['progress'];
};
type Listing = {items:(PublicItem|PrivateItem)[]; pages:number; total:number; years:number[]};

export function ExamLibraryLink() {
    const params = new URLSearchParams(useLocation().search);
    if (params.has('paper') || (params.has('mistakes') && params.get('topic')!=='mistakes') || params.has('words')) return null;
    const library = params.get('library');
    return <nav className="exam-shortcuts" aria-label="试卷和词汇">
        {library && <a href="/exams"><Icon name="previous" size={16}/>返回考试训练</a>}
        {library!=='public' && <a href="/exams?library=public">试卷库</a>}
        <a href="/exams?mistakes=all">个人错题本</a>
        {library && <a href={'/exams?words='+(library==='private'?'private':'public')}>真题词频</a>}
        {library!=='private' && <a className="button subtle" href={privateHome}>我的私密题库 <Icon name="arrow" size={16}/></a>}
    </nav>;
}

function PaperDetail({path, back, version, owner, drill}: {drill:boolean; owner:string; path:string; back:string; version:number}) {
    const [refresh,setRefresh] = useState(0);
    const {value,status} = useResource<Item & Sheet & {mistake?:Mistake;attempt:Attempt|null}>(path,version+':'+refresh);
    const {search} = useLocation();
    useEffect(()=>{
        if (!value?.attempt || drill || value.mistake) return;
        const params = new URLSearchParams(search);
        if (!value.attempt.score && params.get('focus')!==(value.focus ?? null)) {
            if (value.focus) params.set('focus',value.focus);
            else params.delete('focus');
        } else if (params.has('run') && !value.history?.newer) {
            params.delete('run');
        } else return;
        navigate('/exams?'+params,{replace:true,scroll:false});
    },[value,drill,search]);
    function record(run:number) {
        const params = new URLSearchParams(search);
        params.set('run',String(run));
        return '/exams?'+params;
    }
    const [local,setLocal] = useState<{base:typeof value; result:Attempt}>();
    // A refreshed publication or cleared history must not inherit the previous tab's answers.
    const attempt = local && local.base===value ? local.result : value?.attempt ?? null;
    return <section className="desk-panel exam-detail">
        <div className="desk-head"><a data-route-back href={back}><Icon name="previous" size={16}/>{back.includes('mistakes=') ? '返回错题本' : back.includes('library=private') ? '返回私密题库' : back.includes('library=public') ? '返回试卷库' : '返回专项训练'}</a>
            <span>{value?.mistake ? '错题解析' : drill ? '错题复练' : attempt ? attempt.score ? '作答结果' : '作答中' : '试卷预览'}</span></div>
        {status || (value && <>
            <h2>{trainingTitle(value)}</h2>
            <p className="muted small">{value.private && '私密试卷 · '}{value.exam==='personal'?'个人短文':examNames[value.exam]} · {value.year} 年{value.focus ? ' · '+paperKinds[value.focus] : value.edition && value.kind!=='whole' && ' · ' + value.edition} · {value.sections.reduce((sum,s)=>sum+s.questions.length,0)} 题</p>
            {value.attribution && <div className="reading-credit small"><ReadingCredit source={value.attribution}/></div>}
            {attempt?.score && value.history && <nav aria-label="作答历史" className="training-history">
                {value.history.older && <a href={record(value.history.older)}>上一次作答</a>}
                <span>{new Date(attempt.submitted_at!).toLocaleString('zh-CN')}</span>
                {value.history.newer && <a href={record(value.history.newer)}>下一次作答</a>}
            </nav>}
            {value.mistake ? <MistakeReview sheet={value} mistake={value.mistake}/> :
            <StudentPaper owner={owner} key={value.revision} paperId={value._id} drill={drill} revision={value.revision}
                sheet={value} attempt={attempt} onAttempt={result=>{
                    setLocal({base:value,result});
                    if (result.score && !drill) setRefresh(n=>n+1);
                    document.querySelector('.exam-detail')?.scrollIntoView({block:'start'});
                }}/> }
        </>)}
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

function libraryQuery(params:URLSearchParams) {
    // Changing the active training track should not reset a paper search in progress.
    const filters = new URLSearchParams(params);
    filters.delete('pg');
    filters.delete('cet');
    return filters.toString();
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
    const {value, status} = useResource<Listing>((mine?'/private-papers?':'/papers?') + libraryQuery(params),version+':'+refresh);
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
    const reset = new URLSearchParams(params);
    for (const field of ['exam','year','q','kind','page']) reset.delete(field);
    const years = value?.years ?? [];
    return <section className={'desk-panel exam-library'+(mine?' private-library':'')}>
        <div className="desk-head"><h2>{mine?'我的私密题库':'试卷库'}</h2>
            {value && <span className="library-total">共 {value.total} 份试卷</span>}
            {mine && <button className="button primary" disabled={busy} onClick={()=>{
                setError('');setNotice('');setEditor({});
            }}><Icon name="plus" size={16}/>导入试卷</button>}</div>
        {mine && <div className="private-info muted small">
            <span>只有你能看到这些试卷。可以先存草稿，补齐答案后再练习。</span>
            <a href={privateHome+'&mistakes=all'}>私密试卷错题本 <Icon name="arrow" size={15}/></a>
        </div>}
        <div className="library-options">
            <div className="exam-options-line" role="group" aria-label="筛选考试">
                <button aria-pressed={!exam} onClick={()=>change('exam','')}>全部考试</button>
                {tracks.map(t=><button key={t.key} aria-pressed={exam===t.key} onClick={()=>change('exam',t.key)}>{t.label}</button>)}
            </div>
            {(year || years.length>0) && <div className="exam-options-line" role="group" aria-label="筛选年份">
                <button aria-pressed={!year} onClick={()=>change('year','')}>全部年份</button>
                {[...new Set([...(year?[Number(year)]:[]),...years])].sort((a,b)=>b-a).map(y=>
                    <button key={y} aria-pressed={year===String(y)} onClick={()=>change('year',String(y))}>{y}</button>)}
            </div>}
            {mine && <details open={!!kind}><summary>按题型筛选{kind && ' · '+paperKinds[kind]}</summary>
                <div className="exam-options-line" role="group" aria-label="筛选题型">
                    <button aria-pressed={!kind} onClick={()=>change('kind','')}>全部题型</button>
                    {Object.entries(paperKinds).map(([key,name])=>
                        <button key={key} aria-pressed={kind===key} onClick={()=>change('kind',key)}>{name}</button>)}
                </div>
            </details>}
        </div>
        <form className="exam-filters" onSubmit={e=>{
            e.preventDefault();
            change('q',String(new FormData(e.currentTarget).get('q')).trim());
        }}>
            <div><input key={q} type="search" name="q" defaultValue={q} maxLength={100} aria-label="试卷名称或卷别" placeholder="搜索名称或卷别"/>
                <button className="button subtle" aria-label="搜索试卷"><Icon name="search" size={18}/></button></div>
            {filtered && <a href={'/exams'+(reset.size?'?'+reset:'')}>清空筛选</a>}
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
        </div> : <p className="exam-empty">{filtered ? '没有符合条件的试卷，请调整筛选条件。' : '暂无已发布的试卷。'}</p>))}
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

export function ExamPapers({children,owner,mode,goal}: {children:ReactNode; owner:string; mode:Session['mode']; goal?:string}) {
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
    if (mine || query.get('library')==='public') params.set('library',mine?'private':'public');
    for (const field of ['exam','year','q','page','cet','pg','topic','kind','mistakeKind']) {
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
        for (const key of ['focus','run']) if (query.has(key)) search.set(key,query.get(key)!);
        if (query.has('v')) search.set('revision',query.get('v')!);
        const drill = query.get('drill')==='1';
        if (drill) search.set('drill','1');
        if (query.has('mistake')) search.set('mistake',query.get('mistake')!);
        const path = '/papers/' + (/^[0-9a-f]{24}$/i.test(id) ? id : 'invalid') + (search.size?'?'+search:'');
        return <PaperDetail owner={owner} key={owner+path} drill={drill} version={version} path={path} back={'/exams'+(params.size?'?'+params:'')}/>;
    }
    if (book && params.get('topic')!=='mistakes') return <PaperMistakes key={owner} params={params} version={version}/>;
    if (mine || params.has('library') || (!params.has('topic') && (params.has('q') || params.has('year') || params.has('page')))) {
        return <Library key={owner+libraryQuery(params)} version={version} params={params}/>;
    }
    return <>
        <ExamTraining key={owner} version={version} params={params} goal={goal}/>
        <details className="training-extra"><summary>分级阅读与最近短文</summary>
            <div className="exam-extra">{children}</div>
        </details>
    </>;
}
