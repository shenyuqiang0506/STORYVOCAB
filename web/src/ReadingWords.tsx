import {useEffect, useMemo, useRef, useState} from 'react';
import {maxTargetWords, normalizeWord, type ReadingBlank} from '../../shared/cloze.mjs';
import {api, message, type Reviews, type Session, type StoryRecord} from './api';
import {useResource} from './useResource';
import {MaimemoWrite} from './MaimemoWrite';

type Status = 'learned' | 'unlearned' | 'unknown';
type Batch = {source:string; items:{spelling:string; status:Status}[]};
export type WordList = {selected:Set<string>; statuses?:Map<string,Status>};
type Props = {
    tokens:ReadingBlank[]; record:StoryRecord; mode:Session['mode'];
    list:WordList; change:(update:(previous:WordList) => WordList) => void;
    saving:boolean; save:(words:string[]) => Promise<void>; practice:(words:ReadingBlank[]) => void;
    back:()=>void;
};
const labels = {all:'全部', learned:'墨墨已学', unlearned:'未学', unknown:'状态未知', repeated:'反复出错', selected:'已选'};
type Filter = keyof typeof labels;
const batchSize = 1000;

export function ReadingWords({tokens,record,mode,list,change,saving,save,practice,back}:Props) {
    const {selected,statuses} = list;
    const {value:reviews,status} = useResource<Reviews>('/reviews');
    const [filter,setFilter] = useState<Filter>('all');
    const [search,setSearch] = useState('');
    const [limit,setLimit] = useState(60);
    const [querying,setQuerying] = useState(false);
    const [error,setError] = useState('');
    const [notice,setNotice] = useState('');
    const request = useRef<AbortController | null>(null);
    const scroll = useRef<HTMLDivElement>(null);
    useEffect(() => () => request.current?.abort(), []);
    const connected = mode === 'token' || mode === 'oidc' || mode === 'fixture';
    const rows = useMemo(() => {
        const mistakes = new Map(reviews?.mastery.map(item => [item.key,item.wrong_count]));
        const saved = new Set(record.saved_sentences?.map(item => item.word));
        return tokens.map(token => {
            const key = normalizeWord(token.word);
            return {token,key, surface:normalizeWord(token.text), saved:saved.has(key),
                state:statuses?.get(key) ?? 'unknown', wrong:mistakes.get(key) ?? 0};
        });
    }, [tokens,record.saved_sentences,reviews,statuses]);
    const counts = {all:rows.length,learned:0,unlearned:0,unknown:0,repeated:0,selected:selected.size};
    for (const row of rows) {
        counts[row.state]++;
        if (row.wrong >= 2) counts.repeated++;
    }
    const needle = normalizeWord(search);
    const matches = rows.filter(row => (filter === 'all' || row.state === filter ||
        (filter === 'repeated' && row.wrong >= 2) || (filter === 'selected' && selected.has(row.key))) &&
        (row.key.includes(needle) || row.surface.includes(needle)));
    const picked = rows.filter(row => selected.has(row.key));
    const allChecked = matches.length > 0 && matches.every(row => selected.has(row.key));
    function resetScroll() {
        setLimit(60);
        scroll.current?.scrollTo(0,0);
        scroll.current?.parentElement?.scrollTo(0,0);
    }
    function check(keys:string[], checked:boolean) {
        const next = new Set(selected);
        for (const key of keys) {
            if (checked) next.add(key);
            else next.delete(key);
        }
        setNotice('');
        change(prev => ({...prev,selected:next}));
    }
    async function query() {
        const controller = new AbortController();
        request.current = controller;
        setQuerying(true);
        setError('');
        const next = new Map<string,Status>();
        // Sort before splitting so even a large private article never sends its word order.
        const spellings = rows.map(row => row.key).sort();
        try {
            for (let i=0; i<spellings.length; i+=batchSize) {
                const result = await api<Batch>('/study/word-status',{
                    body:{spellings:spellings.slice(i,i+batchSize)}, signal:controller.signal
                });
                if (controller.signal.aborted) return;
                if (result.source !== mode) throw new Error('墨墨连接已变更，请刷新页面。');
                for (const item of result.items) next.set(item.spelling,item.status);
            }
        } catch (err) {
            if (!controller.signal.aborted) setError(message(err) + ' 未查到的词保留为状态未知。');
        } finally {
            if (!controller.signal.aborted) {
                change(prev => ({...prev,statuses:next}));
                setQuerying(false);
                resetScroll();
            }
        }
    }
    async function collect() {
        setNotice('');
        let done = 0;
        try {
            for (let i=0; i<picked.length; i+=batchSize) {
                const batch = picked.slice(i,i+batchSize).map(row => row.key);
                await save(batch);
                done += batch.length;
            }
            setNotice('已收藏 ' + done + ' 个词及原句，重复收藏会合并。');
        } catch (err) {
            setNotice((done ? '已确认收藏 ' + done + ' 词。' : '') + message(err) + ' 已保留勾选。');
        }
    }
    return <div className="reading-word-picker">
        <div className="word-status-query small">
            {connected ? <>
                <span>{mode === 'fixture' ? '使用模拟墨墨记录。' :
                    statuses ? '墨墨未返回记录的词标为未知。' : '仅向墨墨发送去重后的单词拼写。'}</span>
                <button type="button" className="text-button" onClick={() => void query()} disabled={querying || saving || !rows.length}>
                    {querying ? '查询中…' : statuses ? '重新查询' : '查询墨墨状态'}</button>
            </> : <span><a href="/account">连接墨墨</a>后可查看学习状态。现在可以选词、收藏和练习。</span>}
        </div>
        {error && <div role="alert" className="small error">{error}</div>}
        <div className="word-status-tabs" role="group" aria-label="词汇分类">
            {(Object.keys(labels) as Filter[]).map(key => <button key={key} type="button" aria-pressed={filter===key}
                onClick={() => {setFilter(key);resetScroll();}}>
                {labels[key]} <b>{key==='repeated' && !reviews ? '—' : counts[key]}</b>
            </button>)}
        </div>
        <div className="muted small">在词境累计答错 2 次，就会标为反复出错。</div>
        {status}
        <div className="word-status-tools small">
            <input type="search" value={search} aria-label="筛选读后词汇" placeholder="搜索拼写或原文词形"
                onChange={e => {setSearch(e.target.value);resetScroll();}}/>
            <button type="button" className="text-button" disabled={!matches.length || saving}
                onClick={() => check(matches.map(row => row.key),!allChecked)}>
                {allChecked ? '取消本组' : '全选本组'}（{matches.length}）</button>
            <button type="button" className="text-button" disabled={!selected.size || saving}
                onClick={() => check([...selected],false)}>清空已选</button>
        </div>
        <div ref={scroll} className="word-status-list">
            {matches.slice(0,limit).map(({key,token,surface,wrong,state,saved}) =>
                <label key={key} data-picked={selected.has(key)}>
                    <input type="checkbox" aria-label={'选择 ' + key} checked={selected.has(key)} disabled={saving}
                        onChange={e => check([key],e.target.checked)}/>
                    <span><strong lang="en">{token.word}</strong>
                        {surface !== key && <small className="word-original" lang="en">{token.text}</small>}
                        <small className="word-status-meta" data-state={state}>{labels[state]}
                            {wrong >= 2 && <em>答错 {wrong} 次</em>}{saved && <span>已收藏原句</span>}</small>
                    </span>
                </label>)}
            {!matches.length && <div className="muted small">当前筛选下没有单词。</div>}
            {matches.length > limit && <button className="text-button" type="button" onClick={() => setLimit(n => n+60)}>
                再显示 {Math.min(60,matches.length-limit)} 词</button>}
        </div>
        {notice && <div role="status" className="small">{notice} <a href="/vocabulary?shelf=saved">查看生词本</a></div>}
        <footer className="button-row">
            <button type="button" className="text-button" disabled={saving} onClick={back}>返回报告</button>
            <span className="small" aria-live="polite">已选 {picked.length} 词</span>
            {picked.length>0 && <MaimemoWrite words={picked.map(row=>row.key)} mode={mode} disabled={saving || querying}
                onChanged={()=>{change(prev=>({selected:prev.selected}));setFilter('all');setError('');}}/>}
            <button className="button subtle" type="button" disabled={!picked.length || saving} onClick={() => void collect()}>
                {saving ? '收藏中…' : '收藏到生词本'}</button>
            <button className="button primary" type="button" disabled={!picked.length || saving}
                onClick={() => practice(picked.slice(0,maxTargetWords).map(row => row.token))}>
                {picked.length > maxTargetWords ? '练习前 ' + maxTargetWords + ' 词' : '原文挖空'}</button>
        </footer>
    </div>;
}
