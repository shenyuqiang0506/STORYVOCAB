export function BrandMark() {
    return <img className="brand-mark" src="/icon.svg?v=3" width="38" height="38" alt=""/>;
}

// Use the same rounded strokes in the reader, practice controls and admin panels.
const paths = {
    translate: 'M3 6h12M9 3v3m3 0c-1 6-5 10-9 12m2-9c1.5 3.5 3.5 6 6 7m1 5 4.5-11L21 21m-7-4h5',
    home: 'M3 10l9-7.5 9 7.5v9a2 2 0 0 1-2 2h-4v-8H9v8H5a2 2 0 0 1-2-2z',
    history: 'M3 11a9 9 0 1 1 2 7M3 5v6h5m4-4v5l3.5 2',
    chart: 'M4 4v16h17M9 15v-4m5 4V5m5 10V8',
    pen: 'M4 15L16 3a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L9 20l-6 1zM14 5l5 5M14 21h7',
    bolt: 'M14 2 4 14h7l-1 8 10-13h-7z',
    calendar: 'M7 3v4m10-4v4M3 10h18M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2Z',
    goal: 'M20.5 11A8.5 8.5 0 1 1 13 3.5M16 12a4 4 0 1 1-4-4m0 4 5-5V4l3-2v3h3l-3 3h-3',
    user: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm-12 14v-1a8 6 0 0 1 16 0v1',
    arrow: 'M3.5 12h16m-6-6.5L20 12l-6.5 6.5',
    previous: 'M20.5 12h-16m6-6.5L4 12l6.5 6.5',
    back: 'M15 5l-7 7 7 7',
    open: 'M5.5 18.5l13-13M7.5 5.5h11v11',
    exit: 'M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4m0-8h11m-4.5-4.5L21 12l-4.5 4.5',
    refresh: 'M20.5 9A9 9 0 0 0 5.6 5.6L3.5 8M3.5 3v5h5m-5 7a9 9 0 0 0 14.9 3.4l2.1-2.4m0 5v-5h-5',
    search: 'M17.5 10.25a7.25 7.25 0 1 1-14.5 0 7.25 7.25 0 0 1 14.5 0ZM15.5 15.5 21 21',
    key: 'M10.2 10.3a5.6 5.6 0 1 1 3.5 3.5L11 16.5H8.5V19H6v2H3v-3.5zM16.5 7.5h.25',
    eye: 'M2 12c2.3-4.4 5.7-7 10-7s7.7 2.6 10 7c-2.3 4.4-5.7 7-10 7s-7.7-2.6-10-7ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    hidden: 'M3 3l18 18M9.5 5.3A11 11 0 0 1 12 5c4.3 0 7.7 2.6 10 7a16 16 0 0 1-2.8 3.8M6.1 6.9A16 16 0 0 0 2 12c2.3 4.4 5.7 7 10 7 2.2 0 4.1-.6 5.8-1.8M9.9 9.9a3 3 0 0 0 4.2 4.2',
    users: 'M12.5 8a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM2 20v-1a5 5 0 0 1 5-5h3.5a5 5 0 0 1 5 5v1M16 4.5a3.7 3.7 0 0 1 0 7.1M18 14.3a5 5 0 0 1 4 4.9v.8',
    bookmark: 'M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1Z',
    book: 'M12 6.5C9.7 4.9 6 4 2.5 5v13.5c3.6-.9 7.1 0 9.5 1.5 2.4-1.5 5.9-2.4 9.5-1.5V5c-3.5-1-7.2-.1-9.5 1.5ZM12 6.5V20M16 4.8v6l1.7-1 1.7 1V4.7',
    layers: 'M3 7l9-4.5L21 7l-9 4.5L3 7Zm0 5 9 4.5 9-4.5M3 17l9 4.5 9-4.5',
    practice: 'M8 4H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2M9 2.5h6a1 1 0 0 1 1 1V6H8V3.5a1 1 0 0 1 1-1ZM8.5 13l2.4 2.4 4.8-5',
    paper: 'M6 2.5h12a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2ZM14 3v6l1.8-1.4L17.5 9V3M7.5 8h3m-3 5h9m-9 4h6',
    plus: 'M4.5 12h15M12 4.5v15',
    close: 'M5.5 5.5l13 13m0-13-13 13',
    check: 'M4 12.5l5 5 11-11',
    bulb: 'M9 18h6m-5 3h4M9 15.5c0-2.7-3.5-3.2-3.5-7a6.5 6.5 0 1 1 13 0c0 3.8-3.5 4.3-3.5 7H9Z',
    near: 'M12 4v10m0 5v.2',
};

export function Icon({name, size = 18}: {name: keyof typeof paths; size?: number}) {
    return <svg className="ui-icon" aria-hidden="true" focusable="false" width={size} height={size}
                viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={size < 17 ? 2.2 : 1.85}
                strokeLinecap="round" strokeLinejoin="round">
        <path d={paths[name]}/>
    </svg>;
}
