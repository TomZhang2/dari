import assert from 'node:assert/strict';
import {routePoints} from '../packages/dari-model/src/point-navigation.ts';
import type {SemanticGraph} from '../packages/dari-model/src/knowledge-graph.ts';

function graph(nodes:string[],edges:[string,string][]):SemanticGraph {
  return {
    datasets:Object.fromEntries(nodes.map(node=>[node,{}])),
    relations:Object.fromEntries(edges.map(([from,to],index)=>[
      'edge'+String(index).padStart(3,'0'),
      {from_dataset:'datasets/'+from,to_dataset:'datasets/'+to}
    ])),
    types:{},tools:{},items:[]
  };
}

const intermediates=Array.from({length:25},(_,index)=>'m'+index);
const parallel=graph(['start','end','isolated',...intermediates],
  intermediates.flatMap(node=>[['start',node],[node,'end']] as [string,string][]));
const routes=routePoints(parallel,{from:'datasets/start',to:'datasets/end'});
assert.equal(routes.status,'connected');
assert.equal(routes.paths.length,20);
assert.equal(routes.truncated,true);
assert.deepEqual(routes.paths.map(path=>path.nodes[1]),intermediates.slice(0,20).map(node=>'datasets/'+node));
assert.equal(routePoints(parallel,{from:'datasets/start',to:'datasets/isolated'}).status,'not_connected');

const branch=graph(['start','hub','waypoint','end'],[['start','hub'],['hub','waypoint'],['hub','end']]);
const query={from:'datasets/start',to:'datasets/end',via:['datasets/waypoint']};
assert.equal(routePoints(branch,query).status,'not_connected');
const connectedBranch=graph(['start','hub','waypoint','end'],[['start','hub'],['hub','waypoint'],['hub','end'],['waypoint','end']]);
assert.deepEqual(routePoints(connectedBranch,query).paths.map(path=>path.nodes),[
  ['datasets/start','datasets/hub','datasets/waypoint','datasets/end']
]);

const denseNodes=Array.from({length:12},(_,index)=>'n'+index);
const dense=graph([...denseNodes,'waypoint','end'],[
  ...denseNodes.flatMap((node,index)=>denseNodes.slice(index+1).map(other=>[node,other] as [string,string])),
  ['n0','waypoint'],['n0','end']
]);
const incomplete=routePoints(dense,{...query,from:'datasets/n1'});
assert.equal(incomplete.status,'search_incomplete');
assert.deepEqual(incomplete.paths,[]);
