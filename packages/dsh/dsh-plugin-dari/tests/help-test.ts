import assert from 'node:assert/strict';
import {helpFiles,manualPrompt,PRELOADED_MANUALS} from '../src/help-files.ts';
assert.deepEqual([...PRELOADED_MANUALS],['dari://help/workflow.md','dari://help/dari.md','dari://help/rules.md']);
for(const key of PRELOADED_MANUALS)assert(manualPrompt.includes(helpFiles[key].trimEnd()));
const language=helpFiles['dari://help/dari.md'];
for(const word of ['query_remote!','query_local!','data ','answer tree!'])assert(language.includes(word));
assert(!manualPrompt.includes('.darit'));
assert(!language.includes('x =>'));
const rules=helpFiles['dari://help/rules.md'];
for(const word of ['一个业务问题一份分析稿','探测稿','执行前','无需转述'])assert(rules.includes(word));
for(const [path,example] of [
 ['dari-remote.md','group_by_identity'],
 ['dari-local.md','time_windows'],
 ['dari-null-bounds.md','deny_none'],
 ['dari-figures.md','rank_columns'],
]){
 const uri='dari://help/'+path;
 assert(helpFiles[uri].includes(example));
 assert(manualPrompt.includes(uri));
 assert(!manualPrompt.includes(helpFiles[uri].trimEnd()));
}
console.log('DARI manuals: one language source, preloaded discipline, typed plans and figure reference passed');
