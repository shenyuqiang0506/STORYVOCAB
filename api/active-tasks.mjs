const activeByDb = new WeakMap();

function bucketFor(db, userId, create = false) {
    if (!db || !userId) return null;
    let byUser = activeByDb.get(db);
    if (!byUser) {
        if (!create) return null;
        byUser = new Map();
        activeByDb.set(db, byUser);
    }
    const key = String(userId);
    let tasks = byUser.get(key);
    if (!tasks && create) {
        tasks = new Set();
        byUser.set(key, tasks);
    }
    return tasks ?? null;
}

export function trackUserTask(db, userId, task) {
    const tasks = bucketFor(db, userId, true);
    if (!tasks) return;
    tasks.add(task);
    task.promise.finally(() => {
        tasks.delete(task);
        if (tasks.size === 0) activeByDb.get(db)?.delete(String(userId));
    }).catch(() => {});
}

export function abortUserGenerations(db, userId) {
    const tasks = bucketFor(db, userId, false);
    if (!tasks) return 0;
    let aborted = 0;
    for (const task of tasks) {
        if (!task.saving && !task.controller.signal.aborted) {
            task.controller.abort();
            aborted++;
        }
    }
    return aborted;
}
