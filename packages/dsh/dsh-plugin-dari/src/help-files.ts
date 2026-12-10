import {ENABLE_KNOWLEDGE_SEARCH} from '@local/dari-model';
import search from './help/search.md';
import workflow from './help/workflow.md';
import dari from './help/dari.md';
import rules from './help/rules.md';
import grouping from './help/remote-grouping.md';
import identity from './help/remote-identity.md';
import relations from './help/remote-relations.md';
import results from './help/remote-results.md';
import union from './help/remote-union.md';
import time from './help/remote-time.md';
import nullBounds from './help/dari-null-bounds.md';
import local from './help/dari-local.md';
import components from './help/figures-components.md';
import series from './help/figures-series.md';
import formats from './help/figures-formats.md';
import delivery from './help/delivery.md';

export interface Manual {
  id: string;
  title: string;
  body: string;
}

export function createManuals(enableLocalQuery: boolean): ReadonlyMap<string, Manual> {
  const files = {
    'help/remote/grouping': grouping,
    'help/remote/identity': identity,
    'help/remote/relations': relations,
    'help/remote/results': results,
    'help/remote/union': union,
    'help/remote/time': time,
    'help/null-bounds': nullBounds,
    'help/figures/components': components,
    'help/figures/series': series,
    'help/figures/formats': formats,
    'help/delivery': delivery,
    ...(ENABLE_KNOWLEDGE_SEARCH ? {'help/search': search} : {}),
    ...(enableLocalQuery ? {'help/local': local} : {}),
  };
  return new Map(Object.entries(files).map(([id, text]) => {
    const [heading, ...lines] = text.trim().split('\n');
    const body = lines.map(line => line.replace(/^(#{2,5})(?= )/, '$1#')).join('\n').trim();
    return [id, {id, title: heading.replace(/^# /, ''), body}];
  }));
}

export function createSkillContent(manuals: ReadonlyMap<string, Manual>, enableLocalQuery: boolean): string {
  const catalog = [
    '## 按需查阅',
    '',
    '用 `dari_kg_info({ids: [...]})` 点读所需分册，可在同一次调用中加入模型符号。',
    enableLocalQuery
      ? '当前可用 `query_local!` 对已取得的有界结果进行关系查询。'
      : '当前关系查询使用 `query_remote!`。顶层标量和时间计算可直接在分析稿中表达。',
    '',
    ...Array.from(manuals.values(), ({id, title}) => '- `' + id + '` · ' + title),
  ].join('\n');
  return [workflow, dari, rules, catalog].map(section => section.trim()).join('\n\n');
}
