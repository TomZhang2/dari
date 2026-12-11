import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {check,show} from '../packages/dari-core/src/compiler.ts';
import {resolve} from './support.ts';
import {sqlite} from '../packages/dari/src/adapters/sqlite.ts';
const db=new DatabaseSync(':memory:');
let calls=0;
const host={contractId:'unwrap-test',components:[],reportStyle:'',checkFigure(){},renderFigure(){return {kind:'table' as const,content:''};},functions:{fallback:{sql:{},check(){return {kind:'scalar',name:'Int'};},run(){calls++;return 7;}}}};
try{
 for(const expr of ['request.n |> unwrap_or(fallback())']){
  const program=check(`data request:Schema({n:Option(Int)})=input();data prepared={n:${expr}};answer tree! {Answer [UseValue(ref=prepared.n)]};`,undefined,{host});
  calls=0;assert.equal(resolve(program,sqlite(db),{request:{n:42}}).answer,'*42*');assert.equal(calls,0);
  assert.equal(resolve(program,sqlite(db),{request:{n:null}}).answer,'*7*');assert.equal(calls,1);
 }
 db.exec('CREATE TABLE sample(n INTEGER);INSERT INTO sample VALUES(42)');
 const program=check('data src:Table(Schema({n:Option(Int)}))=source("sample");data rows=query_local! {from(src).as!(r) |> project({n:r.n |> unwrap_or(fallback())}).as!(result) |> order_by(desc(result.n)) |> top(10)};answer tree! {Answer [Table(data =rows)]};',undefined,{host,allowTestSources:true});
 calls=0;assert.deepEqual(resolve(program,sqlite(db)).values.rows,[{n:42}]);assert.equal(calls,0);db.exec('INSERT INTO sample VALUES(NULL)');assert.deepEqual(resolve(program,sqlite(db)).values.rows,[{n:42},{n:7}]);assert(calls>0);assert.equal(show(program.bindings.get('rows')!.type),'Table(Schema({n: Int}))');
 const mean=check(`data src:Table(Schema({n:Option(Int)}))=source("sample");
  data rows=query_local! {
   let r=from(src);
   r |> project({after:avg(r.n) |> unwrap_or(0.0),before:avg(r.n |> unwrap_or(0))})
  };answer tree! {Answer [Table(data=rows)]};`,undefined,{host,allowTestSources:true});
 assert.deepEqual(resolve(mean,sqlite(db)).values.rows,[{after:42,before:21}]);
 assert.throws(()=>check('data x=ratio(1,2) |> unwrap_or(0.0);answer tree! {Answer []};'),/Option\(T\) and T/);
 assert.throws(()=>check('data x=1 |> unwrap_or(2);answer tree! {Answer []};'),/Option\(T\) and T/);
 assert.throws(()=>check('data x=ratio(1,2) |> unwrap_or(Ratio(0.0),Ratio(1.0));answer tree! {Answer []};'),/requires one fallback/);
 assert.throws(()=>check('data x=unwrap_or(ratio(1,2),Ratio(0.0));answer tree! {Answer []};'),/Use value/);
 assert.throws(()=>check('data x=coalesce(ratio(1,2),Ratio(0.0));answer tree! {Answer []};'),/Unknown built-in/);
 for(const ref of ['42','1 + 2','ratio(1,2) |> unwrap_or(Ratio(0.0))'])assert.throws(()=>check(`answer tree! {Answer [UseValue(ref=${ref})]};`),/direct scalar reference/);
 assert.throws(()=>check('data x=42;answer tree! {Answer [Value(value=x)]};'),/Unknown component/);
 assert.throws(()=>check('data x={n:42};answer tree! {Answer [UseValue(ref=x)]};'),/logical scalar reference/);
 console.log('unwrap_or pipeline: lazy scalar and SQL fallback, nominal types, strict UseValue refs passed');
}finally{db.close();}

const logicSource = `
data request: Schema({a: Option(Bool), b: Bool}) = input();
data both = request.a && request.b;
data either = request.b || request.a;
data certain = True && False;
data negated = !request.a;
data source_rows = table([{a: request.a, b: request.b}]);
data combined = query_local! {
    let rows = from(source_rows);
    rows |> project({both: rows.a && rows.b, either: rows.b || rows.a, negated: !rows.a})
};
data kept = query_local! {
    let rows = from(combined);
    rows |> filter(rows.both |> unwrap_or(True))
};
answer tree! { Answer [UseValue(ref = both), UseValue(ref = either), UseValue(ref = negated), Table(data = combined), Table(data = kept)] };
`;
const logic = check(logicSource);
assert.equal(show(logic.bindings.get('both')!.type),'Option(Bool)');
assert.equal(show(logic.bindings.get('certain')!.type),'Bool');
assert.equal(show(logic.bindings.get('negated')!.type),'Option(Bool)');
const logicDb = new DatabaseSync(':memory:');
try {
 for (const a of [null, true, false]) {
  for (const b of [true, false]) {
   const result = resolve(logic, sqlite(logicDb), {request:{a,b}});
   const both = b ? a : false;
   const either = b ? true : a;
   assert.equal(result.values.both,both);
   assert.equal(result.values.either,either);
   const negated = a === null ? null : !a;
   assert.equal(result.values.negated,negated);
   assert.deepEqual(result.values.combined,[{both,either,negated}]);
   assert.deepEqual(result.values.kept,both===false?[]:[{both,either,negated}]);
  }
 }
} finally {logicDb.close();}
assert.throws(()=>check(logicSource.replace('rows.both |> unwrap_or(True)','rows.both')),/Predicate requires Bool; got Option\(Bool\)/);
assert.throws(()=>check(logicSource.replace('Table(data = combined), Table(data = kept)','if both ["matched"] else []')),/Predicate requires Bool; got Option\(Bool\)/);
