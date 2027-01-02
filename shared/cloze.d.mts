export type Vocabulary = { word: string; meaning?: string; forms?: string[] };
export type Sentence = { en: string; zh: string };
export type Paragraph = { en: string; zh?: string; sentences?: Sentence[] };
export type Story = { title: string; paragraphs: Paragraph[]; vocabulary: Vocabulary[]; extra_zh?: string[] };
export type AnswerItem = { group_id: number; answer: string; correct: boolean };
export type Score = { answer_items: AnswerItem[]; correct_count: number; total_count: number; ratio: number };

export const maxTargetWords: number;

export function readingSentences(paragraph: Paragraph): Array<{en: string; zh?: string}>;

export function normalizeWord(word: string): string;

export function isTargetWord(word: string): boolean;
export function wordMatches(text: string): IterableIterator<RegExpMatchArray>;
export function lemmaCandidates(word: string): string[];
export function inferVocabularyForms(paragraphs: Paragraph[], vocabulary: Vocabulary[]): Vocabulary[];
export function blankHint(surface: string, entry: Vocabulary): {meaning: string; initial: string; letters: number};
export type SpellingIssue = {kind: 'missing' | 'extra' | 'replaced' | 'transposed'; at: number; expected: string};
export function spellingIssue(answer: string, entry: Vocabulary): SpellingIssue | null;
export function closeSpelling(answer: string, entry: Vocabulary): boolean;

export function segmentText(text: string, vocabulary: Vocabulary[], options?: {includeWords?: boolean}):
    { text: string; group_id?: number }[];

export function wordCoverage(paragraphs: Paragraph[], vocabulary: Vocabulary[]): {found: Set<string>[]; missing: string[]};

export function missingWords(paragraphs: Paragraph[], vocabulary: Vocabulary[]): string[];

export function scoreAnswers(vocabulary: Vocabulary[], answers: Record<number, string>): Score;

export type ReadingToken = {text:string; position?:undefined; word?:undefined} | ReadingBlank;
export type ReadingBlank = {text:string; position:number; word:string};
export function readingTokens(story:Story): ReadingToken[][];
export function readingBlanks(tokens:ReadingToken[][], positions:number[]): ReadingBlank[] | null;
