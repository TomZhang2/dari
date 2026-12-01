import assert from 'node:assert/strict';
import {renderInfo} from '../packages/dari-model/src/info-receipt.ts';

const result=renderInfo({}, {data:{items:[{
  kind:'Type',id:'types/DegreesCelsius',dari:{symbol:'ic::DegreesCelsius'},
  facts:{representation:'Newtype(Float)',unit:{symbol:'°C'}}
}]}} as Parameters<typeof renderInfo>[1]);
assert.match(JSON.stringify(result), /type DegreesCelsius = struct\(Float\)/);
assert.match(JSON.stringify(result), /unit = °C/);
