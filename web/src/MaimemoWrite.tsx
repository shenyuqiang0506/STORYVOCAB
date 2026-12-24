import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {api, ApiError, invalidateMaimemoSnapshot, message, type Session} from './api';
import './maimemo-write.css';

const actions = {
    add: {label:'加入墨墨', note:'加入当前墨墨账号的学习规划，可能占用单词额度。不会提前复习。'},
    notepad: {label:'加入云词本', note:'仅保存到未发布的云词本，不发布，也不改变学习规划。'},
    advance: {label:'提前复习', note:'把已加入规划的词提前到现在复习，会改变复习排期。墨墨账号需达到 10 级。'}
};
type Action = keyof typeof actions;
type Job = {
    id?:string; action:Action; title:string; creating:boolean;
    pending:string[]; skipped:string[]; missing:string[];
    state:'blocked'|'preview'|'running'|'done'|'failed'|'unknown'|'checked';
    count?:number; observed?:string[]; message?:string;
};
type Book = {id:string; title:string};
type Props = {words:string[]; mode:Session['mode']; disabled?:boolean; onChanged?:()=>void};
const presets = ['外刊','考试错词','写作表达'];
const root = '/study/writes/';

function WordDetails({title,words}:{title:string; words:string[]}) {
    if (!words.length) return null;
    return <details><summary>{title} · {words.length} 词</summary><p lang="en">{words.join(' · ')}</p></details>;
}

function Preview({job}:{job:Job}) {
    const {action,title,pending,missing,skipped,state,count,observed} = job;
    const skipReason = {add:'已在学习规划中',advance:'未加入规划、已到期、今日已安排或已确认提前',notepad:'词本中已存在'}[action];
    const partial = state==='done' && count !== undefined && count < pending.length;
    return <>
        <section className="memo-write-target">
            <strong>{actions[action].label} · {action==='notepad' ? (job.creating ? '新建' : '追加到') + '「' + title + '」' : title}</strong>
            <p>{actions[action].note}</p>
        </section>
        {state==='preview' && <strong>{pending.length ? '本次将提交 ' + pending.length + ' 个词' : '没有需要提交的单词'}</strong>}
        {state==='blocked' && <div className="notice" role="alert">
            <strong>墨墨今日词汇为空，未提交提前复习。</strong>
            <p>请打开墨墨 App，确认已开启自动同步，进入「今日学习」并同步。返回这里重新检查，预览后仍需确认。</p>
        </div>}
        {state==='done' && <div role="status"><strong>{action==='advance' ? '墨墨提前复习回执' : action==='add' ? '墨墨确认添加' : '墨墨确认保存'} {count} / {pending.length} 词</strong>
            {action==='advance' && !!count && (observed ? <>
                <p>今日词汇中查到 {observed.length} / {pending.length} 词。{observed.length < count && '尚未全部同步，请在墨墨 App 同步后再核对，避免重复提交。'}</p>
                <WordDetails title="今日列表未查到" words={pending.filter(w=>!observed.includes(w))}/>
            </> : <p>暂时无法核对今日词汇，请稍后重新核对，避免重复提交。</p>)}
            {partial && <p>{action==='add' ? '部分词未添加，可能已在规划中或单词额度不足。' :
                '部分词未提前，请检查学习规划、当前排期及账号等级。'}墨墨只返回数量，未提供逐词结果。</p>}</div>}
        {state==='failed' && <p role="alert" className="error">{job.message} <a href="/account">管理连接</a></p>}
        {(state==='unknown' || state==='running') && <p className="notice" role="alert">
            {state==='running' ? '有一笔操作正在处理，请稍后核对。' : '有一笔操作未收到明确结果，请先核对，避免重复写入。'}核对只会读取墨墨数据。</p>}
        {state==='checked' && observed && <div role="status">
            <strong>{action==='advance' ? '今日词汇' : action==='notepad' ? '目标词本' : '学习规划'}中查到 {observed.length} / {pending.length} 词</strong>
            <p>这是当前可见的记录，无法确认上次实际写入数量。同步可能有延迟，请先在墨墨 App 核实。</p>
            <WordDetails title="仍未查到" words={pending.filter(w=>!observed.includes(w))}/>
        </div>}
        {pending.length>0 && <p className="memo-write-words" lang="en">{pending.join(' · ')}</p>}
        <WordDetails title={'跳过 · '+skipReason} words={skipped}/>
        <WordDetails title="墨墨词典未匹配" words={missing}/>
        <small>保留词境里的收藏、勾选与练习记录。</small>
    </>;
}

function WriteDialog({words,mode,onChanged,close}:Props & {close:()=>void}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [action,setAction] = useState<Action>('add');
    const [page,setPage] = useState(0);
    const [books,setBooks] = useState<Book[]>([]);
    const [next,setNext] = useState<number|null>(0);
    const [book,setBook] = useState('');
    const [title,setTitle] = useState('词境 · 外刊');
    const [job,setJob] = useState<Job>();
    const [error,setError] = useState('');
    const [busy,setBusy] = useState(false);
    const [writing,setWriting] = useState(false);
    const batch = words.slice(page*1000,(page+1)*1000);
    const connected = mode==='token' || mode==='oidc';
    useEffect(() => {dialog.current?.showModal();},[]);
    async function loadBooks(offset:number) {
        setBusy(true);
        setError('');
        try {
            const data = await api<{items:Book[];next:number|null}>(root+'notepads?offset='+offset);
            setBooks(prev=>offset ? [...prev,...data.items] : data.items);
            setNext(data.next);
        } catch (err) {setError(message(err));}
        finally {setBusy(false);}
    }
    async function send(step:'preview'|'confirm'|'check') {
        if (busy) return;
        const body = step==='preview' ? {action,words:batch,...(action==='notepad' && (book ? {book_id:book} : {title}))}
            : {id:job?.id,action:job?.action,confirmed:step==='confirm'};
        setBusy(true);
        setWriting(step==='confirm');
        setError('');
        try {
            const data = await api<Job>(root+step,{body});
            setJob(data);
            if (data.action!=='notepad' && ['done','unknown','checked'].includes(data.state)) {
                invalidateMaimemoSnapshot();
                onChanged?.();
            }
        } catch (err) {
            if (step==='confirm' && job && (!(err instanceof ApiError) || !err.status || err.status>=500)) {
                setJob({...job,state:'unknown'});
                if (job.action!=='notepad') {
                    invalidateMaimemoSnapshot();
                    onChanged?.();
                }
            } else {
                if (step==='confirm') setJob(undefined);
                setError(message(err));
            }
        } finally {setBusy(false);setWriting(false);}
    }
    const check = job?.state==='unknown' || job?.state==='running';
    return createPortal(<dialog ref={dialog} className="memo-write" aria-label="墨墨操作"
        onCancel={e=>{e.stopPropagation();if (writing) e.preventDefault();}}
        onClose={e=>{e.stopPropagation();close();}}>
        <header><h2>{job?.state==='blocked' ? '请先同步今日学习' : job ? job.state==='preview' ? '确认墨墨操作' : '墨墨操作结果' : '墨墨操作'}</h2>
            <button className="text-button" type="button" disabled={writing} onClick={()=>dialog.current?.close()}>关闭</button></header>
        {!connected ? <p>{mode==='fixture' ? '模拟词表不会写入墨墨。' : ''}<a href="/account">连接墨墨账号</a>后可使用已授权的写入功能。</p> :
            job ? <Preview job={job}/> : <>
                <div className="memo-write-options" role="group" aria-label="操作类型">
                    {(Object.keys(actions) as Action[]).map(key=><button type="button" key={key}
                        disabled={busy} aria-pressed={action===key} onClick={()=>{
                            setAction(key);setError('');
                            if (key==='notepad' && next===0) void loadBooks(0);
                        }}>{actions[key].label}</button>)}
                </div>
                <p>{actions[action].note}</p>
                {action==='notepad' && <>
                    <label>目标云词本<select disabled={busy} value={book} onChange={e=>setBook(e.target.value)}>
                        <option value="">新建未发布云词本</option>
                        {books.map(item=><option key={item.id} value={item.id}>{item.title} · {item.id.slice(-6)}</option>)}
                    </select></label>
                    {next!==null && <button type="button" className="text-button" disabled={busy}
                        onClick={()=>void loadBooks(next)}>{next===0 ? '读取云词本' : '加载更多词本'}</button>}
                    {!book ? <>
                        <label>新词本名称<input type="text" disabled={busy} maxLength={60} value={title} onChange={e=>setTitle(e.target.value)}/></label>
                        <div className="button-row">{presets.map(value=><button key={value} className="text-button" type="button"
                            disabled={busy} onClick={()=>setTitle('词境 · '+value)}>{value}</button>)}</div>
                    </> : <small>保留原内容，追加到末尾。分章节词本会追加到最后一章。</small>}
                </>}
                {words.length>1000 && <label>每次最多 1000 词，选择本次范围<select value={page} disabled={busy}
                    onChange={e=>setPage(Number(e.target.value))}>{Array.from({length:Math.ceil(words.length/1000)},(_,i)=>
                    <option value={i} key={i}>第 {i*1000+1}–{Math.min((i+1)*1000,words.length)} 词</option>)}</select></label>}
                <strong>本次选择 {batch.length} 词</strong>
                <p className="memo-write-words" lang="en">{batch.join(' · ')}</p>
                <small>预览仅查询记录。确认后才会写入，实际权限以墨墨授权为准。</small>
            </>}
        {error && <div role="alert" className="error">{error} <a href="/account">管理连接</a></div>}
        {job?.state==='done' && job.action==='advance' && !!job.count &&
            <button type="button" className="text-button" disabled={busy} onClick={()=>void send('check')}>
                {busy ? '核对中…' : '核对今日词汇'}</button>}
        {connected && <footer>
            {job && !check && <button type="button" className="text-button" disabled={busy}
                onClick={()=>{setJob(undefined);setError('');if (action==='notepad') {setBook('');void loadBooks(0);}}}>返回选择</button>}
            {!job || job.state==='blocked' ? <button type="button" className="button primary" disabled={busy || (action==='notepad' && !book && !title.trim())}
                onClick={()=>void send('preview')}>{busy ? '正在读取…' : job ? '重新检查并预览' : '预览操作'}</button> :
                check ? <button type="button" disabled={busy} className="button primary" onClick={()=>void send('check')}>
                    {busy ? '核对中…' : '核对结果'}</button> :
                job.state==='preview' && job.pending.length>0 ? <button type="button" disabled={busy} className="button primary"
                    onClick={()=>void send('confirm')}>{busy ? '提交中…' : '确认'+actions[job.action].label+'（'+job.pending.length+'）'}</button> :
                <button type="button" className="button primary" disabled={busy} onClick={()=>dialog.current?.close()}>完成</button>}
        </footer>}
    </dialog>,document.body);
}

export function MaimemoWrite(props:Props) {
    const [open,setOpen] = useState(false);
    return <>
        <button type="button" className="button subtle" disabled={props.disabled || !props.words.length}
            onClick={()=>setOpen(true)}>墨墨操作</button>
        {open && <WriteDialog {...props} close={()=>setOpen(false)}/>}
    </>;
}
