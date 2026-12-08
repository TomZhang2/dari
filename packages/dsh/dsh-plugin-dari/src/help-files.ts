import {ENABLE_KNOWLEDGE_SEARCH} from '@local/dari-model';
import search from './help/search.md';
import workflow from './help/workflow.md';
import dari from './help/dari.md';
import remote from './help/dari-remote.md';
import local from './help/dari-local.md';
import nullBounds from './help/dari-null-bounds.md';
import figures from './help/dari-figures.md';
import rules from './help/rules.md';

/** Readable manuals and the stable main-agent prefix are generated from the same text. */
export const helpFiles:Record<string,string> = {
  'dari://help/workflow.md':workflow+(ENABLE_KNOWLEDGE_SEARCH?'\n\n## 定域搜索\n\n'+search:''),
  'dari://help/dari.md':dari,
  'dari://help/dari-remote.md':remote,
  'dari://help/dari-local.md':local,
  'dari://help/dari-null-bounds.md':nullBounds,
  'dari://help/rules.md':rules,
  'dari://help/dari-figures.md':figures,
};
export const PRELOADED_MANUALS=['dari://help/workflow.md','dari://help/dari.md','dari://help/rules.md'] as const;
export const manualPrompt = [
  [
    '工作方法、DARI 快速入门和工作纪律已载入。其余分册用 dari_read 按需读取。',
    '- [远端计算能力](dari://help/dari-remote.md)',
    '- [本地计算能力](dari://help/dari-local.md)',
    '- [空值和上界](dari://help/dari-null-bounds.md)',
    '- [图表能力](dari://help/dari-figures.md)',
  ].join('\n'),
  ...PRELOADED_MANUALS.map(uri=>'<!-- '+uri+' -->\n'+helpFiles[uri].trimEnd()),
].join('\n\n');
export function helpEntries(files:Record<string,string> = helpFiles) {return Object.entries(files).map(([name,text])=>({name,bytes:Buffer.byteLength(text),modifiedAt:''}));}
