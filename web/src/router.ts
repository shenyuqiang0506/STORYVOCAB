import {useSyncExternalStore} from 'react';

export type RouteLocation = {
    pathname: string;
    search: string;
    hash: string;
    back: string | null;
};

const listeners = new Set<() => void>();

function readBack(): string | null {
    const value = window.history.state?.back;
    return typeof value === 'string' && value.startsWith('/') ? value : null;
}

let snapshot: RouteLocation = {
    pathname: window.location.pathname,
    search: window.location.search,
    hash: window.location.hash,
    back: readBack(),
};

function syncSnapshot() {
    const back = readBack();
    if (
        snapshot.pathname === window.location.pathname &&
        snapshot.search === window.location.search &&
        snapshot.hash === window.location.hash &&
        snapshot.back === back
    ) {
        return;
    }
    snapshot = {
        pathname: window.location.pathname,
        search: window.location.search,
        hash: window.location.hash,
        back,
    };
    for (const listener of listeners) listener();
}

function isSpaPath(pathname: string) {
    return !/^\/admin(?:\/|\.html)?$/.test(pathname) && !pathname.startsWith('/api/') && !pathname.startsWith('/_load/');
}

if (typeof window !== 'undefined') {
    window.addEventListener('popstate', syncSnapshot);

    document.addEventListener('click', event => {
        if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey ||
            !isSpaPath(window.location.pathname)
        ) {
            return;
        }
        const target = event.target;
        if (!(target instanceof Element)) return;
        const anchor = target.closest('a[href]');
        if (!(anchor instanceof HTMLAnchorElement)) return;
        if ((anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download')) return;
        const rawHref = anchor.getAttribute('href') ?? '';
        if (!rawHref || rawHref.startsWith('#')) return;

        let url: URL;
        try {
            url = new URL(anchor.href, window.location.origin);
        } catch {
            return;
        }
        if (url.origin !== window.location.origin || !isSpaPath(url.pathname)) return;

        event.preventDefault();
        const href = url.pathname + url.search + url.hash;
        if (anchor.hasAttribute('data-route-back')) {
            if (window.history.state?.previous === href) window.history.back();
            else navigate(href, {replace: true, back: null});
            return;
        }
        navigate(href);
    });
}

export function navigate(to: string, options: { replace?: boolean; back?: string | null; scroll?: boolean } = {}) {
    const url = new URL(to, window.location.origin);
    if (url.origin !== window.location.origin || !isSpaPath(url.pathname) || !isSpaPath(window.location.pathname)) {
        if (options.replace) window.location.replace(to);
        else window.location.assign(to);
        return;
    }

    const currentFull = window.location.pathname + window.location.search;
    const nextFull = url.pathname + url.search;
    const back = options.back !== undefined
        ? options.back
        : (!options.replace && currentFull !== nextFull ? currentFull : readBack());

    const replace = options.replace || (currentFull === nextFull && window.location.hash === url.hash);
    const previous = replace ? window.history.state?.previous : currentFull;
    const method = replace ? 'replaceState' : 'pushState';
    window.history[method]({...window.history.state, back, previous}, '', nextFull + url.hash);
    syncSnapshot();

    if (options.scroll !== false) {
        if (url.hash) {
            const id = decodeURIComponent(url.hash.slice(1));
            document.getElementById(id)?.scrollIntoView({block: 'start'});
        } else if (currentFull !== nextFull) {
            window.scrollTo(0, 0);
        }
    }
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function useLocation(): RouteLocation {
    return useSyncExternalStore(subscribe, () => snapshot);
}
