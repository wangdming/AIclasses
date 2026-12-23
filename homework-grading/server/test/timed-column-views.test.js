import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {columnRows,layoutInk,ownerColumn,viewRects} from '../src/answer-ink.js';
import {sheetPreview,prepareColumns,rawColumn,markedColumn,saveMarkedColumns,pageRegions} from '../src/timed-column-views.js';

const rects=[0,1,2].map(i=>({x:i/3,y:0,w:1/3,h:1,rotation:0}));
const row={question_number:'三-2',max_score:3,awarded_score:1,reference_answer:'参考文字',
  answer_anchor:[{x:.47,y:.3,w:.06,h:.05},{x:.78,y:.24,w:.06,h:.06}]};
test('分栏仅按答案位置投影，跨栏符号共享一次扣分和旁批，整页无文字',()=>{
  assert.equal(columnRows([row],rects,0).length,0);
  const [main]=columnRows([row],rects,1),[other]=columnRows([row],rects,2);
  assert.ok(Math.abs(main.answer_anchor[0].x-.41)<1e-6);
  assert.equal(main.secondary,false);assert.equal(other.secondary,true);
  const ink=rows=>layoutInk(rows,1000,1500,{deductionOnly:true}).map(m=>m.note);
  assert.deepEqual(ink([main]),['-2']);assert.deepEqual(ink([other]),['']);
  assert.deepEqual(ink([row]),['-2','']);
  assert.equal(ownerColumn(rects,null),-1);
  assert.equal(columnRows([{}],rects,0).length,0);
  assert.equal(viewRects([]).length,1);
  assert.equal(pageRegions([{groupNo:1,sequenceNo:2}],{group_no:1,sequence_no:2}),null);
});
test('只缓存三栏图，修改成绩使旧图失效，旋转不额外保存',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'column-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file=dir+'/example.jpg';
  await sharp({create:{width:900,height:600,channels:3,background:'#fff'}}).jpeg().toFile(file);
  await prepareColumns(file,rects);
  await assert.rejects(rawColumn(file,rects,3),/分栏不存在/);
  await saveMarkedColumns(file,rects,[row]);
  const files=()=>fs.readdir(file+'.views');
  assert.equal((await files()).length,6);
  const first=await markedColumn(file,rects,1,[row]);
  assert.equal(first.photoWidth,300);
  assert.ok((await sharp(first.image).metadata()).width>300);
  const turn=await markedColumn(file,rects,1,[row],{viewRotation:90});
  assert.equal(turn.photoWidth,600);
  const updated=await markedColumn(file,rects,1,[{...row,awarded_score:3}]);
  assert.equal((await sharp(updated.image).metadata()).width,300);
  assert.equal((await files()).length,6);
  assert.deepEqual(await fs.readdir(dir).then(arr=>arr.sort()),['example.jpg','example.jpg.views']);
});

test('只裁掉整张上下面积较大的白边，保留顶部淡笔迹、原件和侧边，横置图等效',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'timed-preview-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  for(const turn of [0,90]){
    const file=path.join(dir,turn+'.png');
    const original=await sharp(Buffer.from('<svg width="800" height="1000"><rect width="800" height="1000" fill="white"/><rect x="0" y="300" width="800" height="400"/><rect x="20" y="101" width="30" height="2" fill="#ccc"/></svg>')).rotate(turn).png().toBuffer();
    await fs.writeFile(file,original);
    const preview=await sheetPreview(file,turn);
    assert.ok(preview.cropped);
    assert.deepEqual(await sheetPreview(file,turn),preview);
    assert.deepEqual(await fs.readFile(file),original);
    const meta=await sharp(file+'.views/'+preview.base+'.jpg').metadata();
    assert.equal(turn?meta.height:meta.width,800);
    const height=turn?meta.width:meta.height;
    assert.ok(height>=620&&height<=650);
    const top=turn?1-preview.rect.x-preview.rect.w:preview.rect.y;
    assert.ok(top>.07&&top<.1);
  }
  const file=path.join(dir,'blank.jpg');
  await sharp({create:{width:300,height:700,channels:3,background:'white'}}).jpeg().toFile(file);
  assert.equal((await sheetPreview(file)).cropped,false);
});
