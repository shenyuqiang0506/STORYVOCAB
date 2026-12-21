import {useRef, useState, type FormEvent} from 'react';
import {api, message, type ReadingScore, type StoryRecord} from './api';
import './reading-quiz.css';

function readDraft(key: string, count: number): string[] | undefined {
    try {
        const draft = JSON.parse(sessionStorage.getItem(key) ?? 'null');
        if (Array.isArray(draft) && draft.length === count &&
            draft.every(value => ['', 'A', 'B', 'C', 'D'].includes(value))) return draft;
    } catch {
        // Practice also works without browser storage.
    }
}

function saveDraft(key: string, answers?: string[]) {
    try {
        if (answers) sessionStorage.setItem(key, JSON.stringify(answers));
        else sessionStorage.removeItem(key);
    } catch {
        // The current attempt stays in memory.
    }
}

export function ReadingQuiz({record, draftKey:baseKey, onScore, retry, onRetry}: {
    retry:boolean;
    onRetry:(value:boolean) => void;
    record: StoryRecord;
    draftKey: string;
    onScore: (score: ReadingScore) => void;
}) {
    const {story} = record;
    const previous = record.comprehension;
    const questions = story.questions!.map((question,i) => ({...question,number:i+1})).filter((_,i) =>
        !retry || previous?.items[i].selected !== previous?.items[i].answer);
    const draftKey = retry ? baseKey + ':retry:' + previous?.checked_at : baseKey;
    const [draft, setDraft] = useState(() => readDraft(draftKey, questions.length) ??
        (retry ? questions.map(() => '') : undefined));
    const score = draft ? undefined : record.comprehension;
    const answers = draft ?? questions.map((_, i) => score?.items[i]?.selected ?? '');
    const completed = answers.filter(Boolean).length;
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [highlight, setHighlight] = useState(0);
    const passage = useRef<HTMLDivElement>(null);
    const form = useRef<HTMLFormElement>(null);
    const lines = story.paragraphs.flatMap(p => p.sentences ?? []);

    function change(next: string[]) {
        setDraft(next);
        saveDraft(draftKey, next);
        setError('');
    }

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (busy || score || completed !== questions.length) return;
        setBusy(true);
        setError('');
        try {
            const result = await api<ReadingScore>('/generations/' + record.id + '/comprehension', {body: {answers, retry:retry ? previous?.checked_at : undefined}});
            saveDraft(draftKey);
            setDraft(undefined);
            onScore(result);
            onRetry(false);
            form.current?.scrollIntoView({block: 'start'});
        } catch (err) {
            setError(message(err));
        } finally {
            setBusy(false);
        }
    }

    function locate(index: number) {
        setHighlight(index);
        passage.current?.querySelectorAll('span')[index - 1]?.scrollIntoView({block: 'center'});
    }

    return <div className="quiz-body">
        <div className="reading-text quiz-passage" role="region" aria-label="英文原文" tabIndex={0} ref={passage}>
            {story.paragraphs.map((paragraph, i) => <p lang="en" key={i}>
                {paragraph.sentences?.map((line, j) =>
                    <span key={j} className={lines[highlight - 1] === line ? 'quiz-highlight' : undefined}>
                        {j > 0 && ' '}{line.en}
                    </span>)}
            </p>)}
        </div>
        <form onSubmit={submit} className="quiz-form" ref={form}>
            <div className="quiz-progress">
                <strong role="status">{score ? '答对 ' + score.correct + ' / ' + questions.length + ' 题'
                    : '已答 ' + completed + ' / ' + questions.length + ' 题'}</strong>
                {retry && <button className="text-button" type="button" disabled={busy} onClick={() => onRetry(false)}>退出复练</button>}
                {score && score.correct < questions.length && <button className="text-button" type="button"
                    onClick={() => onRetry(true)}>只练错题</button>}
                {score && <button className="text-button" type="button" onClick={() => {
                    setHighlight(0);
                    change(questions.map(() => ''));
                }}>重新作答</button>}
            </div>
            {questions.map(({stem, options, number}, i) => {
                const grade = score?.items[i];
                return <fieldset key={i} className="quiz-question">
                    <legend lang="en">{number}. {stem}</legend>
                    {options.map((option, j) => {
                        const letter = 'ABCD'[j];
                        const selected = answers[i] === letter;
                        const status = grade?.answer === letter ? 'correct' : selected ? grade ? 'wrong' : 'selected' : '';
                        return <label key={letter} lang="en" className={status}>
                            <input type="radio" disabled={busy || !!score} name={'quiz' + i} value={letter} checked={selected}
                                onChange={() => change(answers.map((a, n) => n === i ? letter : a))}/>
                            <span>{letter}. {option}</span>
                        </label>;
                    })}
                    {grade && <div className="quiz-analysis">
                        <strong>{grade.selected === grade.answer ? '答对了' : '你选了 ' + grade.selected}
                            {' · 正确答案 ' + grade.answer}</strong>
                        <p>{grade.explanation}</p>
                        <blockquote lang="en">{lines[grade.evidence - 1]?.en}</blockquote>
                        <button type="button" className="text-button" onClick={() => locate(grade.evidence)}>
                            定位原文 · 第 {grade.evidence} 句
                        </button>
                    </div>}
                </fieldset>;
            })}
            {error && <p role="alert" className="error">{error}</p>}
            {!score && <button className="button primary" disabled={busy || completed < questions.length}>
                {busy ? '提交中…' : '提交答案'}
            </button>}
        </form>
    </div>;
}
