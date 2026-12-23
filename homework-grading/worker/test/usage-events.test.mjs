import test from 'node:test';
import assert from 'node:assert/strict';
import {completedTokenUsage} from '../usage-events.mjs';

test('只从完成事件提取数字用量，不保存模型输出正文',()=>{
  const message={type:'item.completed',item:{text:'测试正文'}};
  assert.equal(completedTokenUsage(message),null);
  assert.deepEqual(completedTokenUsage({type:'turn.completed',usage:{input_tokens:23,cached_input_tokens:8,
    output_tokens:5,reasoning_output_tokens:2,text:'不应留存'}}),
  {inputTokens:23,cachedInputTokens:8,outputTokens:5});
});

test('缺失的 token 数保持未知，不报成零',()=>{
  assert.deepEqual(completedTokenUsage({type:'turn.completed',usage:{input_tokens:12}}),
    {inputTokens:12,cachedInputTokens:null,outputTokens:null});
});
