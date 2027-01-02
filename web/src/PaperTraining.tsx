import {useRef, useState} from 'react';
import {api, message} from './api';
import {PaperSheet, type Sheet} from './ExamSheet';
import {usePaperAttempt, type Attempt} from './usePaperAttempt';

type Training = {
    owner:string; path:string; paperId:string; drill:boolean; revision:number; sheet:Sheet; attempt:Attempt|null; onAttempt:(value:Attempt)=>void;
};

function duration(seconds:number) {
    const parts = [Math.floor(seconds/60),seconds%60];
    return parts.map(n=>String(n).padStart(2,'0')).join(':');
}

function suggestedMinutes({exam,sections,minutes}:Sheet) {
    if (minutes) return minutes;
    if (exam?.startsWith('postgraduate') && sections.some(s=>s.kind==='translation') && sections.some(s=>s.kind==='writing')) return 180;
    if (exam?.startsWith('postgraduate') && sections.every(s=>s.kind==='writing')) return 50;
    if (exam?.startsWith('cet')) {
        const byKind:Partial<Record<Sheet['sections'][number]['kind'],number>> = {
            bank:10,longMatch:15,reading:7.5,listening:exam==='cet4'?25:30,writing:30,translation:30
        };
        return Math.ceil(sections.reduce((n,s)=>n+(byKind[s.kind] ?? 0),0)) || 30;
    }
    return 30;
}

function Start({path,revision,attempt,onAttempt,sheet}: Pick<Training,'sheet'|'path'|'revision'|'attempt'|'onAttempt'>) {
    const suggested = suggestedMinutes(sheet);
    const cet = sheet.sections.every(s=>s.kind==='bank' || s.kind==='longMatch');
    const [timed,setTimed] = useState(attempt ? !!attempt.deadline : cet || !!sheet.minutes || sheet.kind==='whole' && !sheet.focus || (sheet.sections.some(s=>s.kind==='writing') && sheet.sections.some(s=>s.kind==='translation')));
    const [minutes,setMinutes] = useState(attempt?.deadline ?
        String((Date.parse(attempt.deadline)-Date.parse(attempt.started_at))/60000) : String(Math.min(240,suggested)));
    const [busy,setBusy] = useState(false);
    const [error,setError] = useState('');
    async function start() {
        setBusy(true);
        setError('');
        try {
            onAttempt(await api<Attempt>(path,{body:{revision,focus:sheet.focus,previous:attempt?.run ?? 0,minutes:timed ? Number(minutes) : 0}}));
        } catch (err) {
            setError(message(err));
            setBusy(false);
        }
    }
    return <form className="exam-start" onSubmit={e=>{e.preventDefault(); void start();}}>
        <div className="switches exam-modes" role="group" aria-label="作答模式">
            <button type="button" aria-pressed={!timed} disabled={busy} onClick={()=>setTimed(false)}>自由练习</button>
            <button type="button" aria-pressed={timed} disabled={busy} onClick={()=>setTimed(true)}>限时训练</button>
        </div>
        {timed && <label><input type="number" aria-label="训练时长（分钟）" required min="1" max="240" step="1"
            value={minutes} onChange={e=>setMinutes(e.target.value)}/> 分钟</label>}
        <button className="button primary" disabled={busy}>{busy ? '正在打开…' : attempt ? '再练一次' : '开始作答'}</button>
        <small>{timed ? '离开仍计时，到时按已保存的答案交卷。' :
            '自动保存，可随时续答。'}
            {sheet.sections.some(s=>s.kind==='listening') && (sheet.kind==='whole'?'听力提供文字材料。':'听力可选用本机音频。')}</small>
        {error && <p className="error" role="alert">{error}</p>}
    </form>;
}

function PaperTraining({owner,path,revision,sheet,attempt,onAttempt,drill,paperId}:Training & {attempt:Attempt}) {
    const {draft,change,seconds,status,error,conflict,submitting,retry,submit} = usePaperAttempt(owner,path,revision,attempt,onAttempt);
    const [review,setReview] = useState(0);
    const {score} = attempt;
    const base = sheet.private ? '/exams?library=private&' : '/exams?';
    const words = '/exams?words='+(sheet.private?'private':sheet.kind?'training':'public')+'&paper='+paperId+'&v='+revision+(sheet.focus?'&focus='+sheet.focus:'');
    const {responses} = draft;
    const locked = !!score || submitting || seconds<=0 || conflict;
    const questions = sheet.sections.flatMap((s,i)=>s.questions.map(q=>({number:q.number,label:q.label,section:i})));
    const wrong = questions.filter(({number})=>score?.keys[number] && responses[number] && responses[number]!==score.keys[number]);
    const reference = questions.find(q=>attempt.solutions?.[q.number]?.translation);
    const done = questions.filter(q=>responses[q.number]?.trim()).length;
    const card = useRef<HTMLDetailsElement>(null);
    const root = useRef<HTMLDivElement>(null);
    function jump(section:number,number?:number) {
        if (score) setReview(section);
        else if (!locked && draft.section!==section) change({...draft,section});
        if (card.current) card.current.open = false;
        requestAnimationFrame(()=>{
            const target = number ? document.getElementById('exam-q-'+number) : root.current?.querySelector('.exam-sheet');
            if (target instanceof HTMLButtonElement) {
                target.focus({preventScroll:true});
                root.current?.querySelector('.exam-sheet')?.scrollIntoView({block:'start'});
            } else target?.scrollIntoView({block:'start'});
        });
    }
    function confirm() {
        const missing = questions.length-done;
        if (window.confirm((missing ? '还有 '+missing+' 题未作答。' : '所有题目均已作答。')+'交卷后本次答案不能修改，确认交卷？')) submit();
    }
    const elapsed = score ? Math.max(0,Math.floor((Date.parse(attempt.submitted_at!)-Date.parse(attempt.started_at))/1000)) : 0;
    return <div className="exam-work" ref={root}>
        {score ? <>
            <div className="exam-result" role="status">
                <small>{attempt.reason==='timeout' ? '时间到，已自动交卷' : '已交卷'} · 用时 {duration(elapsed)}</small>
                {score.total ? <>
                    <strong>客观题 {score.correct} / {score.total} · 正确率 {Math.round(100*score.correct/score.total)}%</strong>
                    <div><span>答对 {score.correct} 题</span><span>答错 {score.wrong} 题</span><span>未答 {score.blank} 题</span></div>
                </> : <strong>已保存原稿</strong>}
                {!!score.total && questions.length>score.total && <small>主观题 {questions.length-score.total} 题，保留原稿，不计入正确率。</small>}
            </div>
            <div className="exam-review-actions">
                {reference && <button className="button subtle" onClick={()=>jump(reference.section,reference.number)}>查看参考译文</button>}
                {sheet.exam!=='personal' && <a className="button subtle" href={words}>本卷词汇</a>}
                {sheet.exam!=='personal' && !!wrong.length && <a className="button subtle" href={words+'&wrong=1'}>错题词汇</a>}
                {!!wrong.length && <button className="button subtle" onClick={()=>jump(wrong[0].section,wrong[0].number)}>查看错题解析</button>}
                {!!score.total && <a className="button primary" href={base+'mistakes='+paperId}>{wrong.length ? '本卷错题复练' : '本卷错题本'}</a>}
                {drill && <a href={base+'paper='+paperId+'&v='+revision}>查看原卷</a>}
            </div>
            {!drill && !sheet.history?.newer && <Start {...{path,revision,attempt,onAttempt,sheet}}/>}
        </> : <div className="exam-bar">
            <div><strong className={seconds<=60 ? 'urgent' : ''}>{attempt.deadline ?
                '剩余 '+duration(seconds) : drill ? '错题复练' : '自由练习'}</strong>
                <small>{error ? '同步异常' : submitting ? '正在交卷…' : seconds<=0 ? '正在核对结果…' : status}</small>
            </div>
            {questions.length>1 && <button className="text-button" onClick={()=>{
                if (card.current) {card.current.open = true; card.current.scrollIntoView({block:'start'});}
            }}>已答 {done}/{questions.length}</button>}
            <button className="button primary" disabled={locked} onClick={confirm}>交卷</button>
            {error && <p role="alert" className="error">{error} {conflict ?
                <button className="text-button" onClick={()=>window.location.reload()}>刷新</button> :
                <button className="text-button" onClick={retry}>重试</button>}</p>}
        </div>}
        {questions.length>1 && <details className="exam-card" ref={card} open={!!score}>
            <summary>答题卡 · {score ? '按题号核对答案' : '还剩 '+(questions.length-done)+' 题'}</summary>
            <div>{questions.map(({number,section,label})=>{
                const key = score?.keys[number];
                const value = responses[number]?.trim();
                const mark = !value ? '未答' : !key ? '已答' : value===key ? '答对' : '答错';
                return <button key={number} aria-label={(label ?? '第 '+number+' 题')+'，'+mark} data-mark={mark}
                    onClick={()=>jump(section,number)}>{label ?? number}{key && value ? value===key ? ' ✓' : ' ×' : ''}</button>;
            })}</div>
        </details>}
        <PaperSheet {...sheet} work={{responses,section:score ? review : draft.section,score,solutions:attempt.solutions,locked,select:jump,
            nextError:wrong.length<2 ? undefined : number=>{
                const index = wrong.findIndex(q=>q.number===number);
                const next = wrong[(index+1)%wrong.length];
                jump(next.section,next.number);
            },
            answer:(number,value)=>{
                const next = {...responses};
                const section = sheet.sections[draft.section];
                if (value && (section.kind==='bank' || (section.kind==='matching' && section.choices))) {
                    const other = section.questions.find(q=>responses[q.number]===value);
                    if (other) {
                        if (responses[number]) next[other.number]=responses[number];
                        else delete next[other.number];
                    }
                }
                if (value) next[number]=value;
                else delete next[number];
                const {kind} = section;
                change({...draft,responses:next},kind!=='translation' && kind!=='writing');
            }}}/>
    </div>;
}

export function StudentPaper({owner,revision,sheet,attempt,onAttempt,paperId,drill}:Omit<Training,'path'>) {
    const path = '/papers/'+paperId+(drill ? '/drills' : '/attempts');
    if (!attempt) return <>
        <Start {...{path,revision,attempt,onAttempt,sheet}}/>
        <PaperSheet {...sheet} compactPreview/>
    </>;
    return <PaperTraining key={attempt.id+':'+(attempt.reason ?? 'active')} {...{owner,path,revision,sheet,attempt,onAttempt,paperId,drill}}/>;
}
