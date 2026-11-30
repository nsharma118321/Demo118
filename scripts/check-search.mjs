import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import app from '../worker/index.js';
import {candidate,evaluate,scorePath,total} from '../worker/search.js';
import {researchStrategies} from '../worker/signals.js';
assert.equal(total,4*(researchStrategies.reduce((n,s)=>n*(s.variants.length+1),1)-1));
assert.equal(candidate(total-1).variants.length,researchStrategies.length);
assert.throws(()=>candidate(total));assert.deepEqual(evaluate(0),evaluate(0));
let s=scorePath([{open:1,close:1},{open:2,close:20},{open:3,close:3}],[[0,1,0]],1);
assert.equal(s.trades,1);assert.ok(s.net<0 && s.net>-.11);
const sql=new DatabaseSync(':memory:');sql.exec(readFileSync('drizzle/0001_checker.sql','utf8'));
sql.exec(readFileSync('drizzle/0004_paper.sql','utf8'));
const db={prepare(q){return {bind(...args){return {first:()=>sql.prepare(q).get(...args),all:()=>({results:sql.prepare(q).all(...args)}),run:()=>({meta:sql.prepare(q).run(...args)})}},all:()=>({results:sql.prepare(q).all()})}},batch(rows){sql.exec('BEGIN');try{rows.forEach(r=>r.run());sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}}};
async function rpc(name,args={}){
  const res=await app.fetch(new Request('https://rich.test/mcp',{method:'POST',body:JSON.stringify({id:1,method:'tools/call',params:{name,arguments:args}})}),{DB:db});
  const r=(await res.json()).result;assert.ok(!r.isError,r.content[0].text);return JSON.parse(r.content[0].text);
}
await Promise.all([rpc('advance_checker'),rpc('advance_checker')]);
assert.equal((await rpc('checker_status')).completed,32);
assert.equal((await rpc('advance_checker')).completed,64);
let d={name:'Fixture',url:'https://example.com/test',rules:'A documented strategy used only for testing idempotent storage.'};
assert.equal((await rpc('record_strategy',d)).added,true);assert.equal((await rpc('record_strategy',d)).added,false);
const status=await rpc('checker_status');assert.ok(status.leaders.length && status.discoveries.length===1);
assert.ok(status.leaders.every((x,i,a)=>!i || x.score<=a[i-1].score));
console.log('Passed search size, fills, retry, restart, source deduplication and rankings.');
