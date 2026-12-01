import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {check} from '../packages/dari-core/src/compiler.ts';
import {resolve} from './support.ts';
import {sqlite} from '../packages/dari/src/adapters/sqlite.ts';
const db=new DatabaseSync(':memory:');
db.exec("CREATE TABLE items(id TEXT,name TEXT);INSERT INTO items VALUES('a','A'),('b','B')");
const prefix='type R=Schema({id:String,name:String});data src:Table(R)=source("items");';
const compile=(body:string)=>check(prefix+'data rows=query! {'+body+'};answer tree! { Answer [Table(data=rows,spec={allow_no_data:True})]};',undefined,{allowTestSources:true});
const run=(body:string)=>resolve(compile(body),sqlite(db)).values.rows;
const input='let a=from(src);let b=from(src);';
for(const op of ['join','left_join','semi_join'])assert.deepEqual(run(input+`let result=a |> ${op}(b,a.id==b.id) |> project({id:a.id});result |> order_by(asc(result.id)) |> top(10)`),[{id:'a'},{id:'b'}]);
assert.deepEqual(run(input+'let result=a |> anti_join(b,a.id==b.id) |> project({id:a.id});result |> order_by(asc(result.id)) |> top(10)'),[]);
for(const [op,count]of [['union',2],['union_all',4],['intersect',2],['except',0]] as const)assert.equal(run(input+`let result=a |> ${op}(b);result |> order_by(asc(result.id)) |> top(10)`).length,count);
assert.deepEqual(run(input+'let c=from(src);let result=a |> join(b,concat(a.id,"")==concat(b.id,"")) |> join(c,b.id==c.id) |> project({id:a.id,name:c.name});result |> order_by(asc(result.id)) |> top(10)'),[{id:'a',name:'A'},{id:'b',name:'B'}]);
assert.deepEqual(run(input+'let c=from(src);let result=a |> left_join(b,a.id==b.id) |> join(c,unwrap_or!(b.id,"")==c.id) |> project({id:a.id,name:c.name});result |> order_by(asc(result.id)) |> top(10)'),[{id:'a',name:'A'},{id:'b',name:'B'}]);
assert.deepEqual(run(input+'let c=from(src);let d=from(src);let left=a |> join(b,a.id==b.id);let right=c |> join(d,c.id==d.id);let result=left |> left_join(right,a.id==c.id) |> project({id:a.id,name:d.name});result |> order_by(asc(result.id)) |> top(10)'),[{id:'a',name:'A'},{id:'b',name:'B'}]);
assert.equal(run(input+'let c=from(src);let result=a |> union_all(b) |> intersect(c);result |> order_by(asc(result.id)) |> top(10)').length,2);
assert.throws(()=>compile(input+'join({a,b},a.id==b.id)'),/requires a pipeline input/);
assert.throws(()=>compile(input+'a |> join({b},a.id==b.id)'),/bound right relation/);
assert.throws(()=>compile(input+'a |> project({id:a.id}) |> order_by(asc(out.id)) |> top(1)'),/Unknown binding out/);
assert.throws(()=>compile(input+'a |> join(b,a.id==b.id) |> order_by(asc(a.id)) |> top(1)'),/projected relation/);
assert.deepEqual(run(input+'let out=a |> project({id:a.id});out |> order_by(asc(out.id)) |> top(1)'),[{id:'a'}]);
db.close();console.log('Pipeline relations: all binary operators, chained joins/sets, qualified predicates, explicit output bindings and removed entries passed');

{
 const db=new DatabaseSync(':memory:');
 try {
  db.exec("CREATE TABLE nullable_items(name TEXT); INSERT INTO nullable_items VALUES ('A'),(NULL)");
  const runSet=(op:string,reverse=false)=>{
   const p=check(`data a=table([{name:"A"}]); data b:Table(Schema({name:Option(String)}))=source("nullable_items");
    data rows=query! {let x=from(a);let y=from(b);${reverse?'y':'x'} |> ${op}(${reverse?'x':'y'}).as!(r) |> order_by(asc(r.name)) |> top(10)};
    answer tree! {Answer [Table(data=rows)]};`,undefined,{allowTestSources:true});
   return {type:p.bindings.get('rows')?.type.inner?.fields?.name.kind,
    rows:resolve(p,sqlite(db)).values.rows.map((row:{name:string|null})=>row.name)};
  };
  assert.deepEqual(runSet('union_all'),{type:'option',rows:[null,'A','A']});
  assert.deepEqual(runSet('union'),{type:'option',rows:[null,'A']});
  assert.deepEqual(runSet('intersect'),{type:'scalar',rows:['A']});
  assert.deepEqual(runSet('except',true),{type:'option',rows:[null]});
 } finally {db.close();}
}
