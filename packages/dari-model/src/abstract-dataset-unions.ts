import {isRecord} from './host.ts';
import type {AbstractDatasetUnion} from './knowledge-graph.ts';

export function readAbstractDatasetUnions(value:unknown,hasDataset:(id:string)=>boolean):Map<string,AbstractDatasetUnion>{
  if(!Array.isArray(value))throw Error('Invalid abstract dataset unions');
  const unions=new Map<string,AbstractDatasetUnion>();
  for(const declaration of value){
    if(!isRecord(declaration)||typeof declaration.id!=='string'||!declaration.id||unions.has(declaration.id)||
       (declaration.rowType!==undefined&&(typeof declaration.rowType!=='string'||!declaration.rowType.trim()))||
       !Array.isArray(declaration.names)||!declaration.names.length||
       declaration.names.some(name=>typeof name!=='string'||!name.trim())||
       !Array.isArray(declaration.datasets)||!declaration.datasets.length||
       declaration.datasets.some(id=>typeof id!=='string'||!hasDataset(id)))throw Error('Invalid abstract dataset union declaration');
    const datasets=[...new Set<string>(declaration.datasets)];
    let members:AbstractDatasetUnion['members'];
    if(declaration.members!==undefined){
      if(!declaration.rowType||!Array.isArray(declaration.members)||declaration.members.length!==datasets.length)
        throw Error('Invalid abstract dataset union members');
      const seen=new Set<string>();
      members=declaration.members.map(member=>{
        if(!isRecord(member)||typeof member.dataset!=='string'||!datasets.includes(member.dataset)||seen.has(member.dataset)||
           !Array.isArray(member.fields)||member.fields.some(field=>!Array.isArray(field)||field.length!==2||
             typeof field[0]!=='string'||!field[0]||typeof field[1]!=='string')||
           new Set(member.fields.map(field=>field[0])).size!==member.fields.length)
          throw Error('Invalid abstract dataset union member mapping');
        seen.add(member.dataset);
        return {dataset:member.dataset,fields:member.fields};
      });
    }
    unions.set(declaration.id,{id:declaration.id,rowType:typeof declaration.rowType==='string'?declaration.rowType:undefined,names:declaration.names,datasets,members});
  }
  return unions;
}
