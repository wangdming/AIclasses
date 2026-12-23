import test from 'node:test';
import assert from 'node:assert/strict';
import {groupTimedTemplatePages,verifyPairedGroups,pairedLayout,pairedMissingReview} from '../../server/src/timed-grouping.js';
import {projectAnswerZones} from '../timed-answer-zones.mjs';
const pair=(templatePage,orientationDegrees=0)=>({templatePage,orientationDegrees,
  logicalPages:[2*templatePage-1,2*templatePage],status:'aligned'});
const groups=(items,n=7)=>verifyPairedGroups(groupTimedTemplatePages(items,Math.ceil(n/2)),items,n,items.length);
test('两侧页码必须连续，组内不允许缺张、重复和乱序，允许不同卷长',()=>{
  groups([1,2,3,1,2,3].map(i=>pair(i)));
  groups([pair(1),pair(2)],4);
  for(const arr of [[1,2,1,2,3],[1,3],[2,1,3],[1,2,2],[1,2,3,1]])
    assert.throws(()=>groups(arr.map(i=>pair(i))));
  assert.throws(()=>groups([pair(1),{...pair(2),logicalPages:[3,5]},pair(3)]));
  assert.throws(()=>groups([pair(1),pair(2,45),pair(3)]));
});
test('扫描方向决定缓存取图顺序，拒绝轴向不符，不改变普通卷',()=>{
  const sheet=stacked=>({pageMode:'whole-v1',viewRegions:[0,1].map(i=>stacked?
    {x:0,y:i/2,w:1,h:.5,rotation:270}:{x:i/2,y:0,w:.5,h:1,rotation:0})});
  for(const a of [0,90,180,270]){
    const page=sheet(a%180!==0),result=pairedLayout(page,pair(1,a));
    assert.deepEqual(result.viewRegions.map(r=>r.sourcePanel),[90,180].includes(a)?[1,0]:[0,1]);
    assert.ok(result.viewRegions.every(r=>r.rotation===a));
    assert.equal(pairedLayout(page,null),page);
    assert.throws(()=>pairedLayout(sheet(a%180===0),pair(1,a)));
  }
});
test('两侧用独立变换，证据不足或跨缝不产生定位',()=>{
  const area={x:.7,y:.1,w:.1,h:.03,panel:1};
  const layout={pages:[{printedPage:1,questions:[{number:'三2',areas:[area]}]}]};
  const id=[[1,0,0],[0,1,0],[0,0,1]];
  const page={printedPage:1,method:'verified_spread',sourceScale:1,templateSize:[1000,700],templateToPhoto:id,
    panelMatrices:[id,[[1,0,20],[0,1,0],[0,0,1]]],proof:[[40,.1,.92,.4],[50,.2,.9,.4]]};
  const zones=()=>projectAnswerZones(layout,page,{width:1000,height:700});
  assert.equal(Object.values(zones())[0][0].x,.72);
  area.x=.49; assert.equal(zones(),null);
  area.x=.7; page.proof[1][0]=5;assert.equal(zones(),null);
});
test('双页尾页未扫不替学生判未交，其他题分数保留',()=>{
  const report={templateAlignment:{layout:'paired_pages'},missingPrintedPages:[4]};
  const rows=[{isComposition:true,awardedScore:0},{awardedScore:0}];
  assert.equal(pairedMissingReview(report,rows).complete,false);
  assert.equal(rows[0].awardedScore,null);assert.equal(rows[0].needsReview,true);
  assert.equal(rows[1].awardedScore,0);
  assert.equal(pairedMissingReview({...report,missingPrintedPages:[]},rows),null);
});
