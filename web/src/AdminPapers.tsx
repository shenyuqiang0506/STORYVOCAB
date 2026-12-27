import {useEffect, useState} from 'react';
import {postgraduateTypes, postgraduateExams} from './postgraduate';
import {Icon} from './Icons';
import {examNames, paperStates} from '../../shared/exam-paper.mjs';
import {api, formatTime, message} from './api';
import {PaperEditor, blank, example, examOptions, endpoint, type Action, type Paper, type Fields, type Listing} from './PaperEditor';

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
