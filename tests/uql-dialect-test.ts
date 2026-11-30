import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {resolveDialect} from '../packages/dari-model/src/dialect.ts';
import {loadUqlExecutor} from '../packages/dari-model/src/uql-executor.ts';

// 方言解析：缺省沿用连接推导，显式声明必须与连接一致。
assert.equal(resolveDialect({}), 'Sqlite');
assert.equal(resolveDialect({postgres: true}), 'Postgres');
assert.equal(resolveDialect({dialect: 'uql'}), 'Uql');
assert.equal(resolveDialect({dialect: 'UQL'}), 'Uql');
assert.equal(resolveDialect({dialect: 'sqlite'}), 'Sqlite');
assert.equal(resolveDialect({dialect: 'postgres', postgres: true}), 'Postgres');
assert.equal(resolveDialect({dialect: '', postgres: true}), 'Postgres');
assert.throws(() => resolveDialect({dialect: 'postgres'}), /requires a PostgreSQL connection/);
assert.throws(() => resolveDialect({dialect: 'uql', postgres: true}), /requires the postgres dialect/);
assert.throws(() => resolveDialect({dialect: 'sqlite', postgres: true}), /requires the postgres dialect/);
assert.throws(() => resolveDialect({dialect: 'mysql'}), /must be one of sqlite, postgres, uql: mysql/);
assert.throws(() => resolveDialect({dialect: 1}), /must be one of sqlite, postgres, uql/);
console.log('方言解析：缺省推导、显式覆盖与连接一致性');

// 执行器加载：模块契约由 loadUqlExecutor 复核，调用方只拿到满足接口的对象。
const directory = mkdtempSync(join(tmpdir(), 'dari-uql-executor-'));
const write = (name: string, source: string) => { const path = join(directory, name); writeFileSync(path, source); return path; };
const good = write('good.mjs', `
export function openUqlExecutor(options) {
  return {read(page, count) { return {rows: [{sql: page.sql, bindings: page.bindings, count: count?.sql ?? null, model: options.model ?? null}], total: 3}; }, async close() {}};
}`);
const missing = write('missing.mjs', 'export const other = 1;');
const invalid = write('invalid.mjs', 'export function openUqlExecutor() { return {read() { return {}; }}; }');
const object = write('object.mjs', 'export const openUqlExecutor = () => 42;');
try {
  assert.equal(await loadUqlExecutor(undefined), undefined);
  const options = {model: '/models/ic.wasm'};
  const executor = await loadUqlExecutor(good, options);
  assert.deepEqual(executor.read({sql: 'SELECT ?', bindings: [1]}, {sql: 'SELECT COUNT(*)', bindings: []}),
    {rows: [{sql: 'SELECT ?', bindings: [1], count: 'SELECT COUNT(*)', model: '/models/ic.wasm'}], total: 3});
  assert.equal(executor.read({sql: 'SELECT ?', bindings: [1]}).total, 3);
  await executor.close();
  await assert.rejects(() => loadUqlExecutor(missing, options), /must export openUqlExecutor/);
  await assert.rejects(() => loadUqlExecutor(invalid, options), /must provide read\(\) and close\(\)/);
  await assert.rejects(() => loadUqlExecutor(object, options), /must return a UqlExecutor/);
} finally {
  rmSync(directory, {recursive: true, force: true});
}
console.log('UQL 执行器：空路径、工厂契约与 read/close 校验');
