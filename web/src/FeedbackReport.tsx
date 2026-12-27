import {useId, useState} from 'react';
import {feedback, type Statistics} from './api';
import {Icon} from './Icons';
import {useResource} from './useResource';

const previewSize = 5;

export function useWordPreview<T>(words: T[]) {
    const id = useId();
    const [expanded, setExpanded] = useState(false);
    const visible = expanded ? words : words.slice(0, previewSize);
    const toggle = words.length > previewSize && <button type="button" className="preview-toggle"
        aria-controls={id} aria-expanded={expanded} onClick={() => setExpanded(open => !open)}>
        {expanded ? '收起' : `查看全部 ${words.length} 词`} <Icon name="back" size={16}/>
    </button>;
    return {id, visible, toggle};
}

function FeedbackSummary({stats}: {stats: Statistics}) {
    const counts = Object.entries(stats.counts).filter(([, count]) => count > 0);
    return <>
        <p className="report-summary muted">
            <span title={`${stats.dates.at(-1)} 至 ${stats.dates[0]}`}>记录 {stats.dates.length} 天</span>
            <span>已分类 {stats.sample_count} 条</span>
            {stats.missing > 0 && <span>未分类 {stats.missing} 条</span>}
        </p>
        {stats.sample_count > 0 && <>
            <div className="report-strip" aria-hidden="true">{counts.map(([key, count]) =>
                <i key={key} data-feedback={key} style={{flexGrow: count}}/>)}</div>
            <dl className="report-counts" aria-label="已分类反馈的数量和占比">{counts.map(([key, count]) =>
                <div key={key} data-feedback={key}>
                    <dt>{feedback[key] ?? '其他'}</dt>
                    <dd>{count} <span>{(100 * count / stats.sample_count).toFixed(1)}%</span></dd>
                </div>)}</dl>
        </>}
    </>;
}

function DifficultWords({words}: {words: Statistics['difficult']}) {
    const {id, visible, toggle} = useWordPreview(words);
    return <section className="report-difficult">
        <h3>近期难词</h3>
        <ul id={id}>
            {visible.map(({spelling, days, forget, vague}) =>
                <li className="report-word" key={spelling} title={`共记录 ${days} 天`}>
                    <strong lang="en">{spelling}</strong>
                    <span>{[forget && `忘记 ${forget} 天`, vague && `模糊 ${vague} 天`].filter(Boolean).join(' · ')}</span>
                </li>)}
        </ul>
        {toggle}
    </section>;
}

export function FeedbackReport() {
    const {value, status} = useResource<Statistics>('/stats/forget?days=30');
    if (status || !value) return status;
    if (!value.dates.length) return <p className="muted">还没有墨墨反馈记录。<a href="/account">查看墨墨连接</a></p>;
    return <>
        <FeedbackSummary stats={value}/>
        {value.difficult.length > 0 && <DifficultWords words={value.difficult}/>}
    </>;
}
