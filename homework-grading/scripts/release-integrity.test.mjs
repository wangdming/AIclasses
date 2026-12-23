import test from 'node:test';
import assert from 'node:assert/strict';
import {compare,scopeOf} from './release-integrity.mjs';

test('仅声明作文变更时，其他功能和共享入口变化阻止发布',()=>{
  const before={format:1,files:{'site/grading/composition.css':'a','site/grading/timed-homework.js':'a','server/src/index.js':'a'}};
  const after={format:1,files:{'site/grading/composition.css':'b','site/grading/timed-homework.js':'b','server/src/index.js':'b'}};
  const result=compare(before,after,new Set(['composition']));
  assert.deepEqual(result.unexpected.map(item=>item.scope),['shared','timed-homework']);
  assert.equal(compare(before,after,new Set(['all'])).unexpected.length,0);
});

test('未映射文件一律归共享范围，删除文件也进入差异清单',()=>{
  assert.equal(scopeOf('worker/domestic-worker.mjs'),'shared');
  const result=compare({format:1,files:{'worker/old.mjs':'a'}},{format:1,files:{}},new Set(['composition']));
  assert.deepEqual(result.unexpected.map(item=>item.kind),['removed']);
});

import {releaseManifest} from './prepare-grading-release.mjs';
test('窄包保留现网其他文件，拒绝越界、缺失、路径注入和隐式全范围',()=>{
  const a='a'.repeat(64),b='b'.repeat(64);
  const baseline={format:1,files:{'server/src/timed-score.js':a,'worker/english-homework.mjs':a}};
  const built={format:1,files:{'server/src/timed-score.js':b,'worker/english-homework.mjs':b}};
  const plan={release:'trial-01',scope:['timed-homework'],files:['server/src/timed-score.js']};
  assert.equal(releaseManifest(baseline,built,plan).files['worker/english-homework.mjs'],a);
  for(const bad of [{scope:['all']},{scope:[]},{files:[]},{files:['site/../secret']},
      {files:['worker/not-found.js']},{files:['worker/english-homework.mjs']},{release:'$(false)'}]){
    assert.throws(()=>releaseManifest(baseline,built,{...plan,...bad}));
  }
});
