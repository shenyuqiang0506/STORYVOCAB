import {useId, useState, type ReactNode} from 'react';
import {Icon} from './Icons';

const previewSize = 5;

export function useListPreview<T>(items: T[], unit: string) {
    const id = useId();
    const [expanded, setExpanded] = useState(false);
    const visible = expanded ? items : items.slice(0, previewSize);
    const toggle = items.length > previewSize && <button type="button" className="preview-toggle"
        aria-controls={id} aria-expanded={expanded} onClick={() => {
            setExpanded(open => !open);
            if (expanded) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({block: 'nearest'}));
        }}>
        {expanded ? '收起' : `查看全部 ${items.length} ${unit}`} <Icon name="back" size={16}/>
    </button>;
    return {id, visible, toggle};
}

export function WordPreview<T>({words, className, children}: {
    words: T[];
    className: string;
    children: (word: T) => ReactNode;
}) {
    const {id, visible, toggle} = useListPreview(words, '词');
    return <div className={className} id={id}>
        {visible.map(children)}
        {toggle}
    </div>;
}
