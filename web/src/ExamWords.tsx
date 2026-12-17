import {createContext, useContext, useEffect, useState, type ReactNode} from 'react';
import {buildWordIndex, lists, type ListId, type WordIndex} from '../../shared/study-plan.mjs';
import {normalizeWord} from '../../shared/cloze.mjs';
import './exam-words.css';

const ExamWords = createContext<{index?: WordIndex; failed: boolean; retry: () => void}>({
    failed: false, retry: () => {}
});

export function ExamWordsProvider({children}: {children: ReactNode}) {
    const [index, setIndex] = useState<WordIndex>();
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        let active = true;
        setFailed(false);
        import('../../shared/exam-words.json').then(data => {
            if (active) setIndex(buildWordIndex(data.default.groups));
        }).catch(() => { if (active) setFailed(true); });
        return () => { active = false; };
    }, [attempt]);
    return <ExamWords.Provider value={{index, failed, retry: () => setAttempt(n => n + 1)}}>{children}</ExamWords.Provider>;
}

export function useExamWords() {
    return useContext(ExamWords).index;
}

export function ListStatus() {
    const {failed, retry} = useContext(ExamWords);
    return <p className="small muted" role="status">{failed ? <>备考词表未能加载。
        <button className="text-button" type="button" onClick={retry}>重试</button></> : '正在读取备考词表…'}</p>;
}

export function ExamTags({word}: {word: string}) {
    const ids = useExamWords()?.byWord.get(normalizeWord(word));
    if (!ids) return null;
    return <span className="exam-tags" title="ECDICT 备考参考词表">
        {lists.filter(list => ids.includes(list.id)).map(list =>
            <span key={list.id} data-exam={list.id}>{list.label}</span>)}
    </span>;
}

export function ListPicker({value, onChange, all = false}: {
    value: ListId | ''; onChange: (id: ListId | '') => void; all?: boolean
}) {
    return <div className="list-picker" role="group" aria-label="考试词表">
        {all && <button type="button" aria-pressed={!value} onClick={() => onChange('')}>不限</button>}
        {lists.map(list => <button key={list.id} type="button" aria-pressed={value === list.id}
            onClick={() => onChange(list.id)}>{list.label}</button>)}
    </div>;
}
