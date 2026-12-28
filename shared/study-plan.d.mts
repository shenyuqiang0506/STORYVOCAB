export type ListId = 'cet4' | 'cet6' | 'ky';
export type ExamList = {id: ListId; label: string; style: string; length: string};
export type Goal = {exam: string; date: string; topics: string[]};
export type WordIndex = {pools: Map<ListId, string[]>; byWord: Map<string, ListId[]>};
type Mastery = {word: string; level: string; is_due: boolean};
export const exams: string[];
export const topics: string[];
export const lists: ExamList[];
export function goalList(exam?: string): ExamList | undefined;
export function selectable(word: string): boolean;
export function planWordAddition(selected: Set<string>, values: string[]):
    {invalid: string} | {available: number; required: number} | {words: string[]};
export function validTopics(items: unknown): boolean;
export function validGoal(value: unknown): value is Goal;
export function buildWordIndex(groups: Record<string, string>): WordIndex;
export function listProgress(index: WordIndex, id: ListId, mastery: Mastery[]): {
    total: number; practiced: number; mastered: number
};
export function recommendWords(index: WordIndex, id: ListId,
    items: Array<{spelling: string; first_response: string | null}>, mastery: Mastery[],
    recent: Set<string>, selected: Set<string>, skipRecent: boolean): string[];
export function randomWords(index: WordIndex, id: ListId, selected: Set<string>, skip: Set<string>): string[];
