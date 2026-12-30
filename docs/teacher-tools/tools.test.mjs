import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reconcile, summarize} from './tools.mjs';
test('重复、订正重交、纸本、免交', () => {
  assert.deepEqual(reconcile({roster:'a A b，c D E',ontime:'a a',late:'a b b',paper:'C',exempt:'e'}),
    {due:4,received:3,exempt:1,makeup:['B'],overlap:[],missing:['D'],completion:'75.0%'});
});
test('纸本时间不详，不推定补交', () => {
  const a = reconcile({roster:'A B C',late:'B',paper:'B'});
  assert.equal(a.completion,'33.3%');
  assert.deepEqual(a.makeup,[]); assert.deepEqual(a.overlap,['B']);
  assert.equal(reconcile({roster:'01',exempt:'01'}).completion,'—');
});
test('冲突和名单外代号先核实', () => {
  assert.throws(()=>reconcile({roster:'A',late:'a 02',exempt:'A'}),/名单外.*02.*同时免交.*A/);
  assert.throws(()=>reconcile({roster:'<b>'}),/代号/);
});
test('零分计入，待核除外，同一人同题只计一次', () => {
  assert.deepEqual(summarize({rows:'A 85 2 4\nB\t0\t02\t2\nC 待核\nD 100'}),
    {graded:3,pending:['C'],mean:'61.67',wrong:[[2,2],[4,1]]});
  assert.equal(summarize({rows:'A 待核'}).mean,'—');
  assert.equal(summarize({rows:'A 1.01\nB 1'}).mean,'1.01');
});
test('拦截重复代号、格式错误和越界分数', () => {
  for (const rows of ['A 1\na 2','A 101','A 1 -2','A -1','A','A 3.001','A 待核 1'])
    assert.throws(()=>summarize({rows}),/行/);
  assert.throws(()=>summarize({rows:'A 0',maximum:'0'}));
});
