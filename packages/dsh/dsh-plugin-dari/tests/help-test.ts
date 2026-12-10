import assert from 'node:assert/strict';
import {dariHost, localQueryEnabled, resolveSettings} from '@local/dari-model';
import {createManuals, createSkillContent} from '../src/help-files.ts';

for (const value of [undefined, false, true]) {
  const config = {domain:'test', model:'test.wasm', enableLocalQuery:value};
  const enabled = localQueryEnabled(config);
  assert.equal(enabled, value === true);
  assert.equal(resolveSettings(process.cwd(), config).enableLocalQuery, enabled);
  const manuals = createManuals(enabled);
  const skill = createSkillContent(manuals, enabled);
  assert.equal(manuals.has('help::LOCAL'), enabled);
  assert.match(manuals.get('help::TIME')?.body ?? '', /TimeUnit::Hour/);
  assert.equal(skill.includes('query_local!'), enabled);
  assert.match(skill, /group_by/);
  assert.match(skill, /\$\.category/);
  assert.match(skill, /一个业务问题一份分析稿/);
  assert.match(skill, /## 算子清单/);
  assert.match(skill, /## 图表清单/);
  assert.match(manuals.get('ops::pivot')?.body ?? '', /rows \|> pivot/);
  assert.equal(manuals.has('ops::semi_join'), enabled);
  assert.deepEqual([...manuals.keys()].filter(id=>/^figures::[A-Z]/.test(id)).sort(),
    [...dariHost.components].map(name=>'figures::'+name).sort());
  const listed = new Set([...skill.matchAll(/`(help|ops|figures)::\{([^}]+)\}`/g)]
    .flatMap(([, namespace, names]) => names.split(', ').map(name => namespace + '::' + name)));
  assert.deepEqual([...listed].sort(), [...manuals.keys()].sort());
  const embedded = new Set(['help::RULES', 'help::WORK_METHODS', 'help::OPERATORS', 'help::FIGURES']);
  for (const {id, title, body} of manuals.values()) {
    assert(title && body);
    assert(body.split('\n').length + 2 <= 100, id);
    assert(listed.has(id), id);
    if (!embedded.has(id)) assert(!skill.includes(body), id);
    if (!enabled) assert(!body.includes('query_local!'), id);
  }
}
console.log('DARI skill and manuals follow the plugin local-query setting');
