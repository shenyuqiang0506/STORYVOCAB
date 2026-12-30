import {useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {initialQuestion, reveal, type SheetProps} from './sheetNavigation';
import {useAnswerFill} from './AnswerFill';
import type {StudentSection} from '../../shared/exam-paper.mjs';

type Props = SheetProps & {options:(q:StudentSection['questions'][number])=>ReactNode};

export function PostgraduateSheet({section,work,pictures,options}:Props) {
    const {questions,passage,choices,order,mode,kind} = section;
    const {responses,answer,locked} = work;
    const fill = useAnswerFill() && kind==='cloze';
    const [current,setCurrent] = useState(()=>initialQuestion(section,work));
    const index = questions.findIndex(q=>q.number===current);
    const question = questions[index];
    const pane = useRef<HTMLElement>(null);
    const pool = useRef<HTMLDivElement>(null);
    const selected = responses[current];
    const matching = kind==='matching';
    const reading = kind==='reading' || kind==='listening';
    const slots = new Set(questions.map(q=>q.number));
    const fixed = new Set(order?.filter(p=>typeof p==='string'));
    const prompts = matching ? passage.split(/(?:^|\n)\[[A-G]\] /,1)[0] : passage;
    const parts = prompts.split(kind==='cloze' ? /(【\d+】)/ : /(\(4[1-5]\))/);
    useLayoutEffect(()=>{
        if (!reading) reveal(pane.current,'pg-slot-'+current);
        if (pool.current) {
            if (selected) reveal(pool.current,'pg-option-'+selected);
            else pool.current.scrollTop=0;
        }
    },[current,reading,selected,fill]);

    function slot(n:number) {
        if (!slots.has(n)) return <span key={n}>【{n}】</span>;
        const letter = responses[n];
        const word = fill && questions.find(q=>q.number===n)?.options[letter];
        return <button type="button" className="cet-blank" key={n} id={'pg-slot-'+n} disabled={locked}
            aria-label={'选择原文第 '+n+' 题'} aria-description={word || (letter ? '已作答' : undefined)}
            aria-pressed={current===n} onClick={()=>setCurrent(n)}>
            <b>{n}</b>{matching && letter && ' '+letter}{word && <mark className="answer-word">{word}</mark>}</button>;
    }
    return <div className="exam-columns cet-active pg-active">
        <article lang="en" ref={pane} aria-label={order?'段落顺序':'答题原文'}>
            {order ? order.map(pos=>{
                const supplied = typeof pos==='string';
                const letter = supplied ? pos : responses[pos];
                return <p className={pos===current?'selected':''} key={pos}>
                    {supplied ? <b className="pg-given">{pos} · 固定</b> : slot(pos)}
                    {letter && choices?.[letter]}
                </p>;
            }) : reading ? passage : parts.map((part,i)=>i%2 ? slot(Number(part.slice(1,-1))) : part)}
        </article>
        <div className="cet-panel">
            <div className="cet-controls">
                <button className="text-button" disabled={index===0} onClick={()=>setCurrent(questions[index-1].number)}>上一题</button>
                <strong>第 {current} 题 · {index+1}/{questions.length}</strong>
                <button className="text-button" disabled={index===questions.length-1} onClick={()=>setCurrent(questions[index+1].number)}>下一题</button>
            </div>
            {(reading || mode==='correspondence') && <p className="cet-statement" lang="en">{question.stem}</p>}
            {pictures.has(current) && <img alt={'第 '+current+' 题配图'} src={pictures.get(current)}/>}
            {matching && choices ? <>
                <small>上下滚动查看 7 项。点已用项可移动或交换。{order && '固定段落不可选。'}</small>
                <div ref={pool} className="exam-options pg-options">
                    {Object.entries(choices).map(([letter,text])=>{
                        const assigned = questions.find(q=>responses[q.number]===letter)?.number;
                        const chosen = selected===letter;
                        return <button key={letter} type="button" id={'pg-option-'+letter}
                            aria-label={'第 '+current+' 题 '+letter} aria-pressed={chosen} aria-describedby={'pg-choice-'+letter}
                            disabled={locked || fixed.has(letter)} onClick={()=>answer(current,chosen?'':letter)}>
                            <span>{letter}{fixed.has(letter) ? <small>固定</small> : assigned && <small>{assigned}</small>}</span>
                            <span id={'pg-choice-'+letter} lang="en">{text}</span>
                        </button>;
                    })}
                </div>
            </> : options(question)}
            {!reading && <div className="pg-tools">
                <button type="button" className="text-button" onClick={()=>reveal(pane.current,'pg-slot-'+current)}>定位第 {current} {matching?'题':'空'}</button>
                <button type="button" className="text-button" disabled={locked || !selected} onClick={()=>answer(current,'')}>清空本题</button>
            </div>}
            <div className="cet-numbers">{questions.map(({number})=>
                <button type="button" key={number} id={'exam-q-'+number} aria-label={'切换到第 '+number+' 题'}
                    aria-pressed={number===current} onFocus={()=>setCurrent(number)} onClick={()=>setCurrent(number)}>
                    {number} <b>{responses[number] || '–'}</b>
                </button>)}</div>
        </div>
    </div>;
}
