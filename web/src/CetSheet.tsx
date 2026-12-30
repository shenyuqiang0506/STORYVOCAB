import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {initialQuestion, reveal, type SheetProps as Props} from './sheetNavigation';
import {useAnswerFill} from './AnswerFill';

// A recording belongs only to the current page. Never include it in a draft.
export function ListeningAudio({visible}:{visible:boolean}) {
    const player = useRef<HTMLAudioElement>(null);
    const picker = useRef<HTMLInputElement>(null);
    const [recording,setRecording] = useState<{url:string;name:string}>();
    const [error,setError] = useState(false);
    useEffect(()=>()=>{
        if (recording) URL.revokeObjectURL(recording.url);
    },[recording]);
    useEffect(()=>{
        if (!visible) player.current?.pause();
    },[visible]);
    return <div className="cet-recording" hidden={!visible}>
        <input ref={picker} type="file" accept="audio/*" hidden aria-label="听力音频" onChange={e=>{
            const file = e.target.files?.[0];
            e.target.value='';
            if (!file) return;
            setError(false);
            setRecording({url:URL.createObjectURL(file),name:file.name});
        }}/>
        <button type="button" className="button subtle" onClick={()=>picker.current?.click()}>
            {recording ? '更换音频' : '选择本机听力音频'}</button>
        <small>{recording?.name ?? '也可用其他设备播放。音频只在本机使用，刷新后需重新选择。'}</small>
        {recording && <audio ref={player} controls preload="metadata" src={recording.url}
            aria-label="听力播放" onError={()=>setError(true)}/>}
        {error && <p role="alert" className="error">无法播放，请改用浏览器支持的音频文件。</p>}
    </div>;
}

export function WordBank({section,work,pictures}:Props) {
    const {questions,choices,passage} = section;
    const {responses,locked,answer} = work;
    const fill = useAnswerFill();
    const [current,setCurrent] = useState(()=>initialQuestion(section,work));
    const pane = useRef<HTMLElement>(null);
    const slots = new Set(questions.map(q=>q.number));
    useLayoutEffect(()=>reveal(pane.current,'exam-q-'+current),[current,fill,responses]);
    function choose(letter:string) {
        if (responses[current]===letter) return answer(current,'');
        const from = questions.find(q=>responses[q.number]===letter);
        answer(current,letter);
        // An occupied choice moves to an empty slot or trades places with its previous word.
        if (responses[current]) return;
        const index = questions.findIndex(q=>q.number===current);
        const next = from ?? [...questions.slice(index+1),...questions.slice(0,index)].find(q=>!responses[q.number]);
        if (next) setCurrent(next.number);
    }
    return <div className="exam-columns cet-active">
        <article lang="en" ref={pane} aria-label="选词填空原文">
            {passage.split(/(【\d+】)/).map((part,i)=>{
                const n = Number(part.slice(1,-1));
                if (i%2===0 || !slots.has(n)) return part;
                const word = fill && choices?.[responses[n]];
                return <button className="cet-blank" key={n} id={'exam-q-'+n} type="button" disabled={locked}
                    aria-pressed={current===n} aria-label={'第 '+n+' 空'+(word?' '+word:responses[n]?'，已作答':'')}
                    onFocus={()=>setCurrent(n)} onClick={()=>setCurrent(n)}>
                    <b>{n}</b>{word && <mark className="answer-word">{word}</mark>}</button>;
            })}
        </article>
        <div className="cet-panel">
            <div className="cet-controls"><strong>第 {current} 空</strong>
                <button className="text-button" onClick={()=>reveal(pane.current,'exam-q-'+current)}>定位空格</button>
                <button className="text-button" disabled={locked || !responses[current]} onClick={()=>answer(current,'')}>清空</button>
            </div>
            {pictures.has(current) && <img src={pictures.get(current)} alt={'第 '+current+' 题配图'}/>}
            <div className="cet-words">{Object.entries(choices!).map(([key,word])=>{
                const used = questions.find(q=>responses[q.number]===key)?.number;
                return <button key={key} type="button" aria-pressed={used===current} disabled={locked}
                    aria-label={key+' '+word+(used?'，已填第 '+used+' 空':'')} data-used={!!used}
                    onClick={()=>choose(key)}>
                    <small>{key}{used && <span>已填 {used}</span>}</small><span lang="en">{word}</span>
                </button>;
            })}</div>
            <small>点原文空格，再选词。每词限用一次，点已用词可移动或交换。</small>
        </div>
    </div>;
}

export function LongMatch({section,work,pictures}:Props) {
    const {questions,choices,passage} = section;
    const {responses,locked,answer} = work;
    const [current,setCurrent] = useState(()=>initialQuestion(section,work));
    const index = questions.findIndex(q=>q.number===current);
    const pane = useRef<HTMLElement>(null);
    const value = responses[current];
    const letters = Object.keys(choices!);
    useLayoutEffect(()=>{
        if (value) reveal(pane.current,'cet-paragraph-'+value);
    },[current,value]);
    function choose(letter:string) {
        answer(current,value===letter?'':letter);
    }
    return <div className="exam-columns cet-active">
        <article lang="en" ref={pane} aria-label="长篇阅读原文">
            {passage.split(/\n(?=\[[A-Z]\] )/).map((part,i)=>{
                const letter = /^\[([A-Z])\] /.exec(part)?.[1];
                return letter ? <p key={letter} id={'cet-paragraph-'+letter} className={letter===value?'selected':''}>
                    <button type="button" aria-label={'选择段落 '+letter} aria-pressed={value===letter} disabled={locked}
                        onClick={()=>choose(letter)}>{letter}</button>{part.slice(4)}</p> : <h4 key={i}>{part}</h4>;
            })}
        </article>
        <div className="cet-panel">
            <div className="cet-controls">
                <button className="text-button" disabled={!index} onClick={()=>setCurrent(questions[index-1].number)}>上一题</button>
                <strong>第 {current} 题 · {index+1}/{questions.length}</strong>
                <button className="text-button" disabled={index===questions.length-1} onClick={()=>setCurrent(questions[index+1].number)}>下一题</button>
            </div>
            {pictures.has(current) && <img src={pictures.get(current)} alt={'第 '+current+' 题配图'}/>}
            <p className="cet-statement" lang="en">{questions[index].stem}</p>
            <div className="exam-options matching cet-letters" data-columns={letters.length>12?7:6}>{letters.map(letter=>
                <button key={letter} type="button" aria-label={'第 '+current+' 题 '+letter} aria-pressed={value===letter}
                    disabled={locked} onClick={()=>choose(letter)}><span>{letter}</span></button>)}</div>
            <small>选择与陈述相符的段落。同一段可多次使用，再点一次取消。</small>
            <div className="cet-numbers">{questions.map(({number})=>
                <button type="button" id={'exam-q-'+number} key={number} aria-label={'切换到第 '+number+' 题'}
                    aria-pressed={current===number} onFocus={()=>setCurrent(number)} onClick={()=>setCurrent(number)}>
                    {number} <b>{responses[number] || '–'}</b>
                </button>)}</div>
        </div>
    </div>;
}
