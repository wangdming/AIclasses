import {test} from 'node:test';
import assert from 'node:assert/strict';
import {OPS} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {redRuns,referenceInk} from '../src/timed-reference-ink.js';
const color=(r,g,b)=>[OPS.setFillRGBColor,[r,g,b]];
const text=v=>[OPS.showText,[[...v].map(unicode=>({unicode}))]];
const read=(ops,source)=>redRuns({fnArray:ops.map(o=>o[0]),argsArray:ops.map(o=>o[1])},source);
test('同页唯一红色连续片段与上下文对齐，字形操作拆开后仍完整',()=>{
 const ops=[text('题干'),[OPS.save],color(255,0,0),text('蓝'),[OPS.restore],[OPS.save],color(238,10,10),text('天'),[OPS.restore],text('续文')];
 assert.deepEqual(read(ops,'题干 蓝\n天 续文'),[{text:'蓝天',before:'题干'}]);
 for(const source of ['题干 白天 续文','蓝天 蓝天',''])assert.deepEqual(read(ops,source),[]);
});
test('无颜色证据、来源摘要不匹配时不产生提示',async()=>{
 assert.deepEqual(read([color(12,13,255),text('例')],'例'),[]);
 assert.deepEqual(await referenceInk(Buffer.from('sample'),'mismatch',''),[]);
});
