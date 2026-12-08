import assert from 'node:assert/strict';
import {parseChartSpec,parseTableSpec,missingColumns,shapeProblem} from '@local/dari-model';
import {buildOption,CHART_WIDTH} from '@local/dari-model';
import {renderEchartsSvg} from '@local/dari-model';
import {tableMarkdown} from '@local/dari-model';
for(const kind of ['bar','column','line','area','grouped_bar','grouped_column','pie','scatter','radar','histogram','box','heatmap','sankey','graph','gauge']){
 const base={kind,...(kind==='histogram'?{}:{x:'name'}),value:'n',...(['line','area'].includes(kind)?{x_type:'Rfc3339'}:{}),...(['grouped_bar','grouped_column','radar','heatmap','sankey','graph'].includes(kind)?{series:'group'}:{})};
 const parsed=parseChartSpec(base);assert('spec' in parsed,JSON.stringify(parsed));
 assert.match(renderEchartsSvg(buildOption([],parsed.spec).option,CHART_WIDTH,200),/无数据/);
}
{
 const parsed=parseChartSpec({kind:'bar',x:'name',value:'n'});assert('spec' in parsed);
 const built=buildOption([{name:'A',n:5}],parsed.spec);assert.match(renderEchartsSvg(built.option,CHART_WIDTH,built.height),/A/);
 assert.deepEqual(missingColumns(parsed.spec,['name'],1),['n']);
}
const invalidLine=parseChartSpec({kind:'line',x:'at',value:'n',x_type:'Rfc3339'});assert('spec' in invalidLine);
assert(shapeProblem([{at:123,n:5}],invalidLine.spec));
assert("embedded" in tableMarkdown([],{columns:["name"]}));
const tableSpec=parseTableSpec({kind:'table',columns:['name'],labels:{name:'名称'}});
const empty=tableMarkdown([],{...tableSpec,columns:tableSpec.columns!,title:tableSpec.title??undefined});assert('embedded' in empty);assert.match(empty.embedded,/名称/);assert.match(empty.embedded,/无数据/);
assert('error' in tableMarkdown([{name:'A'}],{columns:['missing']}));
console.log('Empty results: chart SVG, tables, default acceptance and validation passed');
