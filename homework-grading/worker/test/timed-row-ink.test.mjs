import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {rotateTimedViewAnchor as rotate} from '../../server/src/answer-ink.js';
import {locateInk} from '../timed-answer-zones.mjs';

const question={number:'六-9',kind:'written',stem:'判断下列说法正误'};
const marks=[.25,.29,.33].map(y=>({x:.4,y,w:.035,h:.014,panel:1}));
function image(paths){
  return sharp(Buffer.from('<svg width="1000" height="1000" xmlns="http://www.w3.org/2000/svg"><rect width="1000" height="1000" fill="#fff"/>'+
    '<path stroke="#0020ff" stroke-width="2" fill="none" d="'+paths+'"/></svg>')).png().toBuffer();
}
const pair='M410 246l3 4 8 -11 M411 279l9 10 M420 279l-9 10';
async function run(paths,{boxes=marks,q=question,angle=0,extra={}}={}){
  const zones={六9:boxes.map(b=>({...rotate(b,(360-angle)%360)})),...extra};
  await locateInk(zones,await image(paths),angle,[q]);
  return zones.六9;
}
test('判断题仅回收同行连续勾叉，旋转后还原原图，空行不补',async()=>{
 for(const angle of [0,90,180,270]){
   const b=await run(pair,{angle});
   assert.deepEqual(b.map(r=>!!r.inkRecovery),[true,true,false]);
   assert(rotate(b[0],angle).y<.25);
 }
});
test('孤立笔画、污点、横线、邻题、校准框及非判断题都不扩框',async()=>{
 for(const [path,options] of [['M410 246l3 4 8 -11'],['M410 245h20 M410 285h20'],['M412 244l1 1 M415 286l1 1'],
  [pair,{extra:{七1:[{x:.4,y:.236,w:.036,h:.01}]}}],[pair,{boxes:marks.map(b=>({...b,calibrated:true}))}],
  [pair,{q:{...question,stem:'根据语段填词'}}],[pair,{q:{...question,continuesNextSheet:true}}]]){
   assert((await run(path,options)).every(r=>!r.inkRecovery));
 }
});
const lines=[.2,.222].map(y=>({x:.68,y,w:.22,h:.007,panel:2}));
const written={number:'六-9',kind:'written',crossColumn:true,stem:'介绍景物'};
const hand='M710 186l9 11 7 -11 M738 187v10h11v-9 M755 186l7 11';
test('同张续答只在有足够笔迹的横线扩展，保留栏号、原图坐标和行序',async()=>{
 for(const angle of [0,90,180,270]){
  const boxes=await run(hand,{q:written,boxes:lines,angle});
  assert.equal(boxes[0].inkRecovery,'continuation');
  assert.equal(boxes[0].panel,2);
  assert(!boxes[1].inkPixels);
  assert(rotate(boxes[0],angle).y<.19);
 }
});
test('横线残影、前一行、普通填空、跨张和其他题不能充当续答',async()=>{
 for(const [p,opts] of [['M690 196h200 M690 218h200'],['M710 167l9 11 7 -11 M738 167v10h11v-9'],
  [hand,{q:{...written,crossColumn:false}}],[hand,{q:{...written,continuesNextSheet:true}}],
  [hand,{extra:{七1:[{x:.7,y:.18,w:.1,h:.012}]}}]]){
   assert((await run(p,{boxes:lines,q:written,...opts})).every(r=>!r.inkRecovery));
 }
});
