import test from 'node:test';
import assert from 'node:assert/strict';
import {locateTimedErrors} from '../timed-mark-budget.mjs';
const simulate=async(actions,n=4)=>{
  const calls=[],accepted=new Set(),failures=[];
  await locateTimedErrors({rows:Array.from({length:n},(_,questionIndex)=>({questionIndex})),image:'fixture',pageNo:1,
    runTask:async x=>{
      assert.equal(x.focusedMaxTokens,2048);assert.equal(x.retryTruncated,false);
      calls.push(JSON.parse(x.suffix.split('<wrong_answers>')[1].split('</')[0]).map(r=>r.questionIndex));
      const action=actions.shift();
      if(!Array.isArray(action))throw typeof action==='object'?action:{finishReason:action};
      return action;
    },accept:indices=>indices.forEach(i=>accepted.add(i)),missing:r=>!accepted.has(r.questionIndex),
    reasons:()=>[],onFailure:(err,_rows,stage)=>{if(err instanceof assert.AssertionError)throw err;failures.push(stage)}});
  return {calls,failures};
};
test('只重查未定位的题；整张截断后分成两组且不再递归',async()=>{
  assert.deepEqual((await simulate([[1,3],[0]])).calls,[[0,1,2,3],[0,2]]);
  assert.deepEqual((await simulate(['length','length',[2]])).calls,[[0,1,2,3],[0,1],[2,3]]);
  assert.deepEqual((await simulate(['length',[0]],1)).calls,[[0],[0]]);
  assert.deepEqual((await simulate(['length','length'],1)).failures,['page','compact_retry']);
  assert.deepEqual((await simulate(['network'],1)).calls,[[0]]);
  assert.deepEqual((await simulate(['network'])).calls,[[0,1,2,3]]);
  assert.deepEqual((await simulate([[0,1,2,3]])).calls,[[0,1,2,3]]);
});
test('E01 定位仅缩小题集，缺终止标志也按 2048 触顶识别，单题最多精简一次',async()=>{
  const cap={code:'invalid_output',usage:{outputTokens:2048}};
  assert.deepEqual((await simulate([cap,cap],1)).failures,['page','compact_retry']);
  const full=Array.from({length:18},(_,i)=>i);
  assert.deepEqual((await simulate([cap,full.slice(0,9),full.slice(9)],18)).calls,
    [full,full.slice(0,9),full.slice(9)]);
  assert.deepEqual((await simulate([{code:'invalid_output',usage:{outputTokens:1089}},[0]],1)).failures,['page']);
});

import {markContract} from '../timed-mark-budget.mjs';
import {contractCache,runAgentTask} from '../agent-provider.mjs';
test('定位按当前请求封闭字段与题目索引，允许同题多处错，不接受额外字段、过长订正、越界和错题号',()=>{
  const validate=contractCache().compile(markContract([{questionIndex:0},{questionIndex:7}]));
  const m={questionIndex:7,x:.2,y:.3,w:.4,h:.05,confidence:.9,correctAnswer:'核对'};
  assert.ok(validate({marks:[]}));
  assert.ok(validate({marks:[m,{...m,y:.1}]}));
  for(const change of [{explanation:'说明'},{questionIndex:1},{x:12},{confidence:1.5},{correctAnswer:'字'.repeat(121)},{correctAnswer:''}]){
    assert.equal(validate({marks:[{...m,...change}]}),false);
  }
  assert.throws(()=>markContract([{questionIndex:1},{questionIndex:1}]));
});
test('同一固定协议经过请求和响应两端，截断即使恰好可解析也不能交付',async()=>{
  const check=async(content,finish_reason)=>runAgentTask({agentId:'doubao_seed_evolving',apiKey:'z'.repeat(30),
    instructions:'结构回归',structuredOutputName:'timed_answer_marks_v3',outputContract:markContract([{questionIndex:2}]),
    maxTokens:2048,fetcher:async(_url,o)=>{
      const body=JSON.parse(o.body);
      assert.equal(body.max_tokens,2048);
      assert.ok(body.response_format.json_schema.strict);
      return new Response(JSON.stringify({choices:[{message:{content},finish_reason}]}));
    }});
  assert.deepEqual((await check('{"marks":[]}','stop')).data,{marks:[]});
  for(const [s,reason] of [['{"marks":[]}','length'],['{"marks":[],"other":1}','stop'],['说明文字','stop'],['```json\n{"marks":[]}\n```','stop']])
    await assert.rejects(check(s,reason),{code:'invalid_output'});
});
