import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {lineSampleSql} from '../packages/dari-model/src/line-sample.ts';

const db=new DatabaseSync(':memory:');
try{
 db.exec(`CREATE TABLE samples(series INT, tick INT, "_dari_sample_rank" INT);
 WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<121)
 INSERT INTO samples SELECT column1,i,i FROM (VALUES(1),(2),(3)) CROSS JOIN n WHERE column1!=2 OR i%3=0`);
 const columns=['series','tick','_dari_sample_rank'];
 const sql=lineSampleSql('SELECT * FROM samples WHERE series >= ?',columns,{x:'tick',series:'series',points:60,maxSeries:3});
 const rows=db.prepare(sql).all(1);
 for(const [series,count,first,last] of [[1,60,1,121],[2,40,3,120],[3,60,1,121]]){
  const group=rows.filter(row=>row.series===series);
  assert.equal(group.length,count);
  assert.equal(group[0].tick,first);
  assert.equal(group.at(-1)?.tick,last);
  assert.deepEqual(group.map(row=>row._dari_sample_rank),group.map(row=>row.tick));
 }
 assert.deepEqual(db.prepare(sql).all(4),[]);
}finally{db.close();}
