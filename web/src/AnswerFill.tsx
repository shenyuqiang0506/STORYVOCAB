import {createContext, useContext, useEffect, useState, type ReactNode} from 'react';

const AnswerFill = createContext({enabled:true, update:(_enabled:boolean)=>{}});

export function AnswerFillProvider({owner,children}:{owner:string; children:ReactNode}) {
    const key = 'storyvocab:answer-fill:' + owner;
    const [enabled,setEnabled] = useState(()=>{
        try { return localStorage.getItem(key)!=='off'; }
        catch { return true; }
    });

    useEffect(()=>{
        function sync(event:StorageEvent) {
            if (event.key===key) setEnabled(event.newValue!=='off');
        }
        window.addEventListener('storage',sync);
        return ()=>window.removeEventListener('storage',sync);
    },[key]);

    function update(next:boolean) {
        setEnabled(next);
        try { localStorage.setItem(key,next?'on':'off'); }
        catch { /* Keep the preference for this page when browser storage is unavailable. */ }
    }

    return <AnswerFill.Provider value={{enabled,update}}>{children}</AnswerFill.Provider>;
}

export function useAnswerFill() {
    return useContext(AnswerFill).enabled;
}

export function AnswerFillSwitch() {
    const {enabled,update} = useContext(AnswerFill);
    return <label className="answer-fill-switch" title="选择选项后，在原文空格中显示并高亮所选词">
        回填并高亮
        <input type="checkbox" role="switch" checked={enabled} onChange={e=>update(e.currentTarget.checked)}/>
    </label>;
}
