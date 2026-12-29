import {useMemo, useState, type ReactNode} from 'react';
import {masteryLabels, masteryLevels, type MasteryItem, type MasteryLevel, type Reviews} from './api';
import {WordPreview} from './ListPreview';

export function MasteryTiers({reviews, children}: {
    reviews: Reviews;
    children: (item: MasteryItem) => ReactNode;
}) {
    const [tier, setTier] = useState<MasteryLevel | null>(null);
    const words = useMemo(() => tier ? reviews.mastery.filter(item => item.level === tier) : [],
        [reviews.mastery, tier]);
    return <>
        <div className="mastery-tiers" role="group" aria-label="按掌握度筛选词库">
            {masteryLevels.map(level =>
                <button key={level} type="button" className="mastery-tier-btn" data-level={level}
                        aria-pressed={tier === level} onClick={() => setTier(tier === level ? null : level)}>
                    <span className="mastery-tier-label">
                        <i className="mastery-dot" data-level={level} aria-hidden="true"/>
                        <span>{masteryLabels[level]}</span>
                    </span>
                    <strong className="mastery-tier-count">{reviews.mastery_counts[level]}<small>词</small></strong>
                </button>)}
        </div>
        {tier && <div className="mastery-drawer">
            {words.length ? <WordPreview key={tier} className="word-tray" words={words}>{children}</WordPreview>
                : <p className="muted small">该档位当前暂无单词。</p>}
        </div>}
    </>;
}
