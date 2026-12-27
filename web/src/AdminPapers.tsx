import {useDeferredValue, useEffect, useMemo, useRef, useState} from 'react';
import {postgraduateTypes, postgraduateExams} from './postgraduate';
import {Icon} from './Icons';
import {examNames, paperStates, parsePaper, studentSections, paperSolutions, splitExamDocument, type ParsedPaper, type PaperImage} from '../../shared/exam-paper.mjs';
import {api, formatTime, message} from './api';
import {OriginalFigure, PaperImages, readOriginal} from './PaperImages';
import {PaperSheet, Solution} from './ExamSheet';
import './papers.css';

type State = keyof typeof paperStates;
type Fields = {
    exam: keyof typeof examNames; year: string; title: string; edition: string;
    source: string; answers: string; filename: string; answer_filename: string; images: PaperImage[];
};
type Row = Pick<Fields, 'title' | 'edition' | 'exam'> & {
    year: number; _id: string; revision: number; state: State;
    count: number; answered: number; issues: number; updated_at: string; image_count?: number; published_count?: number;
};
type Paper = Row & {published_sections?: number[]; rights_note?: string; withdrawal_reason?: string} & Pick<Fields, 'source' | 'answers' | 'filename' | 'answer_filename' | 'images'>;
type Listing = { items: Row[]; total: number; pages: number; years: number[] };
type Action = 'create' | 'save' | 'review' | 'publish' | 'unpublish' | 'archive' | 'reopen' | 'delete';

const endpoint = '/admin/papers';
const examOptions = Object.entries(examNames).map(([key, label]) => <option key={key} value={key}>{label}</option>);
const blank: Fields = {
    exam: 'postgraduate1', year: String(new Date().getFullYear()), edition: '', title: '',
    source: '', answers: '', filename: '', answer_filename: '', images: []
};
const example = {
    ...blank, title: '阅读理解 · 城市花园（示例）', edition: 'Text 1',
    source: `Text 1
A small city garden opened beside the library last spring. The volunteers expected visitors to come for the flowers. Instead, many came to meet their neighbors.

21. Where was the garden built?
[A] Near the station.
[B] Beside the library.
[C] Behind the school.
[D] Inside a park.

22. Why did many people visit the garden?
[A] To meet their neighbors.
[B] To buy flowers.
[C] To borrow books.
[D] To find work.`,
    answers: '21B | 第一句中的 beside the library 说明了花园的位置。 | 依据: A small city garden opened beside the library last spring. | A: 原文没有提到车站。 | B: Beside the library 与原文中的地点一致。 | C: 原文没有提到学校。 | D: 花园在图书馆旁，文中未说它位于公园内。\n22A | 最后一句点明了人们来访的原因。'
};

function Preview({paper, images, locate}: { paper: ParsedPaper; images: PaperImage[]; locate?: (line: number) => void }) {
    const [show, setShow] = useState(false);
    const preview = useRef<HTMLElement>(null);
    const originals = new Map(images.map(image => [image.number, image]));
    const writing = paper.sections.filter(s => s.kind === 'writing').length;
    return <section className="paper-preview" ref={preview} aria-label="试卷预览">
        <div className="paper-line paper-jump">
            {paper.sections.length > 1 ? <select aria-label="跳转题型" value="" onChange={event => {
                const pane = preview.current!;
                const target = pane.querySelectorAll('.paper-section')[Number(event.target.value)];
                if (event.target.value === 'top') pane.scrollTop = 0;
                else target?.scrollIntoView({block: 'start'});
            }}>
                <option value="" disabled>试卷预览 · 跳转题型</option>
                <option value="top">回到顶部</option>
                {paper.sections.map((s, i) => <option key={i} value={i}>
                    {s.title} · {s.questions.length} 题
                </option>)}
            </select> : <h2>试卷预览</h2>}
            <button type="button" aria-pressed={show}
                    onClick={() => setShow(!show)}>{show ? '隐藏答案' : '显示答案'}</button>
        </div>
        <p className="paper-count">共 {paper.count} 题 ·
            已匹配 {paper.answered} 个答案{writing > 0 && ` · 写作 ${writing} 题无需答案`}</p>
        {paper.issues.length > 0 && <details className="paper-issues" open>
            <summary>有 {paper.issues.length} 处需要核对</summary>
            <ul>{paper.issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul>
        </details>}
        {!paper.sections.length ? <p className="paper-placeholder">录入后，原文、题目和选项会在这里分开展示。</p> : <>
            {paper.sections.map((section, i) => <section key={i} className="paper-section">
                <div className="paper-line">
                    <h3>{section.title}</h3>
                    {locate && section.sourceLine !== undefined && <button type="button"
                                                                           onClick={() => locate(section.sourceLine!)}>定位原文</button>}
                </div>
                <p lang="en">{section.passage}</p>
                {section.kind==='bank' && <p lang="en">{Object.entries(section.choices ?? {})
                    .map(([k,v])=>'['+k+'] '+v).join('　')}</p>}
                {section.questions.map((question, index) => <div className="paper-question" key={index}>
                    <strong>{question.label ?? question.number+'.'} {question.stem}</strong>
                    {originals.has(question.number) && <OriginalFigure image={originals.get(question.number)!}/>}
                    {Object.entries(question.options).map(([letter, option]) =>
                        <div key={letter} data-answer={show && question.answer === letter}>
                            <b>{letter}</b><span>{option}</span>
                        </div>)}
                    {show && section.kind !== 'writing' &&
                        <p>{section.kind === 'translation' ? '参考译文' : '参考答案'} {question.answer || '待核对'}{question.explanation && ' · ' + question.explanation}</p>}
                </div>)}
            </section>)}
        </>}
    </section>;
}

function PaperEditor({initial, close, refresh}: {
    initial: Paper | Fields; close: () => void; refresh: (action: Action) => void;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const sourceInput = useRef<HTMLTextAreaElement>(null);
    const [saved, setSaved] = useState(() => '_id' in initial
        ? {id: initial._id, revision: initial.revision, state: initial.state} : null);
    const [fields, setFields] = useState<Fields>(() => {
        const {title, exam, year, edition, source, answers, filename, answer_filename} = initial;
        return {title, exam, year: String(year), edition, source, answers, filename, answer_filename, images: initial.images ?? []};
    });
    const [release, setRelease] = useState(false);
    const [selected, setSelected] = useState<number[] | undefined>('_id' in initial ? initial.published_sections : undefined);
    const [rights, setRights] = useState('_id' in initial ? initial.rights_note ?? '' : '');
    const [explanations,setExplanations] = useState(false);
    const [translations,setTranslations] = useState(false);
    const [allowed, setAllowed] = useState(false);
    const [reason, setReason] = useState('_id' in initial ? initial.withdrawal_reason ?? '' : '');
    const [dirty, setDirty] = useState(false);
    const [preview, setPreview] = useState(false);
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const deferredSource = useDeferredValue(fields.source);
    const deferredAnswers = useDeferredValue(fields.answers);
    const imageNumbers = useMemo(() => fields.images.map(image => image.number), [fields.images]);
    const parsed = useMemo(
        () => parsePaper(deferredSource, deferredAnswers, imageNumbers, fields.exam),
        [deferredSource, deferredAnswers, imageNumbers, fields.exam]
    );
    const state = saved?.state ?? 'draft';
    const editable = state === 'draft';
    const live = state === 'published';
    const all = parsed.sections.map((_, i) => i);
    const indices = selected ?? all;
    const sheet = release ? studentSections(parsed.sections, indices) : [];
    const selectedCount = sheet.reduce((n, section) => n + section.questions.length, 0);

    const available = release ? paperSolutions(parsed.sections,indices,true,true) : {};
    const shared = release ? paperSolutions(parsed.sections,indices,explanations,translations) : {};
    function resetPermission() {
        setAllowed(false);
        setExplanations(false);
        setTranslations(false);
    }
    function selectSections(next: number[]) {
        setSelected(next);
        resetPermission();
    }

    function toggleRelease() {
        setRelease(!release);
        resetPermission();
        setError('');
        setNotice('');
    }

    useEffect(() => {
        const el = dialog.current!;
        el.showModal();
        return () => el.close();
    }, []);
    useEffect(() => {
        if (!dirty && !busy) return;
        const warn = (e: BeforeUnloadEvent) => {
            e.preventDefault();
            e.returnValue = true;
        };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [dirty, busy]);

    function dismiss() {
        if (!busy && (!dirty || window.confirm('尚有修改未保存，确定放弃修改吗？'))) close();
    }

    function locate(line: number) {
        setPreview(false);
        requestAnimationFrame(() => {
            const input = sourceInput.current;
            if (!input) return;
            const lines = input.value.split('\n');
            const prefix = lines.slice(0, line).join('\n') + (line ? '\n' : '');
            // Selection alone doesn't scroll a textarea in all browsers. Measure wrapped lines at the same width.
            const measure = input.cloneNode(false) as HTMLTextAreaElement;
            measure.removeAttribute('id');
            Object.assign(measure.style, {
                position: 'absolute', visibility: 'hidden', width: input.offsetWidth + 'px',
                height: '1px', minHeight: '0', overflowY: 'scroll'
            });
            measure.value = prefix;
            input.after(measure);
            const offset = measure.scrollHeight;
            measure.remove();
            input.focus();
            input.setSelectionRange(prefix.length, prefix.length + lines[line].length);
            input.scrollTop = offset - input.clientHeight / 2;
            input.scrollIntoView({block: 'center'});
        });
    }

    function update(changes: Partial<Fields>) {
        setFields(prev => ({...prev, ...changes}));
        setDirty(true);
        setError('');
        setNotice('');
    }

    function importSource(text: string, filename = '', warning = '') {
        const doc = splitExamDocument(text);
        if (doc.source.length > 60000 || doc.answers.length > 12000) {
            setError('试卷最多 6 万字，答案最多 1.2 万字，请分篇导入。');
            return;
        }
        if (!doc.source.trim()) return setError('没有读到题面，请将答案文件导入参考答案栏。');
        if ((fields.source || fields.images.length) && !window.confirm('导入将替换原文和当前答案，并移除原图附件。继续吗？')) return;
        if (!fields.source && fields.answers && doc.answers && !window.confirm('随卷答案将替换当前答案。继续吗？')) return;
        const name = filename.replace(/\.[^.]+$/, '');
        const exam = doc.exam ?? splitExamDocument(name).exam ?? (/六级/i.test(name) ? 'cet6'
            : /四级/i.test(name) ? 'cet4' : fields.exam);
        const year = doc.year || name.match(/(?:19|20)\d{2}/)?.[0] || fields.year;
        const title = doc.exam && doc.year ? year + ' 年' + examNames[exam] : name.slice(0, 120);
        update({
            title: fields.title || title, exam, year, source: doc.source, images: [], filename: filename.slice(0, 240),
            ...((doc.answers || fields.source) && {
                answers: doc.answers,
                answer_filename: doc.answers ? filename.slice(0, 240) : ''
            })
        });
        setNotice(warning || (doc.answers ? '已分开题面与参考答案，请预览校对。' : '已提取文字，请核对题目和选项。'));
    }

    async function addImage(file: File, number: number) {
        setBusy('正在读取原图…');
        setError('');
        setNotice('');
        try {
            const images = await readOriginal(file, number, fields.images);
            update({images});
            setNotice('已添加第 ' + number + ' 题原图，请保存草稿。');
        } catch (err) {
            setError(message(err));
        } finally {
            setBusy('');
        }
    }

    async function loadFile(file: File, isAnswer: boolean) {
        if (isAnswer && fields.answers && !window.confirm('导入将替换当前答案和解析。继续吗？')) return;
        setError('');
        setNotice('');
        setBusy('正在读取文件…');
        try {
            if (file.size > 20 * 1024 * 1024) throw new Error('文件超过 20 MB，请分篇导入。');
            if (!/\.(md|markdown|pdf|txt)$/i.test(file.name)) throw new Error('请选择 Markdown、文字版 PDF 或 TXT 文件。');
            const {text, warning} = /\.pdf$/i.test(file.name)
                ? await (await import('./paperFile')).extractPaper(file, setBusy)
                : {text: await file.text(), warning: ''};
            if (!text.trim() || text.includes('\uFFFD') || text.includes('\0')) throw new Error('无法识别文字，请检查内容或使用 UTF-8 文本。');
            if (isAnswer) {
                const answers = splitExamDocument(text).answers || text;
                if (answers.length > 12000) throw new Error('答案超过 1.2 万字，请分篇导入。');
                update({answers, answer_filename: file.name.slice(0, 240)});
                setNotice(warning || '已读取答案，请核对题号与解析。');
                return;
            }
            importSource(text, file.name, warning);
        } catch (err) {
            setError(message(err));
        } finally {
            setBusy('');
        }
    }

    function importButton(isAnswer: boolean) {
        if (!editable) return null;
        const field = isAnswer ? 'paper-answers-file' : 'paper-source-file';
        return <>
            <input id={field} type="file" hidden accept=".md,.markdown,.txt,.pdf" onChange={e => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void loadFile(file, isAnswer);
            }}/>
            <button type="button" onClick={() => document.getElementById(field)?.click()}>
                {isAnswer ? '导入答案' : '导入试卷'}
            </button>
        </>;
    }

    async function submit(action: Action) {
        if (busy) return;
        if (action === 'delete' && !window.confirm('永久删除这份草稿及其答案？此操作无法撤销。')) return;
        if (action === 'review' && !window.confirm('确认已对照原卷核实题目和答案？校对后仍仅管理员可见。')) return;
        if (action === 'archive' && !window.confirm('将这份试卷移入归档？可随时恢复为草稿。')) return;
        const writing = action === 'save' || action === 'create';
        if (writing && (!fields.title.trim() || !fields.source.trim() || !/^(19\d\d|20\d\d|2100)$/.test(fields.year))) {
            setPreview(false);
            setError('请填写试卷名称、年份和原文。');
            return;
        }
        setBusy('正在保存…');
        setError('');
        setNotice('');
        try {
            const result = await api<{ id: string; revision: number }>(endpoint, {
                body: {
                    ...(writing ? fields : {}),
                    action,
                    id: saved?.id,
                    revision: saved?.revision,
                    confirmed: action === 'delete' || action === 'unpublish' || (action === 'publish' && allowed),
                    ...(action === 'publish' && {sections: indices, rights_note: rights.trim(),
                        share_explanations:explanations, share_translations:translations}),
                    ...(action === 'unpublish' && {reason: reason.trim()})
                }
            });
            refresh(action);
            if (action === 'delete' || action === 'archive') return close();
            if (action === 'publish' || action === 'unpublish') {
                setSaved({...result, state: action === 'publish' ? 'published' : 'withdrawn'});
                setRelease(false);
                setAllowed(false);
                if (action === 'publish') setReason('');
                setNotice(action === 'publish' ? '已发布到「考试训练」，共 ' + selectedCount + ' 题。' : '已下架，学生无法再打开此版本。');
                return;
            }
            setSaved({...result, state: action === 'review' ? 'reviewed' : 'draft'});
            setDirty(false);
            setNotice(action === 'review' ? '已校对，仅管理员可见。' : writing ? '草稿已保存。' : '已恢复为草稿。');
            if (action === 'reopen') {
                setPreview(false);
                setSelected(undefined);
                setRights('');
                setReason('');
            }
        } catch (err) {
            setError(message(err));
        } finally {
            setBusy('');
        }
    }

    return <dialog className="paper-dialog" ref={dialog} aria-labelledby="paper-edit-title"
                   onCancel={e => {
                       e.preventDefault();
                       dismiss();
                   }}>
        <div className="paper-editor">
            <header className="paper-line">
                <h2 id="paper-edit-title">{release ? (live ? '下架试卷' : '发布试卷') : saved ? '试卷详情' : '新建试卷'}</h2>
                <span className="paper-state" data-state={state}>{dirty ? '未保存' : paperStates[state]}</span>
                <button type="button" onClick={dismiss} disabled={!!busy} aria-label="关闭试卷">关闭</button>
            </header>
            {release ? <div className="paper-release">
                <fieldset disabled={!!busy}>
                    <h3>{fields.title}</h3>
                    <p className="paper-help">{examNames[fields.exam]} · {fields.year} 年{fields.edition && ' · ' + fields.edition}</p>
                    {live ? <>
                        <p>下架后，学生将无法从试卷库或原链接打开这份试卷。可以重新发布，或恢复为草稿后修改。</p>
                        <label>下架原因<input maxLength={240} value={reason} onChange={e=>setReason(e.target.value)}
                            placeholder="如需校正第 21 题的选项"/></label>
                        <p className="paper-help">授权来源 · {rights}</p>
                    </> : <>
                        {state==='withdrawn' && reason && <p className="paper-help">上次下架原因 · {reason}</p>}
                        <div className="paper-line"><strong>公开范围</strong>
                            <button onClick={()=>selectSections(indices.length===all.length ? [] : all)}>
                                {indices.length===all.length ? '清空选择' : '选择整卷'}</button></div>
                        <div className="paper-scope">
                            {parsed.sections.map((section,i)=><label key={i}>
                                <input type="checkbox" checked={indices.includes(i)} onChange={e=>selectSections(
                                    e.target.checked ? [...indices,i] : indices.filter(id=>id!==i))}/>
                                {section.title} · {section.questions.length} 题
                            </label>)}
                        </div>
                        <label>题面和配图的授权来源<input maxLength={240} value={rights} placeholder="如本站原创、授权单位及许可范围"
                            onChange={e=>{setRights(e.target.value);setAllowed(false);}}/></label>
                        <div className="paper-scope">
                            {Object.values(available).some(n=>!n.translation) && <label>
                                <input type="checkbox" checked={explanations} onChange={e=>{
                                    setExplanations(e.target.checked);setAllowed(false);
                                }}/>已获授权，交卷后公开所选题目的解析和原文依据</label>}
                            {Object.values(available).some(n=>n.translation) && <label>
                                <input type="checkbox" checked={translations} onChange={e=>{
                                    setTranslations(e.target.checked);setAllowed(false);
                                }}/>已获授权，交卷后公开所选题目的参考译文</label>}
                        </div>
                        <label className="paper-permission"><input type="checkbox" checked={allowed} onChange={e=>setAllowed(e.target.checked)}/>
                            我已核对学生预览，所选题面和配图均可向本站学生公开，且不含答案、解析或参考译文。交卷后可展示客观题答案字母。</label>
                    </>}
                </fieldset>
                <div className="paper-student-preview">
                    <strong>学生预览 · {sheet.length} 部分 · {selectedCount} 题</strong>
                    {!live && Object.keys(shared).length>0 && <details className="paper-after-preview">
                        <summary>核对交卷后公开的内容（{Object.keys(shared).length} 题）</summary>
                        {Object.entries(shared).map(([number,note])=><div key={number}>
                            <strong>{note.translation && fields.exam.startsWith('cet') ? '汉译英' : '第 '+number+' 题'}</strong><Solution note={note}/></div>)}
                    </details>}
                    {sheet.length ? <PaperSheet key={indices.join(',')} sections={sheet} images={fields.images}/> :
                        <p className="paper-help">请选择要发布的篇章。</p>}
                </div>
            </div> : <>
            <div className="paper-switch">
                <button aria-pressed={!preview} onClick={() => setPreview(false)}>录入</button>
                <button aria-pressed={preview} onClick={() => setPreview(true)}>预览与校对
                    {fields.source && parsed.issues.length > 0 &&
                        <span aria-hidden="true">({parsed.issues.length})</span>}
                </button>
            </div>
            <div className="paper-split" data-preview={preview}>
                <fieldset disabled={!editable || !!busy} className="paper-inputs">
                    <div className="paper-fields">
                        <label>考试类型<select value={fields.exam}
                                               onChange={e => update({exam: e.target.value as Fields['exam']})}>{examOptions}</select></label>
                        <label>年份<input type="text" inputMode="numeric" maxLength={4} value={fields.year}
                                          onChange={e => update({year: e.target.value})}/></label>
                        <label>场次 / 卷别<input placeholder="如 6 月第一套" maxLength={60} value={fields.edition}
                                                 onChange={e => update({edition: e.target.value})}/></label>
                    </div>
                    <label>试卷名称<input maxLength={120} value={fields.title}
                                          placeholder="如 2025 考研英语一 · 阅读理解"
                                          onChange={e => update({title: e.target.value})}/></label>
                    <div className="paper-line">
                        <label htmlFor="paper-source">原文与题目</label>
                        {importButton(false)}
                    </div>
                    {fields.filename && <p className="paper-file">{fields.filename}</p>}
                    <textarea id="paper-source" ref={sourceInput} value={fields.source} spellCheck={false} rows={11}
                              maxLength={60000}
                              onPaste={e => {
                                  const input = e.currentTarget;
                                  if (input.selectionStart || input.selectionEnd !== input.value.length) return;
                                  const raw = e.clipboardData.getData('text/plain');
                                  if (!splitExamDocument(raw).answers && !/Section\s+(?:I|Ⅰ|1)\s+Use of English|Part\s*(?:I|Ⅰ|1)\s*(Writing|写作)/i.test(raw)) return;
                                  e.preventDefault();
                                  importSource(raw);
                              }}
                              placeholder={'粘贴阅读原文，每道题另起一行。\n\n21. What is the main idea?\n[A] …\n[B] …\n[C] …\n[D] …'}
                              onChange={e => update({source: e.target.value})}/>
                    <p className="paper-help">支持 Markdown、文字版 PDF 和
                        TXT。四六级、考研英语一和英语二整卷可连同答案一起导入，配图请单独添加。</p>
                    {fields.exam.startsWith('postgraduate') && <p className="paper-help">
                        专项首行写「完形填空」「新题型 · 小标题匹配」等题型名，阅读以 Text 1 开始。
                        完形标【1】至【20】，下方逐行列题号和四个选项。新题型标 (41) 至 (45)，文末列 [A] 至 [G]。
                        段落排序另列「排序框：D 41 42 A 43 44 45」，字母代表固定段落。</p>}
                    {fields.exam==='postgraduate2' && <p className="paper-help">
                        英语二整卷在 Section III Translation 下录入第 46 题英文短文，在 Section IV Writing 下以
                        47. Directions 和 48. Directions 分别引出小作文和大作文。图表题请附图或另起一行写「图示：」及图表内容。</p>}
                    {(fields.exam==='cet4' || fields.exam==='cet6') && <p className="paper-help">
                        整卷保留 Part I Writing、Part II Listening、Part III Reading 和 Part IV Translation，标题各占一行。
                        听力 1–25 题列四个选项，学生可选本机音频。无听力材料可省略 Part II 及对应答案。
                        阅读 Section A 标【26】至【35】并列 [A] 至 [O] 备选词，Section B 标 [A] 起的段落和 36–45 题，
                        Section C 用 Passage One、Passage Two 分隔两篇仔细阅读。翻译下方填写中文原文。</p>}
                    <PaperImages paper={parsed} images={fields.images} editable={editable} add={addImage}
                        remove={number => {
                            if (window.confirm('移除第 ' + number + ' 题原图？保存草稿后生效。')) {
                                update({images: fields.images.filter(image => image.number !== number)});
                            }
                        }}/>
                    <div className="paper-line">
                        <label htmlFor="paper-answers">参考答案与解析（可后补）</label>
                        {importButton(true)}
                    </div>
                    {fields.answer_filename && <p className="paper-file">{fields.answer_filename}</p>}
                    <textarea id="paper-answers" rows={3} maxLength={12000} value={fields.answers}
                              placeholder={'21C 22B 23A\n或每题一行，如 21C | 依据第一段…'}
                              onChange={e => update({answers: e.target.value})}/>
                    <p className="paper-help">支持 21–25 ABCDA 或 21C 22B。带解析时每题一行，例如 21B | 总体解析 | 依据: 原文摘录 | A: 排除理由 | B: 正确理由。依据须逐字匹配原文才能定位。</p>
                    {fields.exam==='postgraduate2' && <p className="paper-help">
                        整卷请在客观题答案后另起一行，以「46. 」开头填写中文参考译文，可分段。两道写作题无需范文。发布时可单独授权学生交卷后查看译文。</p>}
                    {fields.exam.startsWith('cet') && <p className="paper-help">
                        整卷的客观题答案后另起一行，用「参考译文：」引出英文译文，可分段。写作无需范文。发布时可单独授权交卷后查看译文。</p>}
                </fieldset>
                <Preview paper={parsed} images={fields.images} locate={editable && !busy ? locate : undefined}/>
            </div>
            </>}
            <footer>
                {(busy || notice || error) && <p role={error ? 'alert' : 'status'}
                                                 className={error ? 'error' : 'paper-note'}>{busy || error || notice}</p>}
                <div className="paper-actions">
                    {release ? <>
                        <button disabled={!!busy} onClick={toggleRelease}>返回详情</button>
                        {live ? <button className="admin-danger-btn" disabled={!!busy || !reason.trim()}
                            onClick={()=>void submit('unpublish')}>确认下架</button> :
                            <button className="admin-primary-btn" disabled={!!busy || !allowed || !rights.trim() || !selectedCount}
                                onClick={()=>void submit('publish')}>确认发布（{selectedCount} 题）</button>}
                    </> : live ? <button className="admin-danger-btn" disabled={!!busy} onClick={toggleRelease}>下架试卷</button> : <>
                    {saved && !dirty && editable && <button disabled={!!busy} className="admin-danger-btn"
                                                            onClick={() => void submit('delete')}>删除草稿</button>}
                    {saved && !dirty && state !== 'archived' &&
                        <button disabled={!!busy} onClick={() => void submit('archive')}>归档</button>}
                    {editable ? <>
                        {saved && !dirty &&
                            <button disabled={!!busy || !!parsed.issues.length} className="admin-primary-btn"
                                    onClick={() => void submit('review')}>标记已校对</button>}
                        {(!saved || dirty) && <button disabled={!!busy} className="admin-primary-btn"
                                                      onClick={() => void submit(saved ? 'save' : 'create')}>保存草稿</button>}
                    </> : <button disabled={!!busy} onClick={() => void submit('reopen')}>恢复为草稿</button>}
                    {(state==='reviewed' || state==='withdrawn') &&
                        <button className="admin-primary-btn" disabled={!!busy || !!parsed.issues.length} onClick={toggleRelease}>
                            {state==='withdrawn' ? '重新发布' : '发布试卷'}</button>}
                    </>}
                </div>
            </footer>
        </div>
    </dialog>;
}

export function AdminPapers() {
    const [editor, setEditor] = useState<Paper | Fields | null>(null);
    const [listing, setListing] = useState<Listing | null>(null);
    const [filters, setFilters] = useState({q: '', exam: '', year: '', state: ''});
    const [page, setPage] = useState(1);
    const [revision, setRevision] = useState(0);
    const [loading, setLoading] = useState(true);
    const [opening, setOpening] = useState(false);
    const [error, setError] = useState('');
    const filtered = Object.values(filters).some(Boolean);

    function refresh(action?: Action) {
        if (action === 'create') change({q: '', exam: '', year: '', state: ''});
        setRevision(r => r + 1);
    }

    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        setError('');
        const params = new URLSearchParams({...filters, q: filters.q.trim(), page: String(page)});
        const timer = setTimeout(() => {
            void api<Listing>(endpoint + '?' + params, {signal: controller.signal}).then(result => {
                if (controller.signal.aborted) return;
                if (page > Math.max(1, result.pages)) setPage(Math.max(1, result.pages));
                else setListing(result);
            }).catch(err => {
                if (!controller.signal.aborted) setError(message(err));
            }).finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });
        }, filters.q ? 220 : 0);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [filters, page, revision]);

    function change(filter: Partial<typeof filters>) {
        setPage(1);
        setFilters(old => ({...old, ...filter}));
    }

    async function open(id: string) {
        setOpening(true);
        setError('');
        try {
            if (id==='cet') {
                const sample = await api<Pick<Fields,'source'|'answers'>>('/admin/cet-example');
                setEditor({...blank,...sample,exam:'cet4',title:'四级阅读专项（原创示例）'});
            } else if (id.startsWith('cet') || id.startsWith('postgraduate')) {
                const [exam,type] = id.split('/');
                const endpoint = exam.startsWith('cet') ? '/admin/cet-example' : '/admin/postgraduate-example';
                const sample = await api<Pick<Fields,'source'|'answers'|'title'|'exam'>>(
                    endpoint+'?'+new URLSearchParams({exam,type}));
                setEditor({...blank,...sample,edition:type==='whole' ? '原创整卷' : '原创专项 · '+postgraduateTypes[type as keyof typeof postgraduateTypes]});
            } else setEditor(await api<Paper>(endpoint + '/' + id));
        } catch (err) {
            setError(message(err));
        } finally {
            setOpening(false);
        }
    }

    return <div className="papers">
        <div className="admin-heading">
            <h1>题库管理</h1>
            <button disabled={opening} className="admin-primary-btn" onClick={() => setEditor(blank)}>
                <Icon name="plus"/>新建试卷
            </button>
        </div>
        <section className="admin-panel">
            <div className="paper-line paper-top">
                <h2>试卷库</h2>
                <span>仅已发布的题面可在学生端查看</span>
                <select aria-label="考研录入示例" value="" disabled={opening} onChange={e=>void open(e.target.value)}>
                    <option value="" disabled>考研录入示例</option>
                    {Object.entries(postgraduateExams).map(([exam,types])=>
                        <optgroup key={exam} label={examNames[exam as keyof typeof examNames]}>
                            {types.map(type=><option key={type} value={exam+'/'+type}>{postgraduateTypes[type]}</option>)}
                        </optgroup>)}
                </select>
                <select aria-label="四六级录入示例" value="" disabled={opening} onChange={e=>void open(e.target.value)}>
                    <option value="" disabled>四六级录入示例</option>
                    <option value="cet4/whole">四级整卷（57 题）</option>
                    <option value="cet6/whole">六级整卷（57 题）</option>
                    <option value="cet">四级阅读专项</option>
                </select>
                <button disabled={opening} onClick={() => setEditor(example)}>查看录入示例</button>
            </div>
            <div className="paper-filters">
                <input aria-label="搜索试卷" type="search" placeholder="搜索试卷名称或卷别" value={filters.q}
                       maxLength={100} onChange={e => change({q: e.target.value})}/>
                <select aria-label="筛选考试" value={filters.exam} onChange={e => change({exam: e.target.value})}>
                    <option value="">全部考试</option>
                    {examOptions}
                </select>
                <select aria-label="筛选年份" value={filters.year} onChange={e => change({year: e.target.value})}>
                    <option value="">全部年份</option>
                    {filters.year && !listing?.years.includes(Number(filters.year)) && <option>{filters.year}</option>}
                    {listing?.years.map(year => <option key={year}>{year}</option>)}
                </select>
                <select aria-label="筛选状态" value={filters.state} onChange={e => change({state: e.target.value})}>
                    <option value="">全部状态</option>
                    {Object.entries(paperStates).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
            </div>
            {error && <p role="alert" className="admin-error-box">{error}
                <button onClick={() => refresh()}>重试</button>
            </p>}
            {loading ? <p className="admin-empty" role="status">正在查询试卷…</p>
                : listing && (listing.items.length ? <ul className="paper-list">
                {listing.items.map(row => <li key={row._id}>
                    <div className="paper-identity">
                        <Icon name="paper" size={24}/>
                        <div><strong>{row.title}</strong>
                            <small>{examNames[row.exam]} · {row.year}{row.edition && ' · ' + row.edition}</small>
                        </div>
                    </div>
                    <div className="paper-metrics">{row.state==='published' ? `已发布 ${row.published_count} / ${row.count} 题` :
                        `${row.count} 题 · ${row.answered} 个答案`}
                        {!!row.image_count && <small className="paper-image-count">{row.image_count} 张原图</small>}
                        {row.issues > 0 && <small>{row.issues} 处待核对</small>}
                    </div>
                    <span className="paper-state" data-state={row.state}>{paperStates[row.state]}</span>
                    <time dateTime={row.updated_at}>{formatTime(row.updated_at)} 更新</time>
                    <button disabled={opening}
                            onClick={() => void open(row._id)}>{row.state === 'draft' ? '编辑校对' : '查看试卷'}</button>
                </li>)}
            </ul> : <div className="paper-empty">
                <Icon name="paper" size={24}/>
                <h2>{filtered ? '没有匹配的试卷' : '还没有试卷'}</h2>
                {filtered ? <button onClick={() => change({q: '', exam: '', year: '', state: ''})}>清空筛选</button> :
                    <><p>导入四六级、考研英语一和英语二的整卷、专项或单篇阅读。支持 Markdown、文字版 PDF、TXT 和直接粘贴。</p>
                        <button className="admin-primary-btn" onClick={() => setEditor(blank)}>导入第一份试卷</button>
                    </>}
            </div>)}
            {listing && listing.total > 0 && !loading && <div className="admin-pager">
                <span>共 {listing.total} 份试卷</span>
                <button disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
                <span>{page} / {listing.pages}</span>
                <button disabled={page >= listing.pages} onClick={() => setPage(page + 1)}>下一页</button>
            </div>}
        </section>
        {editor && <PaperEditor initial={editor} close={() => setEditor(null)} refresh={refresh}/>}
    </div>;
}
