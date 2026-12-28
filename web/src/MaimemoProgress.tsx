import type {Snapshot} from './api';
import {useResource} from './useResource';

type Progress = {
    study_date: string; source: string; finished: number; total: number | null; study_time_ms: number;
};

function duration(ms: number) {
    if (ms > 0 && ms < 1000) return '不足 1 秒';
    const seconds = Math.floor(ms / 1000);
    if (seconds < 60) return seconds + ' 秒';
    const minutes = Math.floor(seconds / 60);
    return minutes + ' 分' + (seconds % 60 ? ' ' + (seconds % 60) + ' 秒' : '钟');
}

export function MaimemoProgress({snapshot}: {snapshot: Snapshot | null}) {
    const {value, status} = useResource<Progress>('/study/progress');
    const capped = snapshot?.possibly_incomplete;
    if (status || !value) return <div className="memo-progress small">
        <strong>墨墨今日进度</strong>{status}
        {capped && <small>已达同步上限，今日词汇可能不完整。</small>}
    </div>;
    const {total, finished, study_time_ms, source} = value;
    const count = snapshot?.study_date === value.study_date && snapshot.synced_at ? snapshot.items.length : null;
    return <div className="memo-progress small">
        <div className="memo-progress-summary">
            <span>{source === 'fixture' ? '模拟进度' : '墨墨今日进度'}</span>
            <span>已完成 <b>{finished}</b>{total !== null && <> / {total}</>} 词</span>
            <span>{duration(study_time_ms)}</span>
        </div>
        {total !== null ? <progress value={finished} max={total} aria-label="墨墨今日完成进度"/> :
            <small>今日计划数暂不可用，请打开墨墨并确认已开启自动同步。</small>}
        {count !== null && total !== null && total > count && (capped || finished > count) ?
            <small>当前只同步到 {count} 词。{capped ? '已达单次同步上限。' : '可稍后刷新。'}</small> :
            capped && total === null && <small>已达同步上限，今日词汇可能不完整。</small>}
    </div>;
}
