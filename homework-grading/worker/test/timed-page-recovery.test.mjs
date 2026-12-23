import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyTimedReport,recoverTimedPages,recoverableTimedOutput,truncatedTimedOutput} from '../timed-page-recovery.mjs';
import Ajv from 'ajv';
import fs from 'node:fs/promises';

const page=(sequenceNo,n)=>({sequenceNo,questions:Array.from({length:n},(_,i)=>({number:String(i+1)}))});

test('保留已有题目，只对空页依次重试，修正单页返回的印刷页号',async()=>{
  const calls=[];
  const result=await recoverTimedPages({report:{pages:[page(1,2),page(2,0),page(3,1)]},order:[1,2,3],
    recognizePage:async({sequenceNo,variant})=>{
      calls.push([sequenceNo,variant]);
      return variant==='enhanced'?page(22,3):page(22,0);
    }});
  assert.deepEqual(calls,[[2,'original'],[2,'enhanced']]);
  assert.deepEqual(result.pages.map(item=>[item.sequenceNo,item.questions.length]),[[1,2],[2,3],[3,1]]);
  assert.deepEqual(result.missing,[]);
});

test('整组空页时逐页恢复；三种输入仍无题目时保持缺失，不伪造结果',async()=>{
  const result=await recoverTimedPages({report:{pages:[],paperTitle:'—'},order:[1,2],
    recognizePage:async({sequenceNo,variant})=>({
      ...page(sequenceNo,sequenceNo===1?1:0),paperTitle:sequenceNo===1?'期中限时作业':''})});
  assert.equal(result.paperTitle,'期中限时作业');
  assert.deepEqual(result.missing,[2]);
  assert.equal(result.pages.length,1);
});

test('单页识别按顺序取得上一页结果，用于跨页大题边界',async()=>{
  const preceding=[];
  await recoverTimedPages({report:{pages:[],paperTitle:'试卷'},order:[1,2],
    recognizePage:async({sequenceNo,previousPage})=>{
      preceding.push([sequenceNo,previousPage?.questions?.[0]?.number||null]);
      return {sequenceNo,questions:[{number:sequenceNo===1?'三':'1'}]};
    }});
  assert.deepEqual(preceding,[[1,null],[2,'三']]);
});

test('整卷输出被截断时使用的空报告符合既有输出结构',async()=>{
  const contract=JSON.parse(await fs.readFile(new URL('../timed-homework-v4.schema.json',import.meta.url),'utf8'));
  const validate=new Ajv({strict:false,allowUnionTypes:true}).compile(contract);
  assert.equal(validate(emptyTimedReport()),true,JSON.stringify(validate.errors));
});

test('达到 token 上限或结束原因是 length 时识别为截断',()=>{
  assert.equal(truncatedTimedOutput({finishReason:'length',usage:{outputTokens:110}},16000),true);
  assert.equal(truncatedTimedOutput({finishReason:'stop',usage:{outputTokens:16000}},16000),true);
  assert.equal(truncatedTimedOutput({finishReason:'stop',usage:{outputTokens:700}},16000),false);
});

test('无论是否上传评分标准，结构错误都进入逐页兜底；认证和网络错误保持失败',()=>{
  assert.equal(recoverableTimedOutput({code:'invalid_output'},false),true);
  assert.equal(recoverableTimedOutput({code:'invalid_output'},true),true);
  assert.equal(recoverableTimedOutput({code:'auth'},false),false);
  assert.equal(recoverableTimedOutput({code:'network'},false),false);
});

test('上传标准的七页作业漏掉后四页时，逐页恢复并保留整卷已识别的前三页',async()=>{
  const calls=[];
  const result=await recoverTimedPages({report:{pages:[page(1,6),page(2,7),page(3,2)]},order:[1,2,3,4,5,6,7],
    recognizePage:async({sequenceNo,variant})=>{
      calls.push([sequenceNo,variant]);
      return variant==='enhanced'?page(99,sequenceNo===7?1:3):page(99,0);
    }});
  assert.deepEqual(result.missing,[]);
  assert.deepEqual(result.pages.map(item=>item.sequenceNo),[1,2,3,4,5,6,7]);
  assert.deepEqual(calls.slice(0,2),[[4,'original'],[4,'enhanced']]);
});
