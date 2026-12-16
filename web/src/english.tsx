import {Fragment, type ReactElement} from 'react';

// Browsers can break a line between an inline control and its punctuation.
// Keep the suffix outside the control so lookup and grading see the word alone.
export function renderEnglish<T extends {text: string}>(
    segments: T[], renderWord: (segment: T) => ReactElement | null
) {
    let consumed = 0;
    return segments.map((segment, index) => {
        const word = renderWord(segment);
        if (!word) {
            const text = segment.text.slice(consumed);
            consumed = 0;
            return text;
        }
        const suffix = segments[index + 1]?.text.match(/^[.,!?;:…。，！？；：)\]」』”’"']+/u)?.[0];
        if (!suffix) return <Fragment key={index}>{word}</Fragment>;
        consumed = suffix.length;
        return <span className="word-end" key={index}>{word}{suffix}</span>;
    });
}
