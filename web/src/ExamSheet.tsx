import {useState} from 'react';
import type {PaperImage, StudentSection, PaperSolution} from '../../shared/exam-paper.mjs';
import {PostgraduateSheet} from './PostgraduateSheet';
import {AnswerFillSwitch} from './AnswerFill';
import {WordBank, LongMatch, ListeningAudio} from './CetSheet';
import {Icon} from './Icons';
import './exam-papers.css';

export type Sheet = {focus?:string; history?:{older?:number;newer?:number}; exam?:string; private?:boolean; kind?:string; minutes?:number; sections: StudentSection[]; images: Pick<PaperImage, 'number' | 'data'>[]};
export type Draft = {responses: Record<number,string>; section:number};
export type Score = {keys: Record<number,string>; correct:number; wrong:number; blank:number; total:number};
export type Work = Draft & {
    score?:Pick<Score,'keys'>;
    solutions?:Record<number,PaperSolution>;
    locked:boolean;
    previousError?:boolean;
    nextError?:(number:number)=>void;
    answer:(number:number,value:string)=>void;
    select:(section:number)=>void;
};

export function Solution({note,locate}: {note?:PaperSolution; locate?:(quote:string)=>void}) {
    if (!note) return <small className="exam-no-note">本题暂未提供详细解析。</small>;
    if (note.translation) return <div className="exam-solution"><strong>参考译文</strong><div>{note.translation}</div></div>;
    return <div className="exam-solution">
        <strong>详细解析</strong>
        {note.explanation && <div>{note.explanation}</div>}
        {note.evidence && <div className="exam-evidence">
            <b>原文依据</b>
            <blockquote lang="en">{note.evidence}</blockquote>
            {locate && <button className="text-button" onClick={()=>locate(note.evidence!)}>定位原文</button>}
        </div>}
        {Object.entries(note.options ?? {}).sort().map(([letter,why])=>
            <div className="exam-reason" key={letter}><b>{letter}</b>{why}</div>)}
    </div>;
}

function Context({section,number,letter,locate,keys}: {
    keys:Score['keys'];
    section:StudentSection; number:number; letter:string; locate:(quote:string)=>void;
}) {
    if (section.kind==='cloze' || section.kind==='bank') {
        const token = '【'+number+'】';
        const index = section.passage.indexOf(token);
        const answer = section.choices?.[letter] ?? section.questions.find(q=>q.number===number)?.options[letter];
        if (index<0 || !answer) return null;
        const fill = (part:string)=>part.replace(/【(\d+)】/g,(token,n)=>section.choices?.[keys[n]] ??
            section.questions.find(q=>q.number===Number(n))?.options[keys[n]] ?? token);
        const before = section.passage.slice(0,index).split(/(?<=[.!?])\s+|\n/).at(-1)!;
        const after = section.passage.slice(index+token.length).split(/(?<=[.!?])\s+|\n/,1)[0];
        return <div className="exam-evidence">
            <button className="text-button" onClick={()=>locate(token)}>定位第 {number} 空</button>
            <blockquote lang="en">{fill(before)}<mark>{answer}</mark>{fill(after)}</blockquote>
        </div>;
    }
    if (section.kind==='matching' || section.kind==='longMatch') {
        const line = section.passage.split(/\n(?=\[[A-Z]\])/).find(s=>s.startsWith('['+letter+']'));
        if (line) return <div className="exam-evidence">
            <button className="text-button" onClick={()=>locate(line)}>{section.mode==='heading' || section.mode==='correspondence' ? '定位正确选项' : '定位正确段落'} {letter}</button>
            <blockquote lang="en">{line}</blockquote>
        </div>;
    }
    return null;
}

function Question({question,section,work,locate}: {
    locate:(quote:string)=>void;
    question:StudentSection['questions'][number]; section:StudentSection; work:Work;
}) {
    const {number,options} = question;
    const {kind} = section;
    const value = work.responses[number] ?? '';
    const note = work.solutions?.[number];
    if (kind === 'translation' || kind === 'writing') {
        const writing = kind==='writing';
        const english = writing || question.label==='翻译';
        const words = english ? value.match(/[A-Za-z]+(?:[-'’][A-Za-z]+)*/g)?.length ?? 0 : 0;
        return <div className="exam-text">
            {work.score ? <>
                <strong>{writing ? '我的作文' : '我的译文'}</strong>
                <div className="exam-response">{value.trim() ? value : '未作答'}</div>
            </> :
                <textarea aria-label={(question.label ?? '第 '+number+' 题')+'作答'} value={value} maxLength={5000}
                    lang={english?'en':'zh-CN'}
                    rows={writing || section.questions.length===1 ? 12 : 4} disabled={work.locked}
                    placeholder={writing ? '在这里写下你的作文…' : english ? '在这里输入英文译文…' : '在这里输入译文…'}
                    onChange={e=>work.answer(number,e.target.value)}/>}
            <small>主观题 · 不自动判分 · {english && '约 '+words+' 词 · '}{value.length} / 5000 字符</small>
            {work.score && !writing && (note?.translation ? <Solution note={note}/> :
                <small className="exam-no-note">本题未公开参考译文。</small>)}
        </div>;
    }
    const key = work.score?.keys[number];
    const matching = kind === 'matching';
    const label = (letter:string)=>kind==='bank' ? letter+' '+section.choices?.[letter] : letter;
    return <>
        {!section.choices && <div className={matching ? 'exam-options matching' : 'exam-options'}>
            {(matching ? [...'ABCDEFG'] : Object.keys(options)).map(letter => {
                const chosen = value === letter;
                return <button key={letter} type="button" aria-pressed={chosen} aria-label={'第 '+number+' 题 '+letter}
                    aria-describedby={matching ? undefined : 'choice-'+number+letter}
                    className={key===letter ? 'correct' : chosen && key ? 'incorrect' : ''}
                    disabled={work.locked} onClick={()=>work.answer(number,chosen ? '' : letter)}>
                    <span>{letter}</span>
                    {!matching && <span id={'choice-'+number+letter} lang="en">{options[letter]}</span>}
                </button>;
            })}
        </div>}
        {key && <div className={'exam-feedback '+(value===key ? '' : 'miss')}>
            {value===key ? '答对了' : value ? (work.previousError ? '最近错选 ' : '答错了 · 你选了 ')+label(value) : '未作答'} · 正确答案 {label(key)}
        </div>}
        {key && value && value!==key && matching && section.choices?.[value] &&
            <details className="pg-chosen"><summary>回看错选项 {value}</summary><p lang="en">{section.choices[value]}</p></details>}
        {key && work.score && <Context keys={work.score.keys} section={section} number={number} letter={key} locate={locate}/>}
        {key && <Solution note={note} locate={locate}/>}
        {key && value && key!==value && work.nextError &&
            <button className="text-button exam-next" onClick={()=>work.nextError!(number)}>下一道错题</button>}
    </>;
}

const previewLimit = 5;

// Prefer a paragraph break so the passage title and the first labelled paragraph stay together.
function passageOpening(passage:string) {
    if (passage.length<=540) return passage;
    const opening = passage.slice(0,540);
    const paragraph = opening.lastIndexOf('\n');
    const sentence = opening.lastIndexOf('. ');
    const end = paragraph>=180 ? paragraph : sentence>=180 ? sentence+1 : opening.lastIndexOf(' ');
    return opening.slice(0,end>=180 ? end : opening.length).trimEnd()+' …';
}

export function PaperSheet({sections, images, work, exam, compactPreview}: Sheet & {work?:Work; compactPreview?:boolean}) {
    const [preview, setPreview] = useState(0);
    const [expanded, setExpanded] = useState(false);
    const [quote, setQuote] = useState('');
    function locate(text:string) {
        setQuote(text);
        requestAnimationFrame(()=>document.getElementById('exam-evidence')?.scrollIntoView({block:'center'}));
    }
    const index = work?.section ?? preview;
    const section = sections[index] ?? sections[0];
    const opening = compactPreview && !work ? passageOpening(section.passage) : section.passage;
    const moreQuestions = section.kind!=='bank' && section.questions.length>previewLimit;
    const canExpand = compactPreview && !work && (opening!==section.passage || moreQuestions);
    const collapsed = canExpand && !expanded;
    const questions = collapsed && moreQuestions ? section.questions.slice(0,previewLimit) : section.questions;
    const start = quote ? section.passage.indexOf(quote) : -1;
    const focused = section.kind==='cloze' || (section.kind==='matching' && section.choices) ||
        section.kind==='listening' || (section.kind==='reading' &&
            (exam?.startsWith('postgraduate') || sections.some(s=>s.kind==='bank' || s.kind==='listening')));
    const pictures = new Map(images.map(image => [image.number, image.data]));
    function select(i:number) {
        setQuote('');
        setExpanded(false);
        if (work) work.select(i);
        else setPreview(i);
    }
    return <div className="exam-sheet">
        <div className="exam-section-head">
            {sections.length > 1 ? <div className="exam-parts" role="group" aria-label="选择篇章">
                {sections.map((s,i)=><button key={i} aria-pressed={i===index} onClick={()=>select(i)}
                    type="button" aria-label={`${i+1}. ${s.title} · ${s.questions.length} 题`}>{i+1}</button>)}
                <strong>{section.title}</strong>
            </div> : <h3>{section.title}</h3>}
            <span>{sections.length > 1 ? `第 ${index+1} / ${sections.length} 部分` : `共 ${section.questions.length} 题`}
                {collapsed && moreQuestions && ` · 预览前 ${previewLimit} 题`}</span>
            {work && !work.score && (section.kind==='cloze' || section.kind==='bank') && <AnswerFillSwitch/>}
        </div>
        {work && sections.some(s=>s.kind==='listening') && <ListeningAudio visible={section.kind==='listening'}/>}
        {section.order && work?.score && <div className="pg-order" aria-label="段落顺序核对">
            <strong>{section.questions.length===5?'正确顺序':'本题位置'}</strong>
            {section.order.map(pos=>typeof pos==='string' ? <span key={pos}>{pos} <small>固定</small></span> :
                <span key={pos}>{work.score?.keys[pos] || '–'} <small>{pos}</small></span>)}
        </div>}
        {work && !work.score && focused ? <PostgraduateSheet key={index} section={section} work={work} pictures={pictures}
            options={q=><Question locate={locate} question={q} section={section} work={work}/>}/> :
        work && !work.score && section.kind==='bank' ? <WordBank key={index} section={section} work={work} pictures={pictures}/> :
        work && !work.score && section.kind==='longMatch' ? <LongMatch key={index} section={section} work={work} pictures={pictures}/> :
        <div className="exam-columns" id={canExpand ? 'exam-preview' : undefined}
             data-preview={canExpand ? expanded ? 'full' : 'short' : undefined}>
            <article lang={section.kind==='translation' && exam?.startsWith('cet') ? 'zh-CN' : 'en'} key={index}>{collapsed ? opening : start<0 ? section.passage : <>
                {section.passage.slice(0,start)}<mark id="exam-evidence">{quote}</mark>{section.passage.slice(start+quote.length)}
            </>}</article>
            {!work && section.kind==='bank' ? <div>
                <strong>每词限用一次，选出 10 个词填入原文。</strong>
                <div className="cet-words">{Object.entries(section.choices!).map(([letter,word])=>
                    <div key={letter}><small>{letter}</small><span lang="en">{word}</span></div>)}</div>
                {section.questions.map(q=>pictures.has(q.number) && <img key={q.number} alt={'第 '+q.number+' 题配图'} src={pictures.get(q.number)}/>)}
            </div> : <div>{!work && section.kind==='longMatch' && <p>匹配下列陈述与原文段落。同一段可多次使用。</p>}
            {questions.map(q => <section className="exam-question" id={'exam-q-'+q.number} key={q.number}>
                <h4>{section.kind==='bank' || section.kind==='cloze' || (section.kind==='matching' && section.mode!=='correspondence') ? <b>第 {q.number} 空</b> : <><b>{q.label ?? q.number+'.'}</b> {q.stem}</>}</h4>
                {pictures.has(q.number) && <img alt={(q.label ?? '第 '+q.number+' 题')+'配图'} src={pictures.get(q.number)}/>}
                {work ? <Question locate={locate} question={q} section={section} work={work}/> :
                    Object.entries(q.options).map(([letter, option]) =>
                        <p key={letter} lang="en"><span>{letter}</span>{option}</p>)}
            </section>)}</div>}
        </div>}
        {canExpand && <button type="button" className="preview-toggle" aria-controls="exam-preview"
            aria-expanded={expanded} onClick={()=>setExpanded(open=>!open)}>
            {expanded ? '收起预览' : '展开完整预览'} <Icon name="back" size={16}/>
        </button>}
        {work && sections.length>1 && <div className="exam-pager">
            <button className="button subtle" disabled={!index} onClick={()=>select(index-1)}>上一部分</button>
            <button className="button subtle" disabled={index===sections.length-1} onClick={()=>select(index+1)}>下一部分</button>
        </div>}
    </div>;
}
