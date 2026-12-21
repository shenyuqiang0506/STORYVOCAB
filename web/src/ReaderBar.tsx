import {useEffect, useState} from 'react';
import {readingSentences} from '../../shared/cloze.mjs';
import type {MarkKind, StoryRecord} from './api';
import './reader.css';

export const categories: Record<MarkKind,string> = {forget:'遗忘词', vague:'模糊词', due:'待复练', saved:'收藏词', exam:'考纲词'};
const kinds = Object.keys(categories) as MarkKind[];
const modes = {study:'逐句精读', bilingual:'双语对照', exam:'纯英文考试'};
type Settings = {mode:keyof typeof modes; size:number; line:number; enabled:MarkKind[]};

function restore(key:string): Settings {
    const initial: Settings = {mode:'study', size:0, line:1.8, enabled:kinds};
    try {
        const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
        if (saved && typeof saved.mode === 'string' && Object.hasOwn(modes, saved.mode) && [0,18,22,26].includes(saved.size) &&
            [1.55,1.8,2.1].includes(saved.line) && Array.isArray(saved.enabled)) {
            return {...saved, enabled:kinds.filter(k => saved.enabled.includes(k))};
        }
    } catch { /* Reading still works without device storage. */ }
    return initial;
}

export function useReader(owner:string, locateSentence=false) {
    const key = 'storyvocab:reader:' + owner;
    const [options,setOptions] = useState<Settings>(() => {
        const saved = restore(key);
        // A sentence link needs segmented text. Leave the saved exam preference alone.
        return locateSentence && saved.mode === 'exam' ? {...saved,mode:'study'} : saved;
    });
    const [focus,setFocus] = useState(false);
    function update(patch:Partial<Settings>) {
        const next = {...options,...patch};
        setOptions(next);
        try {localStorage.setItem(key,JSON.stringify(next));} catch { /* Session only. */ }
    }
    useEffect(() => {
        if (!focus) return;
        function escape(event:KeyboardEvent) {
            if (event.key === 'Escape' && !document.querySelector('dialog[open]')) setFocus(false);
        }
        document.addEventListener('keydown',escape);
        return () => document.removeEventListener('keydown',escape);
    },[focus]);
    return {options, update, focus, setFocus};
}

function ExamClock() {
    const [start,setStart] = useState<number|null>(()=>Date.now());
    const [elapsed,setElapsed] = useState(0);
    const [now,setNow] = useState(Date.now);
    useEffect(() => {
        if (start === null) return;
        const interval = setInterval(()=>setNow(Date.now()),500);
        return () => clearInterval(interval);
    },[start]);
    const seconds = Math.floor((elapsed + (start === null ? 0 : now-start))/1000);
    const pad = (n:number) => String(n).padStart(2,'0');
    return <div className="exam-clock">
        <time aria-label="考试用时">{pad(Math.floor(seconds/60))}:{pad(seconds%60)}</time>
        <button type="button" className="text-button" onClick={() => {
            const at = Date.now();
            if (start === null) {setNow(at); setStart(at);}
            else {setElapsed(elapsed+at-start); setStart(null);}
        }}>{start === null ? '继续计时' : '暂停计时'}</button>
        <button type="button" className="text-button" onClick={()=>{
            const at = Date.now(); setNow(at); setStart(at); setElapsed(0);
        }}>重新计时</button>
    </div>;
}

function download(record:StoryRecord) {
    const {story} = record;
    const plain = (s:string) => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
        .replace(/([\\*_[\]#|~!])/g,'\\$1').replace(/\s+/g,' ').trim();
    const body = ['# ' + plain(story.title)];
    const source = story.attribution;
    if (source) body.push([source.publication, source.original_title, source.date, ...source.authors,
        source.copyright,source.license,source.changes,source.url].filter(Boolean).map(plain).join(' · '));
    story.paragraphs.forEach((p,i) => {
        body.push('## P' + (i+1));
        const lines = p.sentences?.length ? p.sentences : readingSentences(p);
        for (const line of lines) {
            body.push(plain(line.en));
            if (line.zh) body.push('> ' + plain(line.zh));
        }
        if (p.zh && lines.some(l=>!l.zh)) body.push('> ' + plain(p.zh));
    });
    for (const zh of story.extra_zh ?? []) body.push('> ' + plain(zh));
    const url = URL.createObjectURL(new Blob([body.join('\n\n')],{type:'text/markdown;charset=utf-8'}));
    const link = document.createElement('a');
    link.download = (story.title.replace(/[\\/:*?"<>|]/g,'_').slice(0,80) || '词境精读') + '.md';
    link.href = url;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
}

export function ReaderBar({reader,record,hidden,toggle}:{
    reader:ReturnType<typeof useReader>; record:StoryRecord; hidden:boolean; toggle:()=>void;
}) {
    const {options,update,focus,setFocus} = reader;
    const {mode,size,line,enabled} = options;
    return <div className="reader-bar">
        <div className="reader-menu">
            <div className="switches" aria-label="精读方式" role="group">
                {(Object.keys(modes) as Array<keyof typeof modes>).map(m =>
                    <button key={m} type="button" aria-pressed={mode === m} onClick={()=>update({mode:m})}>{modes[m]}</button>)}
            </div>
            <button type="button" className="text-button" onClick={()=>setFocus(!focus)}>{focus ? '退出沉浸' : '沉浸阅读'}</button>
            {mode !== 'exam' && <button type="button" className="text-button" onClick={toggle}>{hidden ? '显示高亮' : '隐藏高亮'}</button>}
            {mode === 'exam' && <ExamClock/>}
        </div>
        <details className="reader-settings">
            <summary>阅读设置</summary>
            {mode !== 'exam' && <div className="reader-kinds">{kinds.map(k =>
                <button key={k} type="button" data-legend={k} aria-pressed={enabled.includes(k) && !hidden}
                    onClick={()=>{
                        if (hidden) toggle();
                        update({enabled: hidden ? [k] : enabled.includes(k) ? enabled.filter(x=>x!==k) : [...enabled,k]});
                    }}>{categories[k]}</button>)}</div>}
            <div className="reader-options">
                <label>字号<select value={size} onChange={e=>update({size:Number(e.target.value)})}>
                    <option value={0}>自适应</option><option value={18}>小</option><option value={22}>中</option><option value={26}>大</option>
                </select></label>
                <label>行距<select value={line} onChange={e=>update({line:Number(e.target.value)})}>
                    <option value={1.55}>紧凑</option><option value={1.8}>标准</option><option value={2.1}>宽松</option>
                </select></label>
                {mode !== 'exam' && <button type="button" className="text-button" onClick={()=>download(record)}>导出双语 Markdown</button>}
            </div>
        </details>
    </div>;
}
