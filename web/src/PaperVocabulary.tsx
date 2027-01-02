import {Suspense, useEffect, useId, useMemo, useRef, useState} from 'react';
import {normalizeWord, segmentText} from '../../shared/cloze.mjs';
import {examNames} from '../../shared/exam-paper.mjs';
import {api, masteryLabels, message, type Reviews, type Session} from './api';
import {queryWordStatuses, type WordStatus} from './wordStatus';
import {FlashPractice} from './FlashPractice';
import {Icon} from './Icons';
import {ChunkBoundary, lazyWithRetry} from './lazy';
import {navigate} from './router';
import {useResource} from './useResource';
import './paper-vocabulary.css';

const Dictionary = lazyWithRetry(()=>import('./Dictionary').then(m=>({default:m.Dictionary})));
const scopes = {all:'全部',public:'公开',private:'私密',training:'原创',queue:'复练清单'};
const states = {learned:'墨墨已学',unlearned:'墨墨未学',unknown:'状态未知'};
const categories = {all:'全部词汇',new:'生词候选',wrong:'错题词汇',pending:'待订正',selected:'已选'};
type Scope = keyof typeof scopes;
type Category = keyof typeof categories;
type Stat = {exam:keyof typeof examNames;year:number;count:number};
type Source = Omit<Stat,'count'> & {
    paper_id:string;revision:number;scope:Scope;title:string;edition:string;section:string;
    label:string;number?:number;numbers:number[];en:string;surface:string;
};
type Term = {
    word:string;meaning:string|null;forms:string[];frequency:number;papers:number;stats:Stat[];
    wrong:number;pending:number;source:Source;queued:boolean;
};
type Listing = {title?:string;items:Term[];years:number[];paperCount:number};
const pageSize = 30;
function practiceRound(terms:Term[]) {
    return {words:terms.map(t=>t.word),sources:terms.map(({source})=>({id:source.paper_id,revision:source.revision}))};
}
function paperLink(scope:Scope,id:string,revision:string|number) {
    return '/exams?'+(scope==='private'?'library=private&':'')+'paper='+encodeURIComponent(id)+'&v='+encodeURIComponent(revision);
}

function TermDetail({term}:{term:Term}) {
    const {source,stats} = term;
    return <details className="term-detail">
        <summary>查看出处与分年词频</summary>
        <div className="term-stats">{stats.map(s=><span key={s.exam+s.year}>
            {examNames[s.exam]} · {s.year} 年 <b>{s.count} 次</b></span>)}</div>
        <div className="book-example">
            <div className="book-credit">
                <span>{scopes[source.scope]} · {source.year} 年 · {source.section}
                    {source.number && ' · 第 '+source.number+' 题'} · {source.label}</span>
                <a href={paperLink(source.scope,source.paper_id,source.revision)}>
                    {source.title}{source.edition && ' · '+source.edition} <Icon name="open" size={14}/></a>
            </div>
            <p lang="en">{segmentText(source.en,[{word:source.surface}]).map((part,i)=>
                part.group_id ? <mark key={i}>{part.text}</mark> : part.text)}</p>
            {!!source.numbers.length && <small>本卷关联错题 · 第 {source.numbers.join('、')} 题</small>}
        </div>
    </details>;
}

export default function PaperVocabulary({params,mode,version}:{params:URLSearchParams;mode:Session['mode'];version:number}) {
    const scope = params.get('words') as Scope;
    const queue = scope==='queue';
    const paper = params.get('paper');
    const revision = params.get('v') ?? '';
    const exam = params.get('exam') ?? '';
    const year = params.get('year') ?? '';
    const query = new URLSearchParams({scope});
    if (paper) {query.set('paper',paper);query.set('revision',revision);}
    else {
        if (exam) query.set('exam',exam);
        if (year) query.set('year',year);
    }
    const [refresh,setRefresh] = useState(0);
    const refreshKey = version+':'+refresh;
    const {value,status} = useResource<Listing>('/paper-words?'+query,refreshKey);
    const reviews = useResource<Reviews>('/reviews',refreshKey);
    const [category,setCategory] = useState<Category>(params.get('wrong')==='1'?'wrong':params.get('new')==='1'?'new':'all');
    const [state,setState] = useState<WordStatus | ''>('');
    const [filtersOpen,setFiltersOpen] = useState(false);
    const filterId = useId();
    const applied = [!paper && Object.hasOwn(examNames,exam) && examNames[exam as keyof typeof examNames],
        !paper && year && year+' 年',state && states[state]].filter(Boolean);
    const [search,setSearch] = useState('');
    const [selected,setSelected] = useState(new Set<string>());
    const [limit,setLimit] = useState(pageSize);
    const [statuses,setStatuses] = useState<Map<string,WordStatus>>();
    const [busy,setBusy] = useState('');
    const [notice,setNotice] = useState('');
    const [error,setError] = useState('');
    const [round,setRound] = useState<ReturnType<typeof practiceRound>>();
    const [lookup,setLookup] = useState('');
    const pending = useRef<AbortController|null>(null);
    useEffect(()=>()=>pending.current?.abort(),[]);
    const connected = mode==='token' || mode==='oidc' || mode==='fixture';
    const rows = useMemo(()=>{
        const mastery = new Map(reviews.value?.mastery.map(m=>[m.key,m]));
        return (value?.items ?? []).map(term=>{
            const progress = mastery.get(term.word);
            const status = statuses?.get(term.word) ?? 'unknown';
            const candidate = status==='unlearned' || (status==='unknown' && !!reviews.value &&
                progress?.level!=='mastered' && progress?.level!=='familiar');
            return {term,progress,status,candidate};
        });
    },[reviews.value,value,statuses]);
    const needle = normalizeWord(search);
    const chosen = rows.filter(({term})=>selected.has(term.word));
    const counts = {all:rows.length,new:0,wrong:0,pending:0,selected:chosen.length};
    const statusCounts = {learned:0,unlearned:0,unknown:0};
    const matches = rows.filter(({term,candidate,status})=>{
        statusCounts[status]++;
        if (candidate) counts.new++;
        if (term.wrong) counts.wrong++;
        if (term.pending) counts.pending++;
        const inGroup = category==='all' || (category==='new' && candidate) ||
            (category==='wrong' && term.wrong) || (category==='pending' && term.pending) ||
            (category==='selected' && selected.has(term.word));
        return inGroup && (!state || status===state) && (!needle || term.word.includes(needle) ||
            term.forms.some(form=>form.includes(needle)) || term.meaning?.includes(needle));
    });
    const allSelected = matches.length>0 && matches.every(({term})=>selected.has(term.word));
    const url = (where:string,clear=false)=>{
        const next = new URLSearchParams({words:where});
        if (category==='wrong' || category==='new') next.set(category,'1');
        if (!clear && exam) next.set('exam',exam);
        if (!clear && year) next.set('year',year);
        if (params.get('topic')) next.set('topic',params.get('topic')!);
        return '/exams?'+next;
    };
    function clearFilters() {
        setState('');
        setLimit(pageSize);
        if (!paper && (exam || year)) navigate(url(scope,true),{replace:true,scroll:false});
    }
    function filter(key:'exam'|'year',val:string) {
        const next = new URLSearchParams(params);
        if (val) next.set(key,val); else next.delete(key);
        if (key==='exam') next.delete('year');
        for (const k of ['wrong','new']) if (k===category) next.set(k,'1'); else next.delete(k);
        navigate('/exams?'+next,{replace:true,scroll:false});
    }
    function check(words:string[],checked:boolean) {
        const next = new Set(selected);
        for (const word of words) {
            if (checked) next.add(word); else next.delete(word);
        }
        setSelected(next);
        setNotice('');
    }
    async function queryStatus() {
        const controller = new AbortController();
        pending.current=controller;
        setBusy('query');
        setError('');
        const next = new Map<string,WordStatus>();
        try {
            await queryWordStatuses(rows.map(r=>r.term.word),mode,controller.signal,next);
        } catch (err) {
            if (!controller.signal.aborted) setError(message(err)+' 未查到的词保留为状态未知。');
        } finally {
            if (!controller.signal.aborted) {
                setStatuses(next);
                setBusy('');
                setLimit(pageSize);
            }
        }
    }
    async function save() {
        if (busy || !chosen.length) return;
        if (queue && !window.confirm('从复练清单移出已选的 '+chosen.length+' 个词？所有来源一起移出，保留练习成绩。')) return;
        setBusy('save');
        setError('');
        setNotice('');
        const left = new Set(selected);
        try {
            for (let i=0; i<chosen.length; i+=1000) {
                const chunk = chosen.slice(i,i+1000);
                const items = chunk.map(({term:{word,source}})=>queue ? word :
                    {word,paper_id:source.paper_id,revision:source.revision});
                await api('/paper-words',{body:{action:queue?'remove':'add',items}});
                for (const {term} of chunk) left.delete(term.word);
            }
            setNotice(queue?'已移出 '+chosen.length+' 词。':'已保存 '+chosen.length+' 词到复练清单，重复词已合并。');
            if (category==='selected') setCategory('all');
        } catch (err) {
            setError(message(err)+' 未确认的词仍保留勾选。');
        } finally {
            setSelected(left);
            setBusy('');
            setRefresh(v=>v+1);
        }
    }
    const dictionary = lookup && <ChunkBoundary key={lookup} onDismiss={()=>setLookup('')}>
        <Suspense fallback={null}><Dictionary word={lookup} close={()=>setLookup('')}/></Suspense>
    </ChunkBoundary>;
    if (round) return <>
        <FlashPractice {...round} onLookup={setLookup} onPickWords={wrong=>setRound({
            words:wrong,sources:wrong.map(word=>round.sources[round.words.indexOf(word)])
        })}
            onClose={()=>{setRound(undefined);setSelected(new Set());setRefresh(v=>v+1);}}
            onReviewsUpdated={()=>setRefresh(v=>v+1)}/>
        {dictionary}
    </>;
    const fromHub = params.has('topic') && !paper;
    const back = fromHub ? '/exams?exam='+encodeURIComponent(exam)+'&topic='+
        (params.get('topic')==='mistakes'?'mistakes&mistakes=all':'vocabulary') :
        paper ? paperLink(scope,paper,revision)+(params.has('focus')?'&focus='+encodeURIComponent(params.get('focus')!):'') : scope==='private'?'/exams?library=private':'/exams';
    return <section className="desk-panel wordbook paper-vocab">
        <div className="desk-head">
            <a data-route-back href={back}><Icon name="previous" size={16}/>{paper?'返回试卷':!fromHub && scope==='private'?'返回私密题库':'返回考试训练'}</a>
            {paper && <a href={url(scope)}>查看历年词频 <Icon name="arrow" size={16}/></a>}
            {paper && <a className="button subtle" href="/exams?words=queue">复练清单 <Icon name="arrow" size={16}/></a>}
        </div>
        <header className="terms-title">
            <h2>{paper ? value?.title || '本卷词汇' : queue?'真题复练清单':'真题词频'}</h2>
            {value && <span className="small">{value.paperCount} 份试卷 · {rows.length} 词</span>}
        </header>
        {!paper && <nav className="terms-scope" aria-label="词频来源">
            {Object.entries(scopes).map(([key,label])=><a key={key} href={url(key)} aria-current={scope===key?'page':undefined}>{label}</a>)}
        </nav>}
        {!status && rows.length > 0 && <div className="book-tabs" role="group" aria-label="真题词汇分类">
            {(Object.keys(categories) as Category[]).map(key=><button key={key} aria-pressed={key===category}
                onClick={()=>{setCategory(key);setLimit(pageSize);}}>{categories[key]} <span>{counts[key]}</span></button>)}
        </div>}
        {((!status && rows.length > 0) || (!paper && (exam || year))) && <>
            <div className="terms-search">
                <label className="book-search"><Icon name="search" size={17}/><input type="search" aria-label="搜索真题词汇"
                    value={search} placeholder="单词、词形或释义" onChange={e=>{setSearch(e.target.value);setLimit(pageSize);}}/></label>
                <button className="button subtle" type="button" aria-expanded={filtersOpen} aria-controls={filterId}
                    onClick={()=>setFiltersOpen(open=>!open)}>筛选<Icon name="back" size={16}/></button>
            </div>
            <div id={filterId} className="terms-filters" hidden={!filtersOpen}>
                {!paper && <>
                    <div className="exam-options-line" role="group" aria-label="筛选考试">
                        {Object.entries({'':'全部考试',...examNames}).map(([id,label])=>
                            <button key={id} aria-pressed={exam===id} disabled={!!busy} onClick={()=>filter('exam',id)}>{label}</button>)}
                    </div>
                    <div className="exam-options-line" role="group" aria-label="筛选年份">
                        {['',...(value?.years ?? []).map(String)].map(y=>
                            <button key={y} aria-pressed={year===y} disabled={!!busy} onClick={()=>filter('year',y)}>{y || '全部年份'}</button>)}
                    </div>
                </>}
                {!status && rows.length > 0 && <div className="exam-options-line" role="group" aria-label="筛选墨墨状态">
                    {(['',...Object.keys(states)] as (WordStatus | '')[]).map(key=>
                        <button key={key} aria-pressed={state===key} onClick={()=>{setState(key);setLimit(pageSize);}}>
                            {key ? states[key]+' '+statusCounts[key] : '全部墨墨状态'}
                        </button>)}
                </div>}
                {!paper && chosen.length > 0 && <small>切换考试或年份会清空勾选。</small>}
            </div>
            {(filtersOpen || applied.length > 0) && <div className="terms-applied small">
                {filtersOpen ? <span className="muted">{queue?'按原文词形复练，每轮最多 10 词。':
                    '只统计已交卷的当前版本。合并常见词形，略去常用虚词，重做不累加。'}</span> : <span>{applied.join(' · ')}</span>}
                {applied.length > 0 && <button className="text-button" type="button" disabled={!!busy} onClick={clearFilters}>清空筛选</button>}
            </div>}
        </>}
        {status || (value && (!rows.length ? <div className="book-empty">
            <h3>{queue?'当前没有可复练的词':'当前没有可统计的词汇'}</h3>
            <p>{queue?'交卷后，从「本卷词汇」中勾选单词加入清单。':''}作答或错题复练期间，该卷词汇暂时隐藏。</p>
            <a className="button subtle" href={queue?'/exams?words=public':back}>{queue?'去选词':'返回练习'}</a>
        </div> : <>
            {category==='new' && <p className="muted small">墨墨未学，或状态未知且词境中尚未达到「基本掌握」的词。</p>}
            {(category==='wrong'||category==='pending') && <p className="muted small">与错题关联，可能包含已学词。</p>}
            {reviews.status}
            <div className="terms-actions">
                <div className="terms-query small">
                    {connected ? <>
                        <button className="text-button" disabled={!!busy} onClick={()=>void queryStatus()}>
                            {busy==='query'?'正在查询…':statuses?'重新查询墨墨':'查询墨墨状态'}</button>
                        <span>{mode==='fixture'?'模拟学习记录':'仅发送去重排序后的单词'}</span>
                    </> : <span><a href="/account">连接墨墨</a>后可查询学习状态</span>}
                </div>
                <div className="book-tools small">
                    <span role="status">匹配 {matches.length} 词</span>
                    {queue && matches.length>10 && <button className="text-button" disabled={!!busy}
                        onClick={()=>check(matches.slice(0,10).map(r=>r.term.word),true)}>选前 10 词</button>}
                    <button className="text-button" disabled={!!busy || !matches.length}
                        onClick={()=>check(matches.map(r=>r.term.word),!allSelected)}>{allSelected?'取消本组':'全选本组'}</button>
                </div>
            </div>
            {!matches.length && <p className="exam-empty">没有符合条件的词，试试其他分类或学习状态。</p>}
            {matches.slice(0,limit).map(({term,progress,status})=>{
                const {word,frequency,papers,forms} = term;
                const checked = selected.has(word);
                return <article key={word} className="book-row" data-chosen={checked}>
                    <input type="checkbox" aria-label={'选择 '+word} checked={checked} disabled={!!busy} onChange={()=>check([word],!checked)}/>
                    <div className="book-entry">
                        <div className="book-term">
                            <button lang="en" onClick={()=>setLookup(word)}>{word}</button>
                            {forms.some(f=>f!==word) && <span className="book-phonetic" lang="en">{forms.filter(f=>f!==word).join(' · ')}</span>}
                        </div>
                        {term.meaning && <p className="book-meaning">{term.meaning}</p>}
                        <div className="book-meta small">
                            <span data-status={status}>{states[status]}</span>
                            {progress && <span>词境 · {masteryLabels[progress.level]}</span>}
                            {!!term.wrong && <span className="term-wrong">关联 {term.wrong} 道错题 · {term.pending?'待订正 '+term.pending+' 道':'已订正'}</span>}
                            {!queue && term.queued && <span>已在清单</span>}
                        </div>
                        <TermDetail term={term}/>
                    </div>
                    <div className="term-count"><b>{frequency}</b> 次{!paper && <small>{papers} 份卷</small>}</div>
                </article>;
            })}
            {matches.length>limit && <button className="button subtle" onClick={()=>setLimit(v=>v+pageSize)}>加载更多</button>}
        </>))}
        {(!!chosen.length || notice || error) && <div className="book-selection">
            {error && <p className="error" role="alert">{error}</p>}
            {notice && <span className="small" role="status">{notice}</span>}
            {!!chosen.length && !status ? <>
                <span className="small">已选 {chosen.length} 词</span>
                <button className="text-button" disabled={!!busy} onClick={()=>setSelected(new Set())}>清空已选</button>
                <button className={queue?'text-button':'button primary'} disabled={!!busy} onClick={()=>void save()}>
                    {busy==='save'?'保存中…':queue?'批量移出':'加入复练清单'}</button>
                {queue && <button className="button primary" disabled={!!busy} onClick={()=>{
                    setRound(practiceRound(chosen.slice(0,10).map(row=>row.term)));window.scrollTo(0,0);
                }}>{chosen.length>10?'练前 10 词':'开始复练'}</button>}
            </> : <>
                {notice && !queue && <a href="/exams?words=queue">去复练</a>}
                <button className="text-button" onClick={()=>{setNotice('');setError('');}}>关闭</button>
            </>}
        </div>}
        {dictionary}
    </section>;
}
