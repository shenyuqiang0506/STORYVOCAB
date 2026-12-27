import {api, type Session} from './api';

export type WordStatus = 'learned'|'unlearned'|'unknown';
type Batch = {source:string; items:{spelling:string; status:WordStatus}[]};

// Keep article and paper order private. A failed batch leaves previous results usable.
export async function queryWordStatuses(keys:string[],mode:Session['mode'],signal:AbortSignal,output:Map<string,WordStatus>) {
    const spellings = [...new Set(keys)].sort();
    for (let i=0; i<spellings.length; i+=1000) {
        const result = await api<Batch>('/study/word-status',{body:{spellings:spellings.slice(i,i+1000)},signal});
        if (signal.aborted) return;
        if (result.source!==mode) throw new Error('墨墨连接已变更，请刷新页面。');
        for (const item of result.items) output.set(item.spelling,item.status);
    }
}
