import {Suspense, useState} from 'react';
import {isTargetWord, normalizeWord, segmentText} from '../../shared/cloze.mjs';
import {lists, type ListId} from '../../shared/study-plan.mjs';
import {api, masteryLabels, masteryLevels, message, type MasteryItem, type Session} from './api';
import {MaimemoWrite} from './MaimemoWrite';
import {ExamTags, ListStatus, useExamWords} from './ExamWords';
import {FlashPractice} from './FlashPractice';
import {Icon} from './Icons';
import {ChunkBoundary, lazyWithRetry} from './lazy';
import {navigate, useLocation} from './router';
import {useResource} from './useResource';
import './vocabulary.css';

const Dictionary = lazyWithRetry(() => import('./Dictionary').then(mod => ({default:mod.Dictionary})));
const sources = {reading:'外刊', import:'我的导入', ai:'生成短文'};
type Origin = {
    story_id:string; title:string; source:keyof typeof sources; publication?:string;
    sentence:number; en:string; zh?:string; meaning?:string; surface:string; pinned:boolean;
};
type Entry = {
    word:string; headword:string; saved:boolean; phonetic?:string; meaning?:string;
    contexts:Origin[]; sources:Array<keyof typeof sources>; mastery?:MasteryItem;
};
type Book = {items:Entry[]};
const pageSize = 24;
const roundSize = 10;

function Examples({contexts}:{contexts:Origin[]}) {
    return <details className="book-contexts">
        <summary>{contexts.length} 条原句</summary>
        {contexts.map(c => <div className="book-example" key={c.story_id + ':' + c.sentence}>
            <div className="book-credit">
                <span>{c.publication || sources[c.source]}{c.pinned && ' · 已收藏原句'}</span>
                <a href={'/stories/' + c.story_id + '?sentence=' + c.sentence}>{c.title} <Icon name="open" size={14}/></a>
            </div>
            <p lang="en">{segmentText(c.en,[{word:c.surface}]).map((s,i) =>
                s.group_id ? <mark key={i}>{s.text}</mark> : s.text)}</p>
            {c.zh && <p>{c.zh}</p>}
            {c.meaning && <small>文中义 · {c.meaning}</small>}
        </div>)}
    </details>;
}

export function Vocabulary({mode}:{mode:Session['mode']}) {
    const index = useExamWords();
    const params = new URLSearchParams(useLocation().search);
    const [refresh,setRefresh] = useState(0);
    const {value,status} = useResource<Book>('/vocabulary',String(refresh));
    const [search,setSearch] = useState('');
    const [selected,setSelected] = useState<string[]>([]);
    const [round,setRound] = useState<string[]>();
    const [lookup,setLookup] = useState('');
    const [busy,setBusy] = useState('');
    const [error,setError] = useState('');
    const [limit,setLimit] = useState(pageSize);
    const rows = value?.items ?? [];
    const shelves = [
        ['all','全部',rows.length],
        ['saved','生词本',rows.filter(r => r.saved).length],
        ['studied','已练习',rows.filter(r => r.mastery).length],
        ['due','今日待复练',rows.filter(r => r.mastery?.is_due).length]
    ] as const;
    const shelf = shelves.find(([key]) => key === params.get('shelf'))?.[0] ?? 'all';
    const source = params.get('source') as keyof typeof sources;
    const list = params.get('list') as ListId;
    const level = params.get('level');
    const needle = normalizeWord(search);
    const matches = rows.filter(row =>
        (shelf === 'all' || (shelf==='saved' ? row.saved : shelf==='studied' ? row.mastery : row.mastery?.is_due)) &&
        (!level || (level === 'new' ? !row.mastery : row.mastery?.level === level)) &&
        (!source || row.sources.includes(source)) &&
        (!list || index?.byWord.get(row.headword)?.includes(list) || index?.byWord.get(row.word)?.includes(list)) &&
        (!needle || row.word.includes(needle) || row.headword.includes(needle) || row.meaning?.includes(needle) ||
            row.contexts.some(c => c.meaning?.includes(needle) || c.title.toLowerCase().includes(needle))));
    const connected = mode==='token' || mode==='oidc';
    const available = matches.filter(row => (connected || row.contexts.length) && !selected.includes(row.word));
    const practice = selected.filter(word=>rows.some(row=>row.word===word && row.contexts.length));
    function filter(key:string, val:string) {
        if (val && val !== 'all') params.set(key,val);
        else params.delete(key);
        setLimit(pageSize);
        navigate('/vocabulary' + (params.size ? '?' + params : ''),{replace:true,scroll:false});
    }
    function toggle(word:string) {
        setSelected(prev => prev.includes(word) ? prev.filter(w => w !== word) : [...prev,word]);
    }
    async function bookmark(row:Entry) {
        if (row.saved && !window.confirm('从生词本移除 “' + row.word + '” 和它的收藏原句？练习记录会保留。')) return;
        setBusy(row.word);
        setError('');
        try {
            const c = row.contexts[0];
            if (row.saved) {
                await api('/vocabulary/remove',{body:{word:row.word}});
                setSelected(prev => prev.filter(w => w !== row.word));
            } else {
                await api('/generations/' + c.story_id + '/word',{body:{word:row.word,favorite:true,sentence:c.sentence,target:true}});
            }
            setRefresh(v => v+1);
        } catch (err) {setError(message(err));}
        finally {setBusy('');}
    }
    if (!value) return <section className="desk-panel" aria-label="个人词库">{status}</section>;
    const dictionary = lookup && <ChunkBoundary key={lookup} onDismiss={() => setLookup('')}>
        <Suspense fallback={null}><Dictionary word={lookup} close={() => setLookup('')}/></Suspense>
    </ChunkBoundary>;
    if (round) return <>
        <FlashPractice words={round} onLookup={setLookup} onReviewsUpdated={() => setRefresh(v => v+1)}
            onPickWords={wrong => {setSelected(wrong);setRound(wrong);}}
            onClose={() => {setRound(undefined);setSelected([]);setRefresh(v=>v+1);}}/>
        {dictionary}
    </>;
    return <section className="desk-panel wordbook" aria-label="个人词库">
        <div className="desk-head"><h2>个人词库</h2><a href="/exams?words=queue">真题复练清单 <Icon name="arrow" size={16}/></a></div>
        <div className="book-tabs" role="group" aria-label="词库分类">
            {shelves.map(([key,label,count]) => <button key={key} aria-pressed={shelf===key}
                onClick={() => filter('shelf',key)}>{label} <span>{count}</span></button>)}
        </div>
        <div className="book-filters">
            <label className="book-search"><Icon name="search"/><input type="search" aria-label="搜索词库" placeholder="搜索单词、释义或文章标题"
                value={search} onChange={e => {setLimit(pageSize);setSearch(e.target.value);}}/></label>
            <select aria-label="词汇来源" value={source ?? ''} onChange={e => filter('source',e.target.value)}>
                <option value="">全部来源</option>
                {Object.entries(sources).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <select aria-label="考试词表" value={list ?? ''} onChange={e => filter('list',e.target.value)}>
                <option value="">全部考试</option>
                {lists.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
            <select aria-label="掌握程度" value={level ?? ''} onChange={e => filter('level',e.target.value)}>
                <option value="">全部掌握度</option><option value="new">未练习</option>
                {masteryLevels.map(key => <option key={key} value={key}>{masteryLabels[key]}</option>)}
            </select>
        </div>
        {!index && <ListStatus/>}
        {status}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="book-tools small">
            <span>{matches.length} 词 · 每轮最多选 {roundSize} 词</span>
            {needle.length <= 60 && isTargetWord(needle) && <button type="button" className="text-button"
                onClick={() => setLookup(needle)}>查词 <b lang="en">{needle}</b></button>}
            {!!(params.size || search) && <button className="text-button" onClick={() => {
                setSearch(''); setLimit(pageSize); navigate('/vocabulary',{replace:true,scroll:false});
            }}>清空筛选</button>}
            {available.length > 0 && selected.length < roundSize && <button className="text-button" onClick={() =>
                setSelected([...selected,...available.slice(0,roundSize-selected.length).map(r => r.word)])}>
                选入前 {Math.min(available.length,roundSize-selected.length)} 词</button>}
        </div>
        {!matches.length && <div className="book-empty">
            <h2>{!rows.length ? '从一句话开始积累生词' : '没有符合条件的单词'}</h2>
            <p>{!rows.length ? '在文章里点开单词，选择「收藏单词」，就能连同原句一起保存。' : '试试其他分类，或调整筛选条件。'}</p>
            <a href="/reading" className="button subtle">去读外刊 <Icon name="arrow" size={16}/></a>
        </div>}
        {matches.slice(0,limit).map(row => {
            const {word,mastery,contexts} = row;
            const chosen = selected.includes(word);
            const meaning = contexts[0]?.meaning || row.meaning;
            return <article className="book-row" key={word} data-chosen={chosen}>
                <input type="checkbox" aria-label={'选择 ' + word} checked={chosen}
                    disabled={(!connected && !contexts.length) || (!chosen && selected.length>=roundSize)} onChange={() => toggle(word)}/>
                <div className="book-entry">
                    <div className="book-term">
                        <button lang="en" onClick={() => setLookup(word)}>{word}</button>
                        {(row.headword !== word || row.phonetic) && <span className="book-phonetic">
                            {row.headword !== word && <>原形 <span lang="en">{row.headword}</span> </>}
                            {row.phonetic && <span>/{row.phonetic}/</span>}
                        </span>}
                        <ExamTags word={row.headword}/>
                    </div>
                    {meaning && <p className="book-meaning">{meaning}</p>}
                    <div className="book-meta small">
                        {mastery ? <>
                            <span className="mastery-badge" data-level={mastery.level}>
                                <i className="mastery-dot"/>{masteryLabels[mastery.level]}</span>
                            <span>答对 {mastery.correct_count} 次 · 答错 {mastery.wrong_count} 次</span>
                            {mastery.due && <span>{mastery.is_due ? '今日待复练' : '下次复练 ' + mastery.due}</span>}
                        </> : <span>未练习</span>}
                        {row.sources.map(id => <span key={id}>{sources[id]}</span>)}
                    </div>
                    {contexts.length ? <Examples contexts={contexts}/> :
                        <a className="small" href="/reading?view=history">暂无可练原句，查找历史文章</a>}
                </div>
                {(row.saved || !!contexts.length) && <button className="book-save" disabled={!!busy}
                    aria-label={(row.saved ? '取消收藏 ' : '收藏 ') + word} aria-pressed={row.saved}
                    onClick={() => void bookmark(row)}><Icon name="bookmark" size={21}/></button>}
            </article>;
        })}
        {limit < matches.length && <button className="button subtle" onClick={() => setLimit(limit+pageSize)}>查看更多</button>}
        {!!selected.length && <div className="book-selection">
            <span className="small">{selected.join(' · ')}</span>
            <button className="text-button" onClick={() => setSelected([])}>清空</button>
            <MaimemoWrite mode={mode} words={selected} disabled={!!busy}/>
            <button className="button primary" disabled={!!busy || !practice.length} onClick={() => {
                setRound(practice); window.scrollTo(0,0);
            }}>{practice.length===selected.length ? '开始练习' : '练有原句的词'}（{practice.length}）</button>
        </div>}
        {dictionary}
    </section>;
}
