import {useEffect, useState} from 'react';
import {api, message, type ReadingGrade, type ReadingQuestion} from './api';

type Mistake = ReadingGrade & ReadingQuestion & {number:number; selected:string; quote:string; resolved:boolean};
type Entry = {
    id:string; title:string; date:string; publication:string; level?:string; difficulty:string;
    sentence:number; excerpt?:string; errors:Mistake[];
};
type Page = {items:Entry[]; has_more:boolean};
const initial = {q:'',date:'',difficulty:'',level:'',page:1};

export function ReadingHistory({mistakes}:{mistakes:boolean}) {
    const [query,setQuery] = useState(initial);
    const [data,setData] = useState<Page>();
    const [error,setError] = useState('');
    useEffect(() => {
        const controller = new AbortController();
        const {signal} = controller;
        setError('');
        setData(undefined);
        void api<Page>('/reading/history',{body:{...query,mistakes},signal})
            .then(page => {if (!signal.aborted) setData(page);})
            .catch(e => {if (!signal.aborted) setError(message(e));});
        return () => controller.abort();
    },[query,mistakes]);
    return <section className="archive-list" aria-label={mistakes ? '外刊错题本' : '阅读历史'}>
        <form className="archive-filter" onSubmit={e => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            setQuery({...initial,...Object.fromEntries(fields)});
        }} onReset={() => setQuery(initial)}>
            <label>查找文章<input name="q" type="search" placeholder="标题、英文单词或来源" maxLength={100}/></label>
            <label>最近阅读日期<input name="date" type="date"/></label>
            <label>难度<select name="difficulty"><option value="">全部难度</option>
                {['基础','进阶','挑战'].map(v => <option key={v}>{v}</option>)}</select></label>
            <label>考试目标<select name="level"><option value="">全部目标</option>
                {['四级','六级','考研','雅思','未分级'].map(v => <option key={v}>{v}</option>)}</select></label>
            <div className="button-row"><button className="button primary">查找</button>
                <button className="text-button" type="reset">清空</button></div>
        </form>
        {error ? <p role="alert" className="error">{error}</p> : !data ? <p role="status">正在查找…</p>
            : !data.items.length && <p className="surface muted">{query.q || query.date || query.level || query.difficulty ?
                '没有符合条件的文章，试试放宽筛选条件。' : mistakes ? '还没有错题。阅读理解中答错的题会保存在这里。' : '读过的外刊和自己导入的文章会出现在这里。'}</p>}
        {data?.items.map(item => {
            const path = '/stories/' + item.id;
            const count = item.errors.filter(e => !e.resolved).length;
            return <article className="surface archive-item" key={item.id}>
                <div className="small muted">{item.date} · {item.publication} · {item.difficulty}{item.level && ' · ' + item.level}</div>
                <h2><a href={path}>{item.title}</a></h2>
                {item.excerpt && <p lang="en">{item.excerpt}</p>}
                <div className="button-row">
                    <a href={path + (item.sentence ? '?sentence=' + item.sentence : '')}>
                        {item.sentence ? '定位原句 · 第 ' + item.sentence + ' 句' : '继续阅读'}</a>
                    {!!count && <a className="button subtle" href={path + '?retry=wrong'}>只练错题（{count}）</a>}
                </div>
                {mistakes && item.errors.map(row => <details key={row.number}>
                    <summary><b>{row.resolved ? '已订正' : '待复练'}</b> {row.number}. {row.stem}</summary>
                    <p>上次错选 {row.selected}. {row.options['ABCD'.indexOf(row.selected)]}</p>
                    <strong>正确答案 {row.answer}. {row.options['ABCD'.indexOf(row.answer)]}</strong>
                    <p>{row.explanation}</p>
                    <blockquote lang="en">{row.quote}</blockquote>
                    <a href={path + '?sentence=' + row.evidence}>定位原文 · 第 {row.evidence} 句</a>
                </details>)}
            </article>;
        })}
        {data && (query.page > 1 || data.has_more) && <div className="button-row">
            <button className="button subtle" disabled={query.page===1} onClick={() => setQuery({...query,page:query.page-1})}>上一页</button>
            第 {query.page} 页
            <button className="button subtle" disabled={!data.has_more} onClick={() => setQuery({...query,page:query.page+1})}>下一页</button>
        </div>}
    </section>;
}
