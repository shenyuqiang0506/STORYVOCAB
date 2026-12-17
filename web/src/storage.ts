const handledLimit = 50;
const handledRetention = 2 * 86_400_000;

export function sessionOwner(session: { email: string | null; mode: string | null; session_tag?: string | null }) {
    return session.email ?? session.session_tag ?? session.mode ?? 'user';
}

function handledKey(owner: string) {
    return `storyvocab:handled:${owner}`;
}

type HandledEntry = { id: string; at: number };

function readHandled(owner: string): HandledEntry[] {
    try {
        const raw = JSON.parse(localStorage.getItem(handledKey(owner)) ?? 'null');
        if (!Array.isArray(raw)) return [];
        const cutoff = Date.now() - handledRetention;
        return raw.filter((item): item is HandledEntry =>
            typeof item?.id === 'string' && typeof item?.at === 'number' && item.at >= cutoff);
    } catch {
        return [];
    }
}

export function markStoryHandled(owner: string, storyId: string) {
    if (!owner || !storyId) return;
    try {
        const now = Date.now();
        const existing = readHandled(owner).filter(item => item.id !== storyId);
        existing.unshift({id: storyId, at: now});
        localStorage.setItem(handledKey(owner), JSON.stringify(existing.slice(0, handledLimit)));
    } catch {
    }
}

export function isStoryHandled(owner: string, storyId: string) {
    if (!owner || !storyId) return false;
    return readHandled(owner).some(item => item.id === storyId);
}

export function clearLearningStorage(session: { email: string | null; mode: string | null; session_tag?: string | null }) {
    const owners = new Set([sessionOwner(session), session.email, session.mode, 'user'].filter((v): v is string => Boolean(v)));
    const prefixes = ['storyvocab:study:', 'storyvocab:practice:', 'storyvocab:job:', 'storyvocab:handled:'];
    for (const storage of [sessionStorage, localStorage]) {
        try {
            const toRemove: string[] = [];
            for (let i = 0; i < storage.length; i++) {
                const key = storage.key(i);
                if (!key) continue;
                for (const prefix of prefixes) {
                    if (!key.startsWith(prefix)) continue;
                    const rest = key.slice(prefix.length);
                    if ([...owners].some(owner => rest === owner || rest.startsWith(`${owner}:`))) {
                        toRemove.push(key);
                    }
                }
            }
            for (const key of toRemove) storage.removeItem(key);
        } catch {
        }
    }
}
