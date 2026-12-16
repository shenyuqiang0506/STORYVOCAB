import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

test('asset history survives restarts, expires the fourth build and ignores incomplete builds', t => {
    const dir = mkdtempSync(join(tmpdir(), 'storyvocab-assets-'));
    t.after(() => rmSync(dir, {recursive: true, force: true}));
    const store = join(dir, 'history');
    function boot(version, complete = true) {
        const src = join(dir, version);
        mkdirSync(join(src, 'assets'), {recursive: true});
        writeFileSync(join(src, 'index.html'), version);
        writeFileSync(join(src, 'assets', 'index-' + version + '.js'), version);
        if (complete) writeFileSync(join(src, 'assets', 'index-' + version + '.css'), version);
        execFileSync('sh', [fileURLToPath(new URL('../deploy/retain-assets.sh', import.meta.url)), src, store]);
    }
    const check = (slot, version) =>
        assert.equal(readFileSync(join(store, slot, 'assets', 'index-' + version + '.js'), 'utf8'), version);
    boot('a');
    boot('b');
    boot('c');
    boot('c');
    assert.throws(() => boot('invalid', false));
    check('current', 'c');
    check('previous', 'b');
    check('older', 'a');
    boot('d');
    check('current', 'd');
    check('previous', 'c');
    check('older', 'b');
    assert.throws(() => check('older', 'a'), {code: 'ENOENT'});
    assert.throws(() => readFileSync(join(store, 'current', 'index.html')), {code: 'ENOENT'});
});
