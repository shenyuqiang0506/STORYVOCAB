import {useState} from 'react';
import {examNames, paperKinds, type PaperSolution} from '../../shared/exam-paper.mjs';
import {api, formatTime, message} from './api';
import {PaperSheet, type Sheet} from './ExamSheet';
import {Icon} from './Icons';
import {navigate} from './router';
import {useResource} from './useResource';

type Miss = {
    number:number; kind?:string; stem:string; section:string; wrong_at:string; wrong_count:number; resolved:boolean;
};
type Group = {
    _id:string; revision:number; title:string; exam:keyof typeof examNames|'personal'; year:number; edition:string;
    active:boolean; run:number; training:boolean; questions:Miss[]; private?:boolean; kind?:string;
};
export type Mistake = Pick<Miss,'number'|'wrong_count'|'resolved'> & {selected:string; key:string; solution?:PaperSolution};

export function MistakeReview({sheet,mistake}: {sheet:Sheet;mistake:Mistake}) {
    const {number,wrong_count,resolved,selected,key,solution} = mistake;
    return <div className="exam-work">
        <div className="exam-result">
            <strong>第 {number} 题 · {resolved ? '已订正' : '待复练'}</strong>
            <small>累计答错 {wrong_count} 次 · 下方展示最近一次错选的答案</small>
        </div>
        <PaperSheet {...sheet} work={{section:0,locked:true,previousError:true,responses:{[number]:selected},
            score:{keys:{[number]:key}}, solutions:solution ? {[number]:solution} : {},
            select:()=>{},answer:()=>{}}}/>
    </div>;
}

function MistakeGroup({group,questions,search}: {group:Group;questions:Miss[];search:string}) {
    const [selected,setSelected] = useState<number[]>([]);
    const [busy,setBusy] = useState(false);
    const [error,setError] = useState('');
    const {revision,run,active,training} = group;
    const base = '/exams?'+search+'&paper='+group._id+'&v='+revision;
    const numbers = questions.map(q=>q.number);
    const chosen = selected.filter(n=>numbers.includes(n));
    async function start(batch:number[]) {
        if (busy) return;
        setBusy(true);
        setError('');
        try {
            await api('/papers/'+group._id+'/drills',{body:{minutes:0,revision,previous:run,numbers:batch}});
            navigate(base+'&drill=1');
        } catch (err) {
            setError(message(err));
            setBusy(false);
        }
    }
    return <section className="desk-panel mistake-group">
        <h3>{group.title}</h3>
        <small>{group.private && '私密试卷 · '}{group.exam==='personal'?'个人短文':examNames[group.exam]} · {group.year} 年 {group.edition} · {questions.length} 道错题</small>
        <div className="mistake-actions">
            {active ? <a href={base+'&drill=1'} className="button primary">继续复练</a> :
                training ? <a href={base} className="button primary">继续作答</a> : <>
                <button className="text-button" disabled={busy}
                    onClick={()=>setSelected(chosen.length===numbers.length ? [] : numbers)}>
                    {chosen.length===numbers.length ? '取消全选' : '全选本卷'}</button>
                <button className="button primary" disabled={busy || !chosen.length} onClick={()=>void start(chosen)}>
                    {busy ? '准备中…' : '复练所选（'+chosen.length+'）'}</button>
                {group.exam!=='personal' && <a href={'/exams?words='+(group.private?'private':group.kind?'training':'public')+
                    '&paper='+group._id+'&v='+revision+'&wrong=1'}>错题词汇</a>}
            </>}
            {(active || training) && <small>本卷交卷后可查看解析和选择新的复练题。</small>}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {questions.map(q=>{
            const checked = chosen.includes(q.number);
            return <div key={q.number} className="mistake-row">
                <label>
                    {!active && !training && <input type="checkbox" checked={checked} disabled={busy}
                        aria-label={'勾选第 '+q.number+' 题'}
                        onChange={()=>setSelected(checked ? chosen.filter(n=>n!==q.number) : [...chosen,q.number])}/>}
                    <span><small>{q.section} · 第 {q.number} 题</small><strong>{q.stem}</strong>
                        <small><b>{q.resolved ? '已订正' : '待复练'}</b> · 错 {q.wrong_count} 次 · 最近错于 {formatTime(q.wrong_at)}</small>
                    </span>
                </label>
                {!active && !training && <div>
                    <a href={base+'&mistake='+q.number}>查看解析</a>
                    <button className="button subtle" disabled={busy} onClick={()=>void start([q.number])}>单题复练</button>
                </div>}
            </div>;
        })}
    </section>;
}

export function PaperMistakes({params,version,embedded=false}: {params:URLSearchParams;version:number;embedded?:boolean}) {
    const {value,status} = useResource<{items:Group[]}>('/paper-mistakes',String(version));
    const paper = params.get('mistakes');
    const exam = params.get('exam') ?? '';
    const state = params.get('state') ?? 'all';
    const mine = params.get('library')==='private';
    const groups = (value?.items ?? []).filter(g=>(!mine || g.private) && (paper==='all'||g._id===paper) && (!exam || g.exam===exam));
    const kind = params.get('mistakeKind');
    const kinds = [...new Set(groups.flatMap(g=>g.questions.map(q=>q.kind ?? 'reading')))];
    const matches = (q:Miss)=>!kind || (q.kind ?? 'reading')===kind;
    const all = groups.flatMap(g=>g.questions).filter(matches);
    const pending = all.filter(q=>!q.resolved).length;
    const visible = groups.map(group=>({group,questions:group.questions.filter(matches).filter(q=>
        state==='all' || (state==='solved' ? q.resolved : !q.resolved))})).filter(g=>g.questions.length);
    function change(key:string, filter:string) {
        const next = new URLSearchParams(params);
        if (key==='exam') next.delete('mistakeKind');
        if (filter) next.set(key,filter);
        else next.delete(key);
        navigate('/exams?'+next,{replace:true,scroll:false});
    }
    return <>
        <section className={embedded?'training-mistakes':'desk-panel exam-library'}>
            {!embedded && <div className="desk-head">
                <h2><Icon name="paper" size={21}/>{mine?'私密试卷错题本':'个人错题本'}</h2>
                <a href={'/exams?words='+(mine?'private':'public')+'&wrong=1'}>汇总错题词汇</a>
                {mine ? <a href="/exams?library=private">返回私密题库</a> : <a href="/exams">返回考试训练</a>}
            </div>}
            <div className="mistake-filters">
                <div className="switches exam-modes" role="group" aria-label="错题状态">
                    {([['all','全部',all.length],['pending','待复练',pending],['solved','已订正',all.length-pending]] as const)
                        .map(([key,label,count])=><button key={key} aria-pressed={state===key} onClick={()=>change('state',key)}>
                            {label} {count}</button>)}
                </div>
                {embedded ? <a href={'/exams?words=all&wrong=1&topic=mistakes&exam='+exam}>错题词汇</a> :
                    paper!=='all' ? <a href={mine?'/exams?library=private&mistakes=all':'/exams?mistakes=all'}>查看全部错题</a> :
                    <div role="group" className="exam-options-line" aria-label="筛选错题考试">
                        <button aria-pressed={!exam} onClick={()=>change('exam','')}>全部考试</button>
                        {Object.entries(examNames).map(([k,v])=>
                            <button key={k} aria-pressed={exam===k} onClick={()=>change('exam',k)}>{v}</button>)}
                        {!mine && <button aria-pressed={exam==='personal'} onClick={()=>change('exam','personal')}>个人短文</button>}
                    </div>}
            </div>
            {(kinds.length>1 || kind) && <div className="exam-options-line" role="group" aria-label="筛选错题题型">
                <button aria-pressed={!kind} onClick={()=>change('mistakeKind','')}>全部题型</button>
                {kinds.map(k=><button key={k} aria-pressed={kind===k} onClick={()=>change('mistakeKind',k)}>{paperKinds[k]}</button>)}
            </div>}
            {status || (!visible.length && <p className="exam-empty">{value?.items.length ?
                '当前筛选下没有错题。' : '暂无错题。交卷后，答错的客观题会出现在这里。'}</p>)}
        </section>
        {!status && visible.map(({group,questions})=>
            <MistakeGroup group={group} key={group._id+':'+group.revision+':'+kind+':'+state+':'+group.run}
                questions={questions} search={params.toString()}/>)}
    </>;
}
