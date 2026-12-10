import assert from 'node:assert/strict';
import {localQueryEnabled, resolveSettings} from '@local/dari-model';
import {createManuals, createSkillContent} from '../src/help-files.ts';

for (const value of [undefined, false, true]) {
  const config = {domain:'test', model:'test.wasm', enableLocalQuery:value};
  const enabled = localQueryEnabled(config);
  assert.equal(enabled, value === true);
  assert.equal(resolveSettings(process.cwd(), config).enableLocalQuery, enabled);
  const manuals = createManuals(enabled);
  const skill = createSkillContent(manuals, enabled);
  assert.equal(manuals.has('help/local'), enabled);
  assert.equal(skill.includes('query_local!'), enabled);
  assert.match(skill, /group_by/);
  assert.match(skill, /\$\.category/);
  assert.match(skill, /一个业务问题一份分析稿/);
  for (const {id, title, body} of manuals.values()) {
    assert(title && body);
    assert(body.split('\n').length + 2 <= 100, id);
    assert(skill.includes(id));
    assert(!skill.includes(body));
    if (!enabled) assert(!body.includes('query_local!'), id);
  }
}
console.log('DARI skill and manuals follow the plugin local-query setting');
