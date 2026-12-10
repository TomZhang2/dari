import {findDataset,type ModelCheckPort} from './model.ts';
import type {Type} from './compiler.ts';
import {Fault,type Node} from './syntax.ts';

export function lowerAbstractUnion(query:Node,model:ModelCheckPort,observe:(alias:string,type:Type)=>void):Node {
 const binding=query.bindings.find((entry:Node)=>model.abstractDatasetUnions?.get(entry.value.args?.[0]?.path?.[0])?.members);
 if(!binding)return query;
 const [source,...selection]=binding.value.args as Node[];
 const union=model.abstractDatasetUnions!.get(source.path[0])!;
 const fail=(node:Node,message:string):never=>{throw new Fault(message,node.at,{code:'abstract-union'});};
 if(query.bindings.length!==1||query.start.k!=='ref'||query.start.path[0]!==binding.name)
  fail(source,'An abstract dataset union must be the root of its own remote plan');
 const members=union.members!;
 const selected=selection.length?selection.map(node=>{
  const dataset=node.k==='ref'&&node.path.length===1?findDataset(model,node.path[0]):undefined;
  return members.find(member=>member.dataset===dataset?.id)??fail(node,'Select a concrete member of '+union.id);
 }):members;
 if(new Set(selected).size!==selected.length)fail(source,'Select each member of '+union.id+' at most once');
 const sources=new Map(Object.values(model.datasets).map(dataset=>[dataset.id,dataset]));
 const mappings=selected.map(member=>new Map(member.fields));
 const fieldsByName:Record<string,Type>=Object.create(null);
 for(const {name,type_name:typeName} of model.castTargets?.get(union.rowType??'')?.dimensions??[]){
  const sourceTypes=selected.map((member,index)=>sources.get(member.dataset)?.members[mappings[index].get(name)??'']?.type);
  if(!mappings.some(mapping=>mapping.has(name)))continue;
  const nameWithoutOption=typeName.replace(/^Option\((.+)\)$/,'$1');
  const declared=model.types?.[nameWithoutOption]??Object.values(model.types??{}).find(t=>
   t.modelLogical==='types/'+encodeURIComponent(nameWithoutOption));
  const observed=sourceTypes.find((type):type is Type=>!!type);
  const base=declared??(observed?.kind==='option'?observed.inner:observed)??{kind:'scalar',name:nameWithoutOption};
  const nullable=mappings.some(mapping=>!mapping.has(name))||sourceTypes.some(type=>type?.kind==='option')||
   (!observed&&typeName.startsWith('Option('));
  fieldsByName[name]=nullable?{kind:'option',inner:base}:base;
 }
 observe(binding.name,{kind:'schema',fields:fieldsByName});
 const projectionIndex=query.steps.findIndex((step:Node)=>step.name==='project');
 const projection=query.steps[projectionIndex];
 if(projection?.args.length!==1||projection.args[0].k!=='object')
  fail(projection??source,'Project a named record of '+union.id+' attributes');
 const filters:Node[]=query.steps.slice(0,projectionIndex);
 const tail:Node[]=query.steps.slice(projectionIndex+1);
 for(const step of filters){
  if(step.name!=='filter')fail(step,'Use filter before projecting '+union.id);
 }
 const composed=tail[0]?.name==='group_by'||tail[0]?.name==='filter';
 for(const step of tail){
  if(!['filter','group_by','project','order_by','top','truncate'].includes(step.name))
   fail(step,'Use projected columns for filtering, grouping or ranking '+union.id);
 }
 const fields=projection.args[0].fields.map((field:Node)=>{
  const value=field.value;
  if(value.k!=='ref'||value.path.length!==2||value.path[0]!==binding.name)
   fail(value,'Project a direct '+union.id+' attribute');
  const name=value.path[1];
  if(!mappings.some(mapping=>mapping.has(name)))
   fail(value,'Attribute '+name+' has no mapping in the selected members of '+union.id);
  return {...field,value:{...value,path:['out',name]}};
 });
 const projected={...projection,args:[{...projection.args[0],fields}]};
 const branches=selected.map((member,index)=>{
  const dataset=sources.get(member.dataset)!;
  const mapping=mappings[index];
  function lowerPredicate(node:Node):Node{
   if(node.k==='ref'&&node.path[0]===binding.name){
    const name=node.path[1],member=node.path.length===2&&mapping.get(name);
    if(!member)return fail(node,'Attribute '+name+' has no filter mapping for '+dataset.symbol);
    return {...node,path:[binding.name,member]};
   }
   if(node.k==='binary')return {...node,left:lowerPredicate(node.left),right:lowerPredicate(node.right)};
   if(node.k==='unary')return {...node,value:lowerPredicate(node.value)};
   if(node.k==='call')return {...node,args:node.args.map(lowerPredicate)};
   if(node.k==='array')return {...node,items:node.items.map(lowerPredicate)};
   return node;
  }
  const cast:Node={k:'call',name:'cast_as',args:[{...source,path:[union.rowType]}],at:source.at};
  const branchSource={...binding.value,args:[{...source,path:[dataset.symbol]}]};
  return {...query,bindings:[{...binding,value:branchSource}],steps:[...filters.map(lowerPredicate),cast,projected],
   editorBindings:undefined};
 });
 if(branches.length===1&&!composed)return {...branches[0],steps:[...branches[0].steps,...tail]};
 return {...query,bindings:[],branches,steps:tail,abstractUnion:true,...(branches.length===1?{regroup:true}:{}),editorBindings:undefined};
}
