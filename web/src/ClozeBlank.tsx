import {useId, useState, type ComponentPropsWithoutRef} from 'react';
import {blankHint, normalizeWord, spellingIssue, type Vocabulary} from '../../shared/cloze.mjs';
import {Icon} from './Icons';

type Target = {surface:string; entry:Vocabulary};
type BlankProps = Target & {
    number:number;
    value:string;
    correct?:boolean;
    round?:number;
    withHint?:boolean;
} & Pick<ComponentPropsWithoutRef<'input'>,'onChange'|'onKeyDown'|'onFocus'|'disabled'|'name'|'placeholder'|'aria-label'>;

// A repeated word shares an answer, but only the occurrence the learner tapped reveals a clue.
function BlankHint({surface,entry,number,id,disabled}:Target & {number:number;id:string;disabled?:boolean}) {
    const [step,setStep] = useState<0|1|2>(0);
    const {meaning,initial,letters} = blankHint(surface,entry);
    const next = step===2 ? 0 : !step && meaning ? 1 : 2;
    const action = next===0 ? '收起提示' : next===1 ? '查看词义' : initial ? '查看首字母和字母数' : '查看字母数';
    return <>
        <button className="blank-hint-button" type="button" lang="zh" disabled={disabled}
            aria-label={'空格 '+number+'，'+action} aria-expanded={step!==0} aria-controls={id} title={action}
            onClick={()=>setStep(next)} onKeyDown={event=>{
                if (event.key==='Escape' && step) {event.preventDefault(); setStep(0);}
            }}>
            {step===1 ? <span aria-hidden="true">A…</span> : <Icon name={step===2?'close':'bulb'} size={17}/>}
        </button>
        <span id={id} className="blank-hint" lang="zh" role="status" aria-atomic="true">
            {step!==0 && meaning && <span>{meaning}</span>}
            {step===2 && <span>{initial && <><b lang="en">{initial}</b> · </>}{letters} 个字母</span>}
        </span>
    </>;
}

export function ClozeBlank({surface,entry,number,value,correct,round,withHint=true,...input}:BlankProps) {
    const id = useId();
    const canHint = withHint && correct===undefined;
    const width = value.length>6 ? 'calc('+Math.min(value.length+1,36)+'ch + 1.15em)' : undefined;
    return <span className="blank-pair">
        <span className="blank-field">
            <input {...input} className={'blank'+(correct===undefined?'':correct?' correct':' incorrect')}
                style={{width}} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                maxLength={120} value={value} aria-invalid={correct===false || undefined}
                aria-describedby={canHint || correct===false?id:undefined}/>
            {canHint && <BlankHint key={round} {...{surface,entry,number,id}} disabled={input.disabled}/>}
        </span>
        {correct===false && <SpellingFeedback id={id} surface={surface} entry={entry} answer={value}/>}
    </span>;
}

export function SpellingFeedback({surface,entry,answer,id}:Target & {answer:string;id?:string}) {
    const issue = spellingIssue(answer,{word:surface,forms:[entry.word,...(entry.forms ?? [])]});
    if (!issue) return <span id={id} className="blank-solution">{surface}</span>;
    const {kind,at,expected} = issue;
    const typed = normalizeWord(answer)[at];
    const actual = typed?.trim() || '空格';
    const reason = kind==='transposed' ? '相邻字母颠倒' : kind==='missing' ? '少写 '+expected[at] :
        kind==='extra' ? '多写 '+actual : actual+' 应为 '+expected[at];
    const original = normalizeWord(surface)===expected;
    const word = original ? surface : expected;
    const end = at+(kind==='transposed'?2:1);
    return <span id={id} className="blank-solution">
        <span lang="zh">接近 · {reason}</span>{' '}
        {kind==='extra' ? word : <>{word.slice(0,at)}<b>{word.slice(at,end)}</b>{word.slice(end)}</>}
        {!original && <small lang="zh">（原文 <i lang="en">{surface}</i>）</small>}
    </span>;
}
