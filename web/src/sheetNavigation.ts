import type {StudentSection} from '../../shared/exam-paper.mjs';
import type {Work} from './ExamSheet';

export type SheetProps = {section:StudentSection; work:Work; pictures:Map<number,string>};
export function initialQuestion(section:StudentSection,work:Work) {
    return (section.questions.find(q=>!work.responses[q.number]) ?? section.questions[0]).number;
}

// Keep the choice panel still while following an answer inside the reading pane.
export function reveal(pane:HTMLElement|null, id:string) {
    const node = document.getElementById(id);
    if (!node || !pane) return;
    const top = node.getBoundingClientRect().top-pane.getBoundingClientRect().top;
    if (top<0 || top+node.offsetHeight>pane.clientHeight) {
        pane.scrollTop += top-Math.max(0,(pane.clientHeight-node.offsetHeight)/2);
    }
    // On a narrow screen, the sticky timer can cover the first lines of the passage.
    if (pane.querySelector('.answer-word')) {
        const bar = pane.closest('.exam-work')?.querySelector('.exam-bar');
        const offset = pane.getBoundingClientRect().top - (bar?.getBoundingClientRect().bottom ?? 0) - 8;
        if (offset<0) window.scrollBy(0,offset);
    }
}
