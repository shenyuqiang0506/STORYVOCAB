import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {usageSummary, modelSettings, validateModels} from '../api/ai-settings.mjs';
import {backupStatus} from '../api/admin-system.mjs';

test('AI estimates use separate rates, Beijing date windows and only measured requests', () => {
    const dates = Array.from({length: 8}, (_, i) => '2026-12-0' + (i + 1));
    const report = usageSummary([
        {model: 'a', input: 0.25, output: 4},
        {model: 'b', input: 1.5, output: 0.5}
    ], dates);
    report.record('a', {prompt_tokens: 1_000_000, completion_tokens: 250_000}, dates[7]);
    report.record('b', {prompt_tokens: 500_000, completion_tokens: 100_000,
        measured: 2, duration_ms: 140, failures: {timeout: 1}}, dates[1]);
    report.record('a', {prompt_tokens: 100, measured: 1, duration_ms: 100,
        failures: {timeout: 1, network: 1}}, dates[0]);
    report.record('a', {prompt_tokens: 1, measured: 1, duration_ms: 100, failures: {timeout: 1}}, dates[6]);
    const {costs, requests_7d} = report.result();
    assert.equal(costs.today, 1.25);
    assert.equal(costs.days_7, 2.05000025);
    assert.equal(costs.total, 2.05002525);
    assert.equal(report.cost(dates[0]), 0.000025);
    assert.deepEqual(requests_7d, {measured: 3, avg_ms: 80, failures: {timeout: 2}});
    report.record('missing', {prompt_tokens: 10}, dates[4]);
    report.record('b', {total_tokens: 50}, dates[3]);
    assert.equal(report.cost(dates[4]), null);
    assert.equal(report.cost(dates[3]), null);
    assert.equal(report.result().costs.incomplete, true);
    assert.deepEqual(report.result().costs.unpriced, ['missing']);
});

test('server provider and allowed model changes invalidate stale model selections', t => {
    const env = {AI_BASE_URL: 'https://first.example.test', AI_MODEL: 'main', AI_ALLOWED_MODELS: 'second,backup'};
    for (const [key, value] of Object.entries(env)) {
        const old = process.env[key];
        process.env[key] = value;
        t.after(() => {
            if (old === undefined) delete process.env[key];
            else process.env[key] = old;
        });
    }
    const saved = validateModels({model: 'second', thinking: 'second', fallback: 'backup', prices: []});
    assert.equal(modelSettings(saved).model, 'second');
    process.env.AI_BASE_URL = 'https://other.example.test';
    assert.equal(modelSettings(saved).model, 'main');
    assert.equal(modelSettings(saved).fallback, '');
    process.env.AI_BASE_URL = env.AI_BASE_URL;
    process.env.AI_ALLOWED_MODELS = '';
    assert.equal(modelSettings(saved).model, 'main');
    assert.equal(modelSettings(saved).thinking, '');
});

test('backup status exposes only date and size, malformed and missing reports are distinct', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'storyvocab-status-'));
    t.after(() => rm(dir, {recursive: true, force: true}));
    const file = join(dir, 'latest.json');
    assert.deepEqual(await backupStatus(file), {status: 'missing'});
    await writeFile(file, 'not JSON');
    assert.deepEqual(await backupStatus(file), {status: 'invalid'});
    const completed_at = new Date();
    await writeFile(file, JSON.stringify({completed_at, size_bytes: 4321, path: 'private-file'}));
    assert.deepEqual(await backupStatus(file), {status: 'ok', completed_at, size_bytes: 4321});
});
