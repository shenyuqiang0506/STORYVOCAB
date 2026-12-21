import {useEffect, useRef, useState} from 'react';
import {api, beijingDay, formatTime, message, type Attribution, type ReadingGrade, type ReadingQuestion, type SentenceAnalysis} from './api';
import {ReadingPlan, type Plan} from './ReadingPlan';
import {ArticleCost, ArticleCostDetails, ReadingCosts, type ReadingCharge, type ReadingReport} from './ReadingCosts';
import {Icon} from './Icons';
import {readingFile, type Chapter} from './readingFile';
import './admin-readings.css';

const path = '/admin/readings';
const states = {draft: '待审核', reviewed: '已审核', scheduled: '定时发布', published: '已发布', archived: '已下架'};
type State = keyof typeof states;
type Automation = {available: boolean; model: string; enabled: boolean; paused: boolean};
const progress = {queued:'等待加工', running:'加工中', ready:'已加工', failed:'加工失败'};
type Job = {supplement?: boolean; model: string; status: keyof typeof progress; error?: string; usage?: {total_tokens?: number}};
const working = (ai?: Job) => ai?.status === 'queued' || ai?.status === 'running';
type Entry = {
    ai?: Job;
    id: string; title: string; revision: number; state: State; publication: string; level?: string;
    word_count: number; updated_at: string; publish_at?: string;
};
type Detail = Entry & {
    analyses?: SentenceAnalysis[]; level_reason?: string; pairs?: {en: string; zh: string}[][]; questions?: Array<ReadingGrade & ReadingQuestion>;
    source: Attribution; provider: string; en_paragraphs: string[]; zh_paragraphs?: string[];
    topic: string; focus: string; guide: string; vocabulary: {word: string; meaning: string}[];
};
type List = {items: Entry[]; counts: Record<State, number>};
type Batch = {date: string; added: number; attempted: number; failures: {title: string; reason: string}[]};
type Catalog = Record<'plos' | 'owid' | 'github', {
    date: string; checked?: string; stale: boolean; batch?: Batch;
    items: {title?: string; name?: string; dates?: string[]}[]
}>;
type Action = 'schedule' | 'analyze' | 'process' | 'create' | 'save' | 'publish' | 'archive' | 'reopen';
const labels = {plos: 'PLOS', owid: 'Our World in Data', github: '杂志刊期'};
const asDate = (date: string) => new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23'
}).format(new Date(date));

function Sources({catalog, busy, collect}: {
    catalog: Catalog; busy: boolean; collect: (key: 'plos' | 'owid') => void
}) {
    return <details className="admin-panel admin-pad edition-sources">
        <summary>采集记录与来源</summary>
        <p className="muted">自动同步开启时约每 6 小时刷新目录。PLOS 和 Our World in Data 按缺口采集，每个来源每批最多两篇。杂志仅跟踪刊期，取得授权后可手动导入。新稿需审核后再发布。</p>
        {(Object.keys(labels) as Array<keyof Catalog>).map(key => {
            const {batch, date, checked, stale, items} = catalog[key];
            return <section key={key}>
                <div className="admin-flex-between">
                    <div><h2>{labels[key]}</h2>
                        <p className="admin-subnote">{stale ? '更新失败，沿用目录' : '目录更新'} · {checked ? formatTime(checked) : date}
                            {key !== 'github' && ' · ' + items.length + ' 篇候选'}</p></div>
                    {key !== 'github' && <button disabled={busy} onClick={() => collect(key)}>采集下一批</button>}
                </div>
                {batch && <p>{formatTime(batch.date)} · 尝试 {batch.attempted} 篇，新增 {batch.added} 份草稿</p>}
                {!!batch?.failures.length && <details><summary>待处理 {batch.failures.length} 篇</summary>
                    {batch.failures.map(f => <p key={f.title}>{f.reason} · {f.title}</p>)}</details>}
                {key === 'github' && items.map(m => <p key={m.name}>{m.name} · 最新一期 {m.dates?.[0]}</p>)}
            </section>;
        })}
    </details>;
}

function LessonReview({entry}: {entry: Detail}) {
    const lines = entry.pairs!.flat();
    const [anchors, setAnchors] = useState(() => entry.analyses?.map(a => a.id) ?? []);
    const [evidence, setEvidence] = useState(() => entry.questions?.map(q => q.evidence) ?? []);
    return <div className="lesson-review admin-form-stack">
        <details>
            <summary>逐句校对 · {lines.length} 句</summary>
            {lines.map((line, i) => <label key={i}><span lang="en">{i + 1}. {line.en}</span>
                <textarea rows={2} name={'zh' + (i + 1)} defaultValue={line.zh}/></label>)}
        </details>
        {entry.analyses?.map((a, i) => <details className="syntax-review" key={'analysis' + i}>
            <summary>长难句 {i + 1} · 第 {anchors[i] || '—'} 句</summary>
            <label>原句编号<input type="number" name={'anchor' + i} min={1} max={lines.length}
                value={anchors[i] || ''} onChange={e => setAnchors(anchors.map((id, j) =>
                    i === j ? Number(e.target.value) : id))}/></label>
            <blockquote lang="en">{lines[anchors[i] - 1]?.en ?? '请检查句子编号'}</blockquote>
            <label>句子主干<textarea name={'core' + i} rows={2} defaultValue={a.core}/></label>
            <label>结构拆解<textarea name={'structure' + i} rows={4} defaultValue={a.structure}/></label>
            <label>重点搭配<textarea name={'phrases' + i} rows={2} defaultValue={a.phrases}/></label>
            <label>翻译思路<textarea name={'tip' + i} rows={3} defaultValue={a.tip}/></label>
        </details>)}
        {entry.questions?.map((q,i) => <details key={i} className="question-review">
            <summary>第 {i + 1} 题 · {q.stem}</summary>
            <label>英文题干<textarea rows={2} name={'stem' + i} defaultValue={q.stem}/></label>
            {q.options.map((option,j) => <label key={j}>选项 {'ABCD'[j]}
                <textarea rows={2} name={'option' + i + j} defaultValue={option}/></label>)}
            <div className="admin-form-cols">
                <label>正确答案<select name={'answer' + i} defaultValue={q.answer}>
                    {Array.from('ABCD', c => <option key={c}>{c}</option>)}</select></label>
                <label>依据句编号<input name={'evidence' + i} type="number" min={1} max={lines.length} value={evidence[i] || ''}
                    onChange={e => setEvidence(evidence.map((n, j) => i === j ? Number(e.target.value) : n))}/></label>
            </div>
            <blockquote lang="en">{lines[evidence[i] - 1]?.en ?? '请检查句子编号'}</blockquote>
            <label>解析<textarea name={'explain' + i} rows={4} defaultValue={q.explanation}/></label>
        </details>)}
    </div>;
}

function Editor({entry, close, done, config, charge, suggestion, refresh}: {
    suggestion?: string;
    refresh: () => void;
    charge?: ReadingCharge;
    config?: Automation;
    entry: Detail | null; close: () => void; done: (row: Entry) => void;
}) {
    const form = useRef<HTMLFormElement>(null);
    const [busy, setBusy] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [error, setError] = useState('');
    const [confirmed, setConfirmed] = useState(false);
    const [schedule, setSchedule] = useState('');
    const [chapters, setChapters] = useState<Chapter[]>([]);
    const [english, setEnglish] = useState(entry?.en_paragraphs.join('\n\n') ?? '');
    const [title, setTitle] = useState(entry?.title ?? '');
    const [original, setOriginal] = useState(entry?.source.original_title ?? '');
    const source = entry?.source;
    const editable = !entry || (entry.state === 'draft' && !working(entry.ai));
    const manual = !entry || entry.provider === 'manual';
    const paragraphs = english.split(/\n+/).map(x => x.trim()).filter(Boolean);
    const words = english.match(/[a-z]+(?:[’'-][a-z]+)*/gi)?.length ?? 0;
    useEffect(() => {
        if (!dirty) return;
        const warn = (e: BeforeUnloadEvent) => {e.preventDefault(); e.returnValue = true;};
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [dirty]);
    function change() {setDirty(true); setConfirmed(false); setError('');}
    function choose(chapter: Chapter) {
        change();
        setEnglish(chapter.english);
        setTitle(chapter.title.slice(0, 150));
        setOriginal(chapter.title);
    }
    async function load(file: File) {
        if (english && !confirm('用导入文章替换当前正文和标题？')) return;
        setBusy(true);
        try {
            const list = await readingFile(file);
            setChapters(list);
            choose(list[0]);
        } catch (e) {setError(message(e));}
        finally {setBusy(false);}
    }
    function fields() {
        const data = new FormData(form.current!);
        const get = (name: string) => String(data.get(name) ?? '').trim();
        const vocabulary = get('vocabulary').split(/\n/).map(line => line.trim()).filter(Boolean).map(line => {
            const [word, ...definition] = line.split(/\s+/);
            return {word, meaning: definition.join(' ')};
        });
        const lesson = entry?.pairs ? {
            level_reason: get('level_reason'),
            analyses: entry.analyses?.map((_, i) => ({
                id: Number(get('anchor' + i)), core: get('core' + i), structure: get('structure' + i),
                phrases: get('phrases' + i), tip: get('tip' + i)
            })),
            translations: entry.pairs.flat().map((_, i) => ({id:i + 1, zh:get('zh' + (i+1))})),
            questions: entry.questions?.map((q,i) => ({
                stem:get('stem' + i), options:q.options.map((_,j) => get('option' + i + j)),
                answer:get('answer' + i), evidence:Number(get('evidence' + i)), explanation:get('explain' + i)
            }))
        } : {};
        return {...lesson, title, topic: get('topic'), focus: get('focus'), guide: get('guide'), level: get('level'),
            vocabulary, en_paragraphs: paragraphs, zh_paragraphs: get('zh') ? get('zh').split(/\n+/) : [],
            source: manual ? {publication: get('publication'), authors: get('authors').split(/[、,，]/).map(a => a.trim()).filter(Boolean),
                original_title: original, date: get('date'), url: get('url'), copyright: get('copyright'),
                license: get('license'), changes: get('changes')} : undefined};
    }
    async function submit(action: Action) {
        if (busy) return;
        if (action === 'archive' && !confirm('该文章将从公共库移除。已有的个人练习将保留，确定继续？')) return;
        if (action === 'reopen' && entry?.state !== 'archived' && !confirm('转回草稿将停止展示或取消定时发布，确定继续？')) return;
        if (action === 'analyze' && !confirm('确认有权将英文选段发送给 DeepSeek 补充长难句？本次会产生费用，保留现有译文和试题，完成后仍须人工审核。')) return;
        if (action === 'process' && !confirm('确认有权将已保存的英文选段发送给 DeepSeek？本次会产生模型费用，生成结果将替换草稿的标题、导读、重点词和难度，仍需人工审核。')) return;
        const clearLesson = action === 'save' && !!entry?.pairs && JSON.stringify(paragraphs) !== JSON.stringify(entry.en_paragraphs);
        if (clearLesson && !confirm('英文正文已改变。保存后将清除旧的逐句译文、长难句解析、阅读题和分级依据，需重新加工。')) return;
        const body = {id: entry?.id, revision: entry?.revision, action, confirmed: action === 'process' || action === 'analyze' || confirmed,
            schedule: action === 'schedule' ? suggestion : schedule, clearLesson,
            ...(['create', 'save'].includes(action) ? fields() : {})};
        setError(''); setBusy(true);
        try {done(await api<Entry>(path, {body}));}
        catch (e) {
            setError(message(e));
            if (action === 'schedule') {setConfirmed(false); refresh();}
        }
        finally {setBusy(false);}
    }
    return <section data-dirty={dirty} className="admin-panel admin-pad edition-editor admin-form-stack">
        <div className="admin-flex-between">
            <button disabled={busy} onClick={() => {if (!dirty || confirm('未保存的修改将丢失，确定返回？')) close();}}>
                <Icon name="back" size={15}/>外刊列表</button>
            <h2>{entry ? states[entry.state] : '导入文章'}{entry?.publish_at && ' · ' + asDate(entry.publish_at)}</h2>
        </div>
        {charge && <ArticleCostDetails charge={charge}/>}
        {entry?.ai && <p className="edition-credit" role="status">
            {entry.ai.model} · {entry.ai.supplement && '补充长难句 · '}{progress[entry.ai.status]}
            {entry.ai.usage?.total_tokens && ' · ' + entry.ai.usage.total_tokens.toLocaleString() + ' tokens'}
            {entry.ai.error && ' · ' + entry.ai.error}
            {working(entry.ai) && '，可离开此页，完成后再审核。'}
        </p>}
        {entry?.pairs && editable && !dirty && !entry.analyses?.length && config?.available &&
            <div className="edition-actions"><button type="button" disabled={busy || config.paused}
                onClick={() => void submit('analyze')}>补充长难句解析</button></div>}
        {entry && editable && !dirty && !entry.pairs && config?.available && <div className="edition-actions">
            <button type="button" disabled={busy || config.paused} onClick={() => void submit('process')}>
                {entry.ai?.status === 'failed' ? '重试加工' : '使用 DeepSeek 加工'}</button>
        </div>}
        <form ref={form} onChange={change} onSubmit={e => e.preventDefault()}>
            <fieldset disabled={busy || !editable} className="edition-fields">
                <div className="admin-form-stack">
                    {editable && manual && <>
                        <label>本地文件 · TXT、Markdown 或 EPUB<input type="file" accept=".txt,.md,.markdown,.epub"
                            onChange={e => {const file = e.target.files?.[0]; if (file) void load(file); e.target.value = '';}}/></label>
                        {chapters.length > 1 && <label>选择章节<select onChange={e => choose(chapters[Number(e.target.value)])}>
                            {chapters.map((c, i) => <option key={i} value={i}>{i + 1} · {c.title.slice(0, 65)}</option>)}</select></label>}
                    </>}
                    <label>文章标题<input name="title" value={title} maxLength={150} onChange={e => setTitle(e.target.value)}/></label>
                    <label>英文正文 · {words} 词 · {paragraphs.length} 段
                        <textarea lang="en" className="edition-original" name="english" placeholder="每段单独一行，最多 30 段、2000 词"
                            value={english} onChange={e => setEnglish(e.target.value)}/></label>
                    {entry?.pairs ? <LessonReview entry={entry}/> : <label>中文译文（选填）<textarea rows={5} name="zh" placeholder="每段一行，按顺序与原文对应"
                        defaultValue={entry?.zh_paragraphs?.join('\n\n')}/></label>}
                </div>
                <div className="admin-form-stack">
                    <h2>选读与练习</h2>
                    <div className="admin-form-cols">
                        <label>主题<input name="topic" placeholder="如 科技" defaultValue={entry?.topic}/></label>
                        <label>难度<select name="level" defaultValue={entry?.level ?? ''}>
                            <option value="">暂未分级</option>{['四级','六级','考研','雅思'].map(t => <option key={t}>{t}</option>)}
                        </select></label>
                    </div>
                    {entry?.pairs && <label>分级依据<textarea rows={3} name="level_reason" defaultValue={entry.level_reason}/></label>}
                    <label>训练重点<input name="focus" placeholder="如 作者态度" defaultValue={entry?.focus}/></label>
                    <label>导读<textarea name="guide" rows={3} defaultValue={entry?.guide}/></label>
                    <label>重点词与释义 · 每行一组，2–20 组<textarea name="vocabulary" rows={5}
                        placeholder={'climate 气候\nshelter 庇护'} defaultValue={entry?.vocabulary.map(v => v.word + ' ' + v.meaning).join('\n')}/></label>
                    <h2>来源与许可</h2>
                    {manual ? <>
                        <div className="admin-form-cols">
                            <label>刊物名称<input name="publication" defaultValue={source?.publication}/></label>
                            <label>原刊日期<input type="date" name="date" defaultValue={source?.date || beijingDay()}/></label>
                        </div>
                        <label>原题<input name="original_title" value={original} onChange={e => setOriginal(e.target.value)}/></label>
                        <label>作者（用顿号分隔）<input name="authors" defaultValue={source?.authors.join('、')}/></label>
                        <label>版权署名<input name="copyright" defaultValue={source?.copyright}/></label>
                        <label>使用许可<input name="license" placeholder="如 原创、授权范围或许可名称" defaultValue={source?.license}/></label>
                        <label>出处（选填）<input name="url" defaultValue={source?.url}/></label>
                        <label>修改说明（选填）<input name="changes" defaultValue={source?.changes}/></label>
                    </> : source && <div className="edition-credit">
                        <b>{source.publication} · {source.date}</b><p>{source.original_title}</p>
                        <p>{source.authors.join('、')}</p><p>{source.copyright}</p><p>{source.url}</p>
                        <p>{source.license}</p><p>{source.changes}</p></div>}
                </div>
            </fieldset>
        </form>
        {entry && editable && !dirty && <>
            {suggestion && !schedule && <div className="edition-suggestion">
                <strong>建议排期 · {entry.level}</strong>
                <span>{suggestion.replace('T', ' ')}（北京时间）</span>
            </div>}
            <label className="edition-schedule">手动定时（北京时间，可选）
                <input type="datetime-local" value={schedule} onChange={e => setSchedule(e.target.value)}/></label>
            <label className="admin-check"><input name="confirmed" type="checkbox" checked={confirmed}
                onChange={e => setConfirmed(e.target.checked)}/>已审核正文、译文、词义、长难句、题目和署名，确认允许在词境内公开展示此选段及练习。</label>
        </>}
        {error && <p role="alert" className="error">{error}</p>}
        <div className="edition-actions">
            {editable && <button className="edition-primary" disabled={busy || !dirty}
                onClick={() => void submit(entry ? 'save' : 'create')}>保存草稿</button>}
            {entry && editable && !dirty && suggestion && !schedule &&
                <button className="edition-primary" disabled={busy || !confirmed} onClick={() => void submit('schedule')}>
                    审核并智能排期</button>}
            {entry && editable && !dirty && <button className={suggestion && !schedule ? '' : 'edition-primary'} disabled={busy || !confirmed}
                onClick={() => void submit('publish')}>{schedule ? '审核并定时发布' : '审核并发布'}</button>}
            {!editable && !working(entry?.ai) && <button disabled={busy} onClick={() => void submit('reopen')}>转回草稿</button>}
            {entry && !working(entry.ai) && entry.state !== 'archived' && <button disabled={busy || dirty} onClick={() => void submit('archive')}>
                {entry.state === 'published' ? '下架' : '归档'}</button>}
        </div>
    </section>;
}

export function AdminReadings() {
    const [state, setState] = useState<State>('draft');
    const [page, setPage] = useState(1);
    const [version, setVersion] = useState(0);
    const [checked, setChecked] = useState<string[]>([]);
    const [listing, setListing] = useState<List>();
    const [plan, setPlan] = useState<Plan>();
    const [planError, setPlanError] = useState(false);
    const [refreshPlan, setRefreshPlan] = useState(0);
    const [costs, setCosts] = useState<ReadingReport>();
    const [costError, setCostError] = useState(false);
    const [config, setConfig] = useState<Automation>();
    const [catalog, setCatalog] = useState<Catalog>();
    const [editor, setEditor] = useState<Detail | null>();
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        const controller = new AbortController();
        const {signal} = controller;
        setError(''); setListing(undefined); setChecked([]);
        Promise.all([api<List>(path + '?state=' + state + '&page=' + page, {signal}),
            api<Catalog>(path + '/sources', {signal}), api<Automation>(path + '/automation', {signal})]).then(([list, info, ai]) => {
                if (signal.aborted) return;
                setListing(list); setCatalog(info); setConfig(ai);
            }).catch(e => {if (!signal.aborted) setError(message(e));});
        return () => controller.abort();
    }, [state, page, version]);
    const refresh = () => setRefreshPlan(n => n + 1);
    const processing = !!(editor ? working(editor.ai) : listing?.items.some(row => working(row.ai)));
    useEffect(() => {
        const controller = new AbortController();
        const {signal} = controller;
        api<Plan>(path + '/plan', {signal}).then(value => {
            if (!signal.aborted) {setPlan(value); setPlanError(false);}
        }).catch(() => {if (!signal.aborted) {setPlan(undefined); setPlanError(true);}});
        api<ReadingReport>(path + '/costs', {signal}).then(report => {
            if (!signal.aborted) {setCosts(report); setCostError(false);}
        }).catch(() => {if (!signal.aborted) setCostError(true);});
        return () => controller.abort();
    }, [version, processing, editor?.id, editor?.revision, refreshPlan]);
    useEffect(() => {
        if (!plan) return;
        const timer = setTimeout(() => setVersion(v => v + 1), plan.next_issue_ms + 500);
        return () => clearTimeout(timer);
    }, [plan]);

    useEffect(() => {
        if (busy || (editor !== undefined ? !working(editor?.ai) : !listing?.items.some(r => working(r.ai)))) return;
        const controller = new AbortController();
        const timer = setInterval(async () => {
            const {signal} = controller;
            try {
                if (editor) {
                    const fresh = await api<Detail>(path + '/' + editor.id, {signal});
                    if (!signal.aborted && (fresh.revision !== editor.revision || fresh.ai?.status !== editor.ai?.status)) setEditor(fresh);
                } else {
                    const fresh = await api<List>(path + '?state=' + state + '&page=' + page, {signal});
                    if (!signal.aborted) setListing(fresh);
                }
            } catch (e) {if (!signal.aborted) setError(message(e));}
        }, 3500);
        return () => {clearInterval(timer); controller.abort();};
    }, [busy, editor, listing, state, page]);
    const selectable = state === 'draft' || state === 'reviewed';
    const eligible = (listing?.items ?? []).filter(row => row.state === state && !working(row.ai) && row.ai?.status !== 'failed');
    const token = (row:Entry) => row.id + ':' + row.revision;
    const selected = eligible.filter(row => checked.includes(token(row)));
    const proposal = (id:string) => plan?.slots.find(s => s.candidate?.id === id)?.time;
    async function batch(action:'review'|'schedule'|'publish') {
        const items = selected.map(({id,revision}) => ({id, revision, schedule:proposal(id)}));
        const prompt = action === 'review' ? '已核对所选文章、练习、署名及展示许可，确认审核通过？通过后仍需发布。'
            : action === 'publish' ? '立即向所有学习者发布以下文章？' : '确认按以下北京时间排期？没有建议时段的文章会保留在已审核列表。';
        const detail = selected.map(row => (action === 'schedule' ? (proposal(row.id)?.replace('T',' ') ?? '无时段') + '　' : '') + row.title);
        if (busy || !items.length || !confirm([prompt, ...detail].join('\n'))) return;
        setBusy(true); setError(''); setNotice('');
        try {
            const result = await api<{done:Entry[];failed:{id:string;message:string}[]}>(path+'/batch',{body:{action,items,confirmed:true}});
            const skipped = result.failed.map(f => selected.find(row=>row.id===f.id)?.title + '（' + f.message + '）');
            setNotice(['成功 ' + result.done.length + ' 篇' + (action === 'review' && result.done.length ? ' · 请在「已审核」中发布' : ''),
                ...skipped].join(' · '));
            setPage(1); setVersion(v => v + 1);
        } catch (e) {setError(message(e) + ' 请刷新列表核对结果。');}
        finally {setBusy(false);}
    }
    async function toggle(enabled: boolean) {
        if (enabled && !confirm('自动发送未编辑的 PLOS 和 Our World in Data 公开草稿给 DeepSeek 加工，会产生模型费用。确认开启？')) return;
        setBusy(true); setError('');
        try {setConfig(await api<Automation>(path + '/automation', {body:{enabled}})); setVersion(v => v+1);}
        catch (e) {setError(message(e));}
        finally {setBusy(false);}
    }
    async function open(id: string, saved = false) {
        setBusy(true); setError(''); setNotice('');
        try {
            setEditor(await api<Detail>(path + '/' + id));
            if (saved) setNotice('草稿已保存。核对内容后，在下方确认审核并选择发布时间。');
            window.scrollTo(0, 0);
        } catch (e) {setError(message(e));}
        finally {setBusy(false);}
    }
    async function collect(provider: 'plos' | 'owid') {
        setBusy(true); setError(''); setNotice('正在采集 ' + labels[provider] + '…');
        try {
            const result = await api<Batch>(path + '/collect', {body: {provider}});
            setNotice(labels[provider] + ' 新增 ' + result.added + ' 份草稿' + (result.failures.length ? '，待处理原因见采集记录。' : '。'));
            setState('draft'); setPage(1); setVersion(v => v + 1);
        } catch (e) {setNotice(''); setError(message(e));}
        finally {setBusy(false);}
    }
    function done(row: Entry) {
        setPage(1); setState(row.state); setVersion(v => v + 1);
        if (row.state === 'draft') void open(row.id, !working(row.ai));
        else {
            setEditor(undefined);
            const when = row.state === 'scheduled' && row.publish_at ? ' · ' + asDate(row.publish_at) : '';
            setNotice(row.title + ' · ' + states[row.state] + when);
            window.scrollTo(0, 0);
        }
    }
    return <div className="edition-admin admin-stack">
        <div className="admin-flex-between">
            <h1>外刊管理中心</h1>
            {editor === undefined && <div className="edition-actions">
                <button disabled={busy} onClick={() => {setVersion(v => v + 1); setNotice('');}}><Icon name="refresh" size={16}/>刷新</button>
                <button disabled={busy} className="edition-primary" onClick={() => {setEditor(null); setNotice(''); setError('');}}>
                    <Icon name="pen" size={16}/>导入文章</button>
            </div>}
        </div>
        {error && <p role="alert" className="error">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {planError && <p role="alert" className="admin-subnote">排期读取失败。<button onClick={refresh}>重试</button></p>}
        {costError && <p role="alert" className="admin-subnote">费用读取失败，请刷新后重试。</p>}
        {editor !== undefined ? <Editor config={config} refresh={refresh}
            suggestion={editor ? plan?.slots.find(s => s.candidate?.id === editor.id)?.time : undefined} charge={!costError && editor ? costs?.by_article[editor.id] : undefined} key={editor?.id + '-' + editor?.revision} entry={editor}
            close={() => {setEditor(undefined); setVersion(v => v + 1);}} done={done}/> : <>
            {plan && <ReadingPlan plan={plan} busy={busy} open={id => void open(id)}/>}
            {config && <section className="admin-panel admin-pad edition-automation">
                <div><h2>DeepSeek 自动加工 · {config.enabled ? '已开启' : '已关闭'}</h2>
                    <p className="admin-subnote">{!config.available ? '请在服务器配置 DeepSeek 官方接口' : config.paused ? '全站 AI 已暂停' :
                        config.model + ' · 仅自动处理未编辑的公开采集稿。手动导入稿需逐篇确认。'}</p></div>
                <button disabled={busy || (!config.available && !config.enabled)} onClick={() => void toggle(!config.enabled)}>
                    {config.enabled ? '关闭自动加工' : '开启自动加工'}</button>
            </section>}
            {!costError && costs && <ReadingCosts report={costs}/>}
            <div className="edition-states">{(Object.keys(states) as State[]).map(key =>
                <button key={key} disabled={busy} aria-pressed={key === state} onClick={() => {setState(key); setPage(1); setNotice('');}}>
                    {states[key]}<b>{listing?.counts[key] ?? '–'}</b>
                </button>)}</div>
            <section className="admin-panel admin-pad">
                <div className="admin-flex-between"><h2>{states[state]}文章</h2><span className="admin-subnote">北京时间</span></div>
                {selectable && !!listing?.items.length && <div className="edition-actions edition-batch">
                    <label className="admin-check"><input type="checkbox" disabled={busy || !eligible.length}
                        checked={!!eligible.length && selected.length === eligible.length}
                        onChange={e => setChecked(e.target.checked ? eligible.map(token) : [])}/>全选本页</label>
                    <span>已选 {selected.length} 篇</span>
                    {state === 'draft' ? <button disabled={busy || !selected.length} className="edition-primary"
                        onClick={() => void batch('review')}>一键审核</button> : <>
                        <button disabled={busy || !selected.some(row => proposal(row.id))} className="edition-primary"
                            onClick={() => void batch('schedule')}>按推荐时段排期</button>
                        <button disabled={busy || !selected.length} onClick={() => void batch('publish')}>立即发布</button>
                    </>}
                </div>}
                {!listing && !error && <p>正在读取…</p>}
                {listing?.items.length === 0 && <p className="edition-empty">{state === 'draft'
                    ? '暂无待审核文章。可导入文章，或在下方选择来源采集。' : '此处暂无文章。'}</p>}
                {listing?.items.map(row => <article className="edition-row" key={row.id}>
                    <div><strong>{selectable && <input className="edition-pick" type="checkbox" aria-label={'选择' + row.title}
                        disabled={busy || !eligible.includes(row)} checked={selected.includes(row)}
                        onChange={e => setChecked(e.target.checked ? [...checked,token(row)] : checked.filter(k => k !== token(row)))}/>}{row.title}</strong>
                        {state === 'reviewed' && <p className="admin-subnote">{proposal(row.id)
                            ? '建议 ' + proposal(row.id)?.replace('T',' ') : '暂无推荐时段，可立即发布'}</p>}
                        <p className="admin-subnote">{[row.publication, row.level, row.word_count + ' 词', row.ai && progress[row.ai.status]].filter(Boolean).join(' · ')}
                            {!costError && costs?.by_article[row.id] && <ArticleCost charge={costs.by_article[row.id]}/>}</p>
                    </div>
                    <span>{row.publish_at ? '发布 ' + asDate(row.publish_at) : '更新 ' + formatTime(row.updated_at)}</span>
                    <button disabled={busy} onClick={() => void open(row.id)}>{state === 'draft' ? '编辑审核' : '查看'}</button>
                </article>)}
                {listing && (page > 1 || listing.counts[state] > 15) && <div className="admin-pager">
                    <button disabled={busy || page === 1} onClick={() => setPage(page - 1)}>上一页</button>
                    <span>{page} / {Math.ceil(listing.counts[state] / 15)}</span>
                    <button disabled={busy || page * 15 >= listing.counts[state]} onClick={() => setPage(page + 1)}>下一页</button>
                </div>}
            </section>
            {catalog && <Sources catalog={catalog} busy={busy} collect={key => void collect(key)}/>}
        </>}
    </div>;
}
