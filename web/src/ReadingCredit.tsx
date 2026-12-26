import type {Attribution} from './api';

export function ReadingCredit({source}:{source:Attribution}) {
    return <details>
        <summary>{source.publication} · {source.date} · 来源与许可</summary>
        <p lang="en"><cite>{source.original_title}</cite></p>
        <p>{source.authors.join(', ')}</p>
        <p>{source.copyright}{source.changes && ' · ' + source.changes}</p>
        {source.url && <p>出处　{source.url}</p>}
        <p>许可　{source.license === 'https://creativecommons.org/licenses/by/4.0/' && 'CC BY 4.0 · '}{source.license}</p>
    </details>;
}
