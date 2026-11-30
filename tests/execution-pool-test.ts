import assert from 'node:assert/strict';
import {ExecutionPool} from '../packages/dari-model/src/execution-pool.ts';

const started: string[] = [];
const finish = new Map<string, () => void>();
const pool = new ExecutionPool(2, onClose => ({
    request(request) {
        const name = String(request);
        started.push(name);
        return new Promise(resolve => finish.set(name, () => resolve(name)));
    },
    close: onClose,
}));

const slow = pool.request('slow');
const fast = pool.request('fast');
const cancel = new AbortController();
const cancelled = pool.request('cancelled', cancel.signal);
const next = pool.request('next');
cancel.abort();
await assert.rejects(cancelled, {name: 'AbortError'});
assert.deepEqual(started, ['slow', 'fast']);
finish.get('fast')!();
assert.equal(await fast, 'fast');
await Promise.resolve();
await Promise.resolve();
assert.deepEqual(started, ['slow', 'fast', 'next']);
finish.get('next')!();
finish.get('slow')!();
assert.deepEqual(await Promise.all([slow, next]), ['slow', 'next']);
pool.close();
