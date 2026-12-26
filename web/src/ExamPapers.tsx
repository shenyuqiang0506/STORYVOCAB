import {useEffect, useState, type ReactNode} from 'react';
import {examNames} from '../../shared/exam-paper.mjs';
import {Icon} from './Icons';
import {navigate, useLocation} from './router';
import {useResource} from './useResource';
import {MistakeReview, PaperMistakes, type Mistake} from './PaperMistakes';
import {StudentPaper} from './PaperTraining';
import type {Sheet} from './ExamSheet';
import type {Attempt} from './usePaperAttempt';

type Item = {
    _id: string; revision: number; exam: keyof typeof examNames; year: number;
    title: string; edition: string; published_count: number; progress:'active'|'submitted'|'drilling'|null;
};
type Listing = {items: Item[]; pages: number; total: number; years: number[]};
function PaperDetail({path, back, version, owner, drill}: {drill:boolean; owner:string; path:string; back:string; version:number}) {
    const {value,status} = useResource<Item & Sheet & {mistake?:Mistake;attempt:Attempt|null}>(path, String(version));
    const [local,setLocal] = useState<{base:typeof value; result:Attempt}>();
    // A refreshed publication or cleared history must not inherit the previous tab's answers.
    const attempt = local && local.base===value ? local.result : value?.attempt ?? null;
    return <section className="desk-panel exam-detail">
        <div className="desk-head"><a data-route-back href={back}><Icon name="previous" size={16}/>{back.includes('mistakes=') ? '返回错题本' : '返回试卷库'}</a>
            <span>{value?.mistake ? '错题解析' : drill ? '错题复练' : attempt ? attempt.score ? '作答结果' : '第 '+attempt.run+' 次作答' : '试卷预览'}</span></div>
        {status || (value && <>
            <h2>{value.title}</h2>
            <p className="muted small">{examNames[value.exam]} · {value.year} 年{value.edition && ' · ' + value.edition} · {value.sections.reduce((sum,s)=>sum+s.questions.length,0)} 题</p>
            {value.mistake ? <MistakeReview sheet={value} mistake={value.mistake}/> :
            <StudentPaper owner={owner} key={value.revision} paperId={value._id} drill={drill} revision={value.revision}
                sheet={value} attempt={attempt} onAttempt={result=>{
                    setLocal({base:value,result});
                    document.querySelector('.exam-detail')?.scrollIntoView({block:'start'});
                }}/> }
        </>)}
    </section>;
}

function Library({params}: {params: URLSearchParams}) {
    const page = Number(params.get('page') || 1);
    const exam = params.get('exam') ?? '';
    const year = params.get('year') ?? '';
    const q = params.get('q') ?? '';
    const {value, status} = useResource<Listing>('/papers?' + params);
    function change(key: string, field: string) {
        const next = new URLSearchParams(params);
        if (field) next.set(key,field);
        else next.delete(key);
        if (key !== 'page') next.delete('page');
        navigate('/exams' + (next.size ? '?' + next : ''), {replace:true,scroll:false});
    }
    const filtered = Boolean(exam || year || q || page>1);
    const years = value?.years ?? [];
    return <section className="desk-panel exam-library">
        <div className="desk-head"><h2><Icon name="paper" size={21}/>试卷库</h2>
            {value && <span>共 {value.total} 份试卷</span>}
            <a className="button subtle" href="/exams?mistakes=all">个人错题本 <Icon name="arrow" size={16}/></a></div>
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
            <div><input type="search" name="q" defaultValue={q} maxLength={100} aria-label="试卷名称或卷别" placeholder="搜索名称或卷别"/>
                <button className="button subtle" aria-label="搜索试卷"><Icon name="search" size={18}/></button></div>
            {filtered && <a href="/exams">清空筛选</a>}
        </form>
        {status || (value && (value.items.length ? <>
            {value.items.map(item => {
                const link = new URLSearchParams(params);
                link.set('paper',item._id);
                link.set('v',String(item.revision));
                if (item.progress==='drilling') link.set('drill','1');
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
        </> : <p className="exam-empty">{filtered ? '没有符合条件的试卷，请调整筛选条件。' : '暂无已发布的试卷。你可以先从下方的分级阅读开始练习。'}</p>))}
    </section>;
}

export function ExamPapers({children,owner}: {children:ReactNode; owner:string}) {
    const {search} = useLocation();
    const [version, setVersion] = useState(0);
    useEffect(() => {
        function refresh() {if (!document.hidden) setVersion(v=>v+1);}
        document.addEventListener('visibilitychange',refresh);
        return () => document.removeEventListener('visibilitychange',refresh);
    },[]);
    const query = new URLSearchParams(search);
    const params = new URLSearchParams();
    for (const field of ['exam','year','q','page']) {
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
        return <PaperDetail owner={owner} key={path} drill={drill} version={version} path={path} back={'/exams'+(params.size?'?'+params:'')}/>;
    }
    if (book) return <PaperMistakes params={params} version={version}/>;
    return <><Library params={params} key={search+':'+version}/>{children}</>;
}
