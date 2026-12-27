export const examNames: Record<'postgraduate1' | 'postgraduate2' | 'cet4' | 'cet6', string>;
export const paperKinds: Record<string,string>;
export const paperStates: Record<'draft' | 'reviewed' | 'published' | 'withdrawn' | 'archived', string>;
type MatchLayout = {mode?:'gap'|'heading'|'order'|'correspondence'; order?:(number|string)[]};
export type StudentSection = MatchLayout & {
    title: string; kind: 'reading' | 'listening' | 'cloze' | 'matching' | 'translation' | 'writing' | 'bank' | 'longMatch'; passage: string; choices?: Record<string,string>;
    questions: Array<{number: number; label?:string; stem: string; options: Record<string,string>}>;
};
export function studentSections(sections: ParsedPaper['sections'], indices: number[]): StudentSection[];
export function hasAnswerMarker(value: string): boolean;
export type ParsedPaper = {
    sections: Array<MatchLayout & {
        title: string;
        sourceLine?: number;
        kind?: 'listening' | 'cloze' | 'matching' | 'translation' | 'writing' | 'bank' | 'longMatch';
        passage: string; choices?: Record<string,string>;
        questions: Array<{
            number: number;
            label?: string;
            stem: string;
            options: Record<string, string>;
            answer?: string;
            explanation?: string;
        }>;
    }>;
    count: number;
    answered: number;
    issues: string[];
};
export const paperImageLimits: {perFile: number; total: number; pixels: number};
export type PaperImage = {number: number; filename: string; data: string};
export function parsePaper(source: string, answers?: string, imageNumbers?: number[], exam?: keyof typeof examNames): ParsedPaper;
export function splitExamDocument(input: string): {
    source: string; answers: string; year?: string; exam?: keyof typeof examNames;
};
export type PaperSolution = {explanation?:string; evidence?:string; options?:Record<string,string>; translation?:string};
export function paperSolutions(sections:ParsedPaper['sections'], indices:number[], explanations:boolean, translations:boolean): Record<number,PaperSolution>;
