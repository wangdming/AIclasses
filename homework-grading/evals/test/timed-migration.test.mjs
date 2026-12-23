import assert from 'node:assert/strict';
import test from 'node:test';
import {compare,runStage} from '../timed-migration.mjs';
const hash='a'.repeat(64);
const fixture=()=>({status:'ready',groups:1,items:3,full:true,source:{photos:2,order:hash,pdf:hash,blank:{sha256:hash},standards:[hash]},
  byGroup:[{no:1,rows:[[1,1,'一',5,0],[1,2,'二',6,3],[1,3,'三',2,null]]}],
  scored:2,truth:0,agreements:0,calls:{count:1,input:{known:1,unknown:0,sum:6},cached:{sum:2},output:{known:1,unknown:0,sum:4}}});
test('保留零分，未知用量不计零，机分差异与教师真值分开',()=>{
 const a=fixture(),b=fixture();b.byGroup[0].rows[0][4]=1;b.calls.output=null;
 const r=compare(a,b);assert.equal(r.comparable,2);assert.equal(r.different,1);
 assert.equal(r.before.tokens,10);assert.equal(r.after.tokens,null);assert.equal(r.after.teacherAgreement,null);
 b.byGroup[0].rows.push(b.byGroup[0].rows[0]);assert.equal(compare(a,b).comparable,1);
 b.source.order='b'.repeat(64);assert.equal(compare(a,b).comparable,null);
 b.status='failed';assert.equal(compare(a,b).after.scoredRate,null);
 b.source.pdf=null;assert.throws(()=>compare(a,b),/同源/);
 assert.throws(()=>runStage('not-known'),/未知/);
});
