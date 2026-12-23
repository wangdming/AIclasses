import test from 'node:test';
import assert from 'node:assert/strict';
import {parseTesseractTsv,recognizeTimedOcr} from '../timed-ocr.mjs';

const tsv='level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n'+
  '5\t1\t1\t1\t1\t1\t10\t20\t20\t10\t87.5\t25\n';
const base={x:.2,y:.3,w:.4,h:.5};

test('Tesseract 候选保留工具原始分数并映射回原图归一化位置',()=>{
  const [up]=parseTesseractTsv(tsv,{orientation:'up',base,width:100,height:200,region:'region1'});
  assert.equal(up.score,87.5);
  assert.equal(up.text,'25');
  assert.equal(up.region,'region1');
  for(const [key,value] of Object.entries({x:.24,y:.35,w:.08,h:.025}))
    assert.ok(Math.abs(up.box[key]-value)<1e-9);
});

test('旋转后的候选坐标可映射回原图，且不把工具分数当准确率',()=>{
  const [right]=parseTesseractTsv(tsv,{orientation:'right',base,width:100,height:200,region:'region1'});
  assert.equal(right.orientation,'right');
  assert.ok(Math.abs(right.box.x-.24)<1e-9);
  assert.ok(Math.abs(right.box.y-.65)<1e-9);
  assert.ok(Math.abs(right.box.w-.02)<1e-9);
  assert.ok(Math.abs(right.box.h-.1)<1e-9);
  const [left]=parseTesseractTsv(tsv,{orientation:'left',base,width:100,height:200,region:'region1'});
  assert.ok(Math.abs(left.box.x-.54)<1e-9);
  assert.ok(Math.abs(left.box.y-.35)<1e-9);
});

test('不支持的平台显式报告无 OCR 后端',async()=>{
  const result=await recognizeTimedOcr('/does/not/exist',{}, {platform:'unknown'});
  assert.equal(result.toolName,'未配置');
  assert.deepEqual(result.observations,[]);
  assert.match(result.error,/没有可用/);
});
