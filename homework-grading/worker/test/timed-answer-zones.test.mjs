import test from 'node:test';
import assert from 'node:assert/strict';
import {withAnswerRegion,takeRegion} from '../timed-answer-region.mjs';
import {projectAnswerZones} from '../timed-answer-zones.mjs';
import {sourceRows,columnRows,layoutInk,wholeRect,answerAnchors} from '../../server/src/answer-ink.js';

const layout={pages:[{printedPage:1,questions:[{number:'三2',areas:[{x:.7,y:.08,w:.2,h:.06,panel:2}]}]},
  {printedPage:2,questions:[{number:'五1',areas:[{x:.72,y:.81,w:.05,h:.02,panel:2}]}]}]};
const photo={width:1450,height:1026},page={method:'verified_orb_sequence',inliers:100,
  inlierRatio:.5,coverage:.5,printedPage:1,sourceScale:1,templateSize:[1450,1026],
  templateToPhoto:[[1,0,0],[0,1,0],[0,0,1]]};
const rects=[0,1,2].map(i=>({...wholeRect,x:i*.33,w:.34}));
const row={question_number:'三-2',max_score:3,awarded_score:2};
test('输出结构强制五项具名字段，不为缺少置信度的数组补默认值',()=>{
  const prompt={text:'',outputContract:{properties:{questions:{items:{properties:{questionIndex:{}},required:[]}}}}};
  const field=withAnswerRegion(prompt).outputContract.properties.questions.items.properties.answerRegion;
  assert.equal(field.type,'object');
  assert.deepEqual(field.required,['x','y','w','h','confidence']);
  const area={x:.2,y:.2,w:.04,h:.09,confidence:.9};
  assert.deepEqual(takeRegion(area),area);
  assert.equal(takeRegion([.2,.2,.04,.09]),null);
});
test('同版跨栏用第三栏答题线，外框的误定位不会导致整页和分页不一致',()=>{
  const zones=projectAnswerZones(layout,page,photo);
  const rows=sourceRows([{...row,answer_anchor:{x:.2,y:.95,w:.04,h:.02}}],rects,zones);
  assert.ok(rows[0].printedLocation);
  assert.equal(layoutInk(rows,1450,1026).length,1);
  assert.deepEqual(rects.map((_,i)=>columnRows(rows,rects,i).length),[0,0,1]);
  for(const bad of [{inliers:2},{coverage:.05},{printedPage:3},{templateSize:[100,0]}])
    assert.equal(projectAnswerZones(layout,{...page,...bad},photo),null);
  assert.equal(projectAnswerZones('unknown',page,photo),null);
  assert.equal(answerAnchors(sourceRows([row],rects,null)[0]).length,0);
});
test('坐标只做一次旋转，教师定位优先，单页越界标记回退到可见答题区',()=>{
  const areas=projectAnswerZones(layout,{...page,templateToPhoto:[[0,-1,1026],[1,0,0],[0,0,1]]},
    {width:1026,height:1450});
  assert.ok(areas['三2'][0].y>.65);
  const a={x:.15,y:.1,w:.02,h:.02};
  assert.deepEqual(answerAnchors(sourceRows([{...row,manualPlacement:true,answer_anchor:a}],rects,areas)[0]),[a]);
  const cuts=[{...wholeRect,h:.85}];
  const old={...row,answer_anchor:{...a,y:.95}};
  assert.deepEqual(answerAnchors(sourceRows([{...old,answer_region:a}],cuts)[0]),[a]);
  assert.deepEqual(answerAnchors(sourceRows([old],cuts)[0]),[]);
});
test('作文仅有题签时保留扣分和旁批，不伪画学生作答',()=>{
  const zones=projectAnswerZones(layout,{...page,printedPage:2},photo);
  const rows=sourceRows([{...row,question_number:'五-1',is_composition:true,max_score:30,awarded_score:0}],rects,zones);
  assert.equal(columnRows(rows,rects,2).length,1);
  const [mark]=layoutInk(rows,1450,1026,{deductionOnly:true});
  assert.equal(mark.glyph,null);
  assert.equal(mark.label.text,'-30');
});

import {verifyAreas,validateLayout} from '../timed-blank-layout.mjs';
import {locateInk} from '../timed-answer-zones.mjs';
import sharp from 'sharp';
const sheet={printedPage:1,columns:3,hasEssayBodySpace:false,questions:[{kind:'written',number:'六-2',column:2,
  crossColumn:true,continuesNextSheet:false,confidence:82,stem:'仿写',example:'',
  areas:[{column:2,left:380,right:600,top:860,bottom:890},{column:3,left:710,right:950,top:50,bottom:100}]}]};
const plan={printedPage:1,questionNumbers:['六2']};
test('低置信度续答经第二次独立定位，只在一致且可靠时合并。失败保留首次结果',async()=>{
  const check=async edit=>{
    const copy=structuredClone(sheet);copy.questions[0].confidence=94;edit(copy.questions[0]);
    const result=await verifyAreas(sheet,plan,'blank',async req=>{assert.deepEqual(req.images,['blank']);return copy;});
    return validateLayout(result,plan).questions[0].areas.length;
  };
  assert.equal(await check(()=>{}),2);
  for(const fn of [q=>q.areas[1].column=1,q=>q.confidence=70,q=>q.number='六3',q=>q.areas.shift(),q=>q.areas[0].top=400])
    assert.equal(await check(fn),0);
  assert.equal(await verifyAreas(sheet,plan,'blank',async()=>{throw Error('timeout');}),sheet);
});
test('多框续写按匹配框所属栏落点，蓝色差分只定位，不改分，弱噪声不落点',async()=>{
  const zones={六2:[{x:.38,y:.86,w:.22,h:.03,panel:1},{x:.71,y:.05,w:.24,h:.05,panel:2}]};
  const q={...row,question_number:'六-2'};
  const resolve=r=>sourceRows([r],rects,zones)[0];
  assert.equal(answerAnchors(resolve(q)).length,0);
  const point={x:.76,y:.06,w:.02,h:.02};
  assert.equal(resolve({...q,answer_region:point}).answer_region.panel,2);
  const image=await sharp({create:{width:600,height:400,channels:3,background:'white'}})
    .composite([{input:{create:{width:30,height:7,channels:3,background:'#1640bc'}},left:445,top:22}]).png().toBuffer();
  await locateInk(zones,image);
  assert.equal(resolve(q).answer_region.panel,2);assert.equal(resolve(q).awarded_score,2);
  assert.equal(columnRows([resolve(q)],rects,1).length,0);
});

import {applyCalibration} from '../timed-answer-zones.mjs';
import {calibration} from '../../server/src/timed-calibration.js';
test('一批底稿框按每份笔迹分别生效，错张、越界、重叠和无差分不应用',async()=>{
 const paper={sha256:'a'.repeat(64),page_count:2};
 const box={sheet:1,number:'三-2',x:.7,y:.08,w:.2,h:.06};
 const input=boxes=>calibration({boxes,sha256:paper.sha256},paper);
 for(const bad of [[box,box],[{...box,sheet:3}],[{...box,x:.99}],[{...box,number:'abc'}]])assert.throws(()=>input(bad));
 const img=sharp({create:{...photo,channels:3,background:'white'}});
 const clear=await img.clone().png().toBuffer();
 const ink=await img.clone().composite([{input:{create:{width:25,height:18,channels:3,background:'blue'}},left:1050,top:95}]).png().toBuffer();
 const apply=(image,options={})=>applyCalibration({boxes:input([box]),layout:{pages:[{...layout.pages[0],columns:3,questions:[{number:'三2',kind:'written',column:3}]}]},page,photo,image,...options});
 assert.equal((await apply(clear)).zones,null);
 assert.equal((await apply(ink,{page:{...page,inliers:2}})).zones,null);
 assert.equal((await apply(ink,{boxes:input([{...box,number:'一-1'}])})).zones,null);
 assert((await apply(ink)).zones.三2[0].inkPixels>0);
});
test('同栏多空仅保留独立复核一致的框，禁用逐空扣分，单框修改题可重读',async()=>{
 const first=structuredClone(sheet),q=first.questions[0];q.crossColumn=false;q.stem='看拼音写词语';q.areas[1].column=2;
 const next=structuredClone(first);next.questions[0].confidence=90;next.questions[0].areas[1].top=10;
 const result=validateLayout(await verifyAreas(first,plan,'blank',async()=>next),plan);
 assert.equal(result.questions[0].areas.length,1);assert(result.questions[0].areas[0].partial);
 q.kind='revision';q.areas.pop();
 const out=await verifyAreas(first,plan,'blank',async()=>({...first,questions:[{...q,confidence:92}]}));
 assert.equal(validateLayout(out,plan).questions[0].areas.length,1);
});
