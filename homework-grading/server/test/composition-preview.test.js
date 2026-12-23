import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {mountCompositionImports} from '../src/composition-imports.js';
import {hasTwoLocatedCompositionNotes,hasRequiredCompositionNotes} from '../src/composition-notes.js';
import {orderCompositionNotes} from '../src/composition-note-order.js';
import {normalizeCompositionScoreMark,placeCompositionScoreMark,compositionGrade,scoreMarkSvg} from '../src/composition-score-mark.js';
import {renderCompositionMarkedImage} from '../src/composition-marked-image.js';
import {createCompositionImageCache} from '../src/composition-image-cache.js';
import {createCompositionThumbnails} from '../src/composition-thumbnail.js';

const batchId='11111111-1111-4111-8111-111111111111';
const essayId='22222222-2222-4222-8222-222222222222';
const photoA='33333333-3333-4333-8333-333333333333';
const photoB='44444444-4444-4444-8444-444444444444';
const noteId='55555555-5555-4555-8555-555555555555';
const scoreMark={page:1,x:.72,y:.16,rotation:90,titleAnchor:{x:.48,y:.19,w:.13,h:.2}};

test('隐藏分数位置必须对应第一页标题，角度与坐标须有效',()=>{
  assert.deepEqual(normalizeCompositionScoreMark(scoreMark),scoreMark);
  assert.equal(normalizeCompositionScoreMark({...scoreMark,x:1.1}),null);
  assert.equal(normalizeCompositionScoreMark({...scoreMark,page:2}),null);
  assert.equal(normalizeCompositionScoreMark({...scoreMark,rotation:270}),null);
  const sideways={page:1,x:.87,y:.66,rotation:90,titleAnchor:{x:.855,y:.337,w:.105,h:.202}};
  assert.deepEqual(normalizeCompositionScoreMark(sideways),sideways);
  assert.equal(normalizeCompositionScoreMark({...sideways,rotation:0}),null);
  assert.equal(normalizeCompositionScoreMark({...sideways,y:.075}),null);
  const upright={page:1,x:.77,y:.12,rotation:0,titleAnchor:{x:.34,y:.085,w:.23,h:.075}};
  assert.deepEqual(normalizeCompositionScoreMark(upright),upright);
  assert.equal(normalizeCompositionScoreMark({...upright,rotation:90}),null);
  const nearTop={page:1,x:.67,y:.035,rotation:0,titleAnchor:{x:.285,y:.015,w:.245,h:.052}};
  assert.deepEqual(normalizeCompositionScoreMark(nearTop),nearTop);
});

test('原图正放和侧放时分数随纸面旋转，隐藏分数不占右侧旁批序号',async()=>{
  const original=await sharp({create:{width:900,height:700,channels:3,background:'#f7f4ed'}}).png().toBuffer();
  const visible={id:noteId,note:'具体旁批',category:'亮点',anchor:{x:.2,y:.35,w:.03,h:.03},source:'ai'};
  const redBounds=async buffer=>{
    const {data,info}=await sharp(buffer).removeAlpha().raw().toBuffer({resolveWithObject:true});
    let minX=Infinity,maxX=-1,minY=Infinity,maxY=-1;
    for(let y=0;y<info.height;y++)for(let x=450;x<900;x++){
      const i=(y*info.width+x)*3;
      if(data[i]>140&&data[i]>data[i+1]*1.45&&data[i]>data[i+2]*1.45){minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}
    }
    return {width:maxX-minX+1,height:maxY-minY+1,count:Number.isFinite(minX)};
  };
  const normal=await renderCompositionMarkedImage(original,[visible,{id:'hidden',source:'score_mark',note:'34',anchor:{...scoreMark,x:.72,y:.18,rotation:0}}]);
  const sideways=await renderCompositionMarkedImage(original,[visible,{id:'hidden',source:'score_mark',note:'34',anchor:{...scoreMark,x:.72,y:.18,rotation:90}}]);
  const uprightBounds=await redBounds(normal),sidewaysBounds=await redBounds(sideways);
  assert.equal(uprightBounds.count,true);assert.equal(sidewaysBounds.count,true);
  assert.ok(uprightBounds.width>uprightBounds.height);
  assert.ok(sidewaysBounds.height>sidewaysBounds.width);
  assert.equal((await sharp(normal).metadata()).width,(await sharp(sideways).metadata()).width);
  const withoutScore=await renderCompositionMarkedImage(original,[visible]);
  assert.equal((await redBounds(withoutScore)).count,false);
});

test('侧放作文的分数避开正文，并保持在标题的纸面右上方',async()=>{
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="900" height="700"><rect width="900" height="700" fill="#f8f5ed"/><rect x="656" y="408" width="72" height="72" fill="#333"/></svg>';
  const original=await sharp(Buffer.from(svg)).png().toBuffer();
  const mark={page:1,x:.76,y:.62,rotation:90,titleAnchor:{x:.845,y:.34,w:.08,h:.21}};
  const placed=await placeCompositionScoreMark(original,31,mark);
  assert.ok(placed);
  assert.ok(placed.x>.82);
  assert.ok(placed.y>mark.titleAnchor.y+mark.titleAnchor.h);
  const black=await sharp({create:{width:900,height:700,channels:3,background:'#222'}}).png().toBuffer();
  assert.equal(await placeCompositionScoreMark(black,31,mark),null);
});

test('图片仅写等第，跨越 10 分阈值时重绘，旧作文旁批图片仍可生成',async()=>{
  assert.equal(compositionGrade(9),'良好');assert.equal(compositionGrade(10),'优秀');
  assert.match(scoreMarkSvg(10,scoreMark,900,700),/优秀/);
  assert.doesNotMatch(scoreMarkSvg(10,scoreMark,900,700),/>10</);
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'composition-score-cache-'));
  try{
    const original=await sharp({create:{width:900,height:700,channels:3,background:'#f7f4ed'}}).png().toBuffer();
    const imageFile=path.join(dir,'source.png');await fs.writeFile(imageFile,original);
    const cache=createCompositionImageCache({imageDir:dir,render:renderCompositionMarkedImage});
    const photo={id:photoA,image_file:imageFile,upload_sha256:'a'.repeat(64)};
    const visible={id:noteId,note:'具体旁批',category:'亮点',source:'ai',anchor:{x:.2,y:.35,w:.03,h:.03}};
    const hidden={id:'hidden',source:'score_mark',note:'9',anchor:{...scoreMark,x:.7,y:.2,rotation:0}};
    const before=await cache.get(photo,[visible,hidden]);
    const after=await cache.get(photo,[visible,{...hidden,note:'10'}]);
    const legacy=await cache.get(photo,[visible]);
    assert.notEqual(before,after);assert.notEqual(after,legacy);
    assert.notDeepEqual(await fs.readFile(before),await fs.readFile(after));
    assert.equal((await sharp(legacy).metadata()).format,'png');
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('旁批按页、行、行内横向位置排序，同一行的轻微纵向偏差不改变阅读顺序',()=>{
  const notes=[
    {page:1,note:'下方',anchor:{x:.1,y:.72,w:0,h:0}},
    {page:2,note:'第二页',anchor:{x:.1,y:.05,w:0,h:0}},
    {page:1,note:'第一行右',anchor:{x:.8,y:.12,w:0,h:0}},
    {page:1,note:'第一行左',anchor:{x:.1,y:.145,w:0,h:0}},
    {page:1,note:'第二行',anchor:{x:.1,y:.3,w:0,h:0}}
  ];
  assert.deepEqual(orderCompositionNotes(notes).map(note=>note.note),['第一行左','第一行右','第二行','下方','第二页']);
});

test('宽框不得将下一行旁批提前到上一行',()=>{
  const notes=[
    {page:1,note:'第三行',anchor:{x:.28,y:.13,w:.18,h:.05}},
    {page:1,note:'第二行右',anchor:{x:.50,y:.07,w:.18,h:.05}},
    {page:1,note:'第二行左宽框',anchor:{x:.09,y:.07,w:.72,h:.11}},
    {page:1,note:'标题',anchor:{x:.47,y:.01,w:.08,h:.05}}
  ];
  assert.deepEqual(orderCompositionNotes(notes).map(note=>note.note),['标题','第二行左宽框','第二行右','第三行']);
});

test('新评分旁批拒绝整行和多行坐标框',()=>{
  const notes=[
    {page:1,note:'亮点一',category:'亮点',anchor:{x:.1,y:.1,w:.08,h:.04}},
    {page:1,note:'亮点二',category:'亮点',anchor:{x:.2,y:.2,w:.08,h:.04}},
    {page:1,note:'建议一',category:'建议',anchor:{x:.3,y:.3,w:.08,h:.04}},
    {page:1,note:'建议二',category:'建议',anchor:{x:.4,y:.4,w:.08,h:.04}}
  ];
  assert.equal(hasRequiredCompositionNotes(notes,1),true);
  assert.equal(hasRequiredCompositionNotes([{...notes[0],anchor:{x:.1,y:.1,w:.72,h:.11}},...notes.slice(1)],1),false);
});

test('批量删除作文级联清理关联记录和独占照片，拒绝正在评分的记录',async()=>{
  const query=(active=false)=>(sql)=>{
    if(sql.startsWith('SELECT id FROM compositions'))return [{id:essayId}];
    if(sql.startsWith('SELECT 1 FROM composition_grading_jobs'))return active?[{id:essayId}]:[];
    if(sql.startsWith('SELECT DISTINCT p.id'))return [{id:photoA,image_file:null}];
    if(sql.startsWith('SELECT 1 FROM composition_group_photos'))return [];
    return [];
  };
  const success=await call('/api/v1/compositions/bulk-delete',{method:'POST',body:{ids:[essayId]},query:query()});
  assert.equal(success.status,200);assert.equal(success.body.deleted,1);
  assert.equal(success.calls.some(call=>call.sql.startsWith('DELETE FROM compositions')),true);
  assert.equal(success.calls.some(call=>call.sql.startsWith('DELETE FROM composition_photos')),true);
  assert.equal(success.calls.find(call=>call.sql==='COMMIT')!==undefined,true);
  const active=await call('/api/v1/compositions/bulk-delete',{method:'POST',body:{ids:[essayId]},query:query(true)});
  assert.equal(active.status,409);assert.equal(active.calls.some(call=>call.sql.startsWith('DELETE FROM compositions')),false);
});

async function call(path,{method='GET',body,query,rosterQuery}={}){
  const calls=[];
  const client={query:async(sql,args=[])=>{
    calls.push({sql,args});
    if(query)return {rows:await query(sql,args)};
    if(sql.startsWith('INSERT INTO composition_batches'))return {rows:[{id:batchId,source_kind:args[3],source_name:args[4]}]};
    return {rows:[]};
  },release(){}};
  const db={query:client.query,connect:async()=>client};
  const rosterDb={query:async(sql,args)=>({rows:rosterQuery?await rosterQuery(sql,args):[]})};
  const app=express();app.use(express.json());
  mountCompositionImports(app,{db,imageDir:'/tmp',rosterDb,rosterClassId:batchId,secret:'test-secret'});
  const server=app.listen(0);
  try{
    const response=await fetch(`http://127.0.0.1:${server.address().port}${path}`,{method,headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
    return {status:response.status,body:await response.json(),calls};
  }finally{await new Promise(resolve=>server.close(resolve));}
}

test('整批预览保留图片、分篇、旁批位置和作文评价的对应关系',async()=>{
  const result=await call(`/api/v1/composition-imports/${batchId}/preview`,{query:(sql)=>{
    if(sql.startsWith('SELECT * FROM composition_batches'))return [{id:batchId,source_kind:'pdf',source_name:'样本.pdf',status:'done'}];
    if(sql.startsWith('SELECT id,slot_no'))return [
      {id:photoA,slot_no:1,width:100,height:200,image_file:'/private/1.jpg'},
      {id:photoB,slot_no:2,width:100,height:200,image_file:'/private/2.jpg'}
    ];
    if(sql.startsWith('SELECT * FROM compositions'))return [{id:essayId,batch_id:batchId,title:'我的家人',source_photo_numbers:[1],status:'done',score:{total:32},overall_comment:'写得很具体'}];
    if(sql.startsWith('SELECT g.composition_id'))return [{composition_id:essayId,photo_id:photoA,page_order:1}];
    if(sql.startsWith('SELECT a.*'))return [{id:noteId,composition_id:essayId,photo_id:photoA,page_order:1,note:'细节生动',category:'亮点',anchor:{x:0.2,y:0.3,w:0.1,h:0.1}}];
    throw new Error(`unexpected query: ${sql}`);
  }});
  assert.equal(result.status,200);
  assert.deepEqual(result.body.summary,{photoCount:2,essayCount:1,annotationCount:1,evaluatedCount:1});
  assert.equal(result.body.cases[0].photos[0].id,photoA);
  assert.equal(result.body.cases[0].photos[0].pageOrder,1);
  assert.equal(result.body.cases[0].annotations[0].anchor.x,0.2);
  assert.equal(result.body.cases[0].score.total,32);
  assert.equal(result.body.cases[0].overallComment,'写得很具体');
  assert.equal(result.body.unassignedPhotos[0].id,photoB);
  assert.equal(JSON.stringify(result.body).includes('/private/'),false);
  assert.match(result.calls.find(call=>call.sql.startsWith('SELECT a.*')).sql,/a\.source<>'score_mark'/);
});

test('作文详情不会把隐藏分数当作普通旁批返回',async()=>{
  const result=await call(`/api/v1/compositions/${essayId}`,{query:sql=>{
    if(sql.startsWith('SELECT * FROM compositions WHERE'))return [{id:essayId,batch_id:batchId,score:{total:31}}];
    if(sql.startsWith('SELECT p.id,p.slot_no'))return [];
    if(sql.startsWith('SELECT * FROM composition_annotations'))return [];
    throw new Error(`unexpected query: ${sql}`);
  }});
  assert.equal(result.status,200);
  assert.deepEqual(result.body.annotations,[]);
  assert.match(result.calls.find(call=>call.sql.startsWith('SELECT * FROM composition_annotations')).sql,/source<>'score_mark'/);
});

test('历史机器自动通过记录展示为待教师核对，不冒充教师审定',async()=>{
  const result=await call(`/api/v1/compositions/${essayId}`,{query:sql=>{
    if(sql.startsWith('SELECT * FROM compositions'))return [{id:essayId,batch_id:batchId,
      title:'示例作文',source_photo_numbers:[1],status:'reviewed',review_source:'auto',
      reviewed_at:'2026-12-03T10:00:00Z',score:{total:30}}];
    if(sql.startsWith('SELECT p.id,p.slot_no'))return [];
    if(sql.startsWith('SELECT * FROM composition_annotations'))return [];
    return [];
  }});
  assert.equal(result.status,200);
  assert.equal(result.body.composition.status,'done');
  assert.equal(result.body.composition.reviewSource,null);
  assert.equal(result.body.composition.reviewedAt,null);
});

test('四年级作文评分、分数位置与旁批图全部校验后系统审定',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'composition-score-api-'));
  const imageFile=path.join(dir,'source.png');
  await sharp({create:{width:900,height:700,channels:3,background:'#f7f4ed'}}).png().toFile(imageFile);
  try{
  const notes=[
    {page:1,note:'描写很具体',quote:'阳光照进窗户',category:'亮点',anchor:{x:0.1,y:0.1,w:0.1,h:0.02}},
    {page:1,note:'动作很生动',quote:'跑向门口',category:'亮点',anchor:{x:0.1,y:0.3,w:0.1,h:0.02}},
    {page:1,note:'可以补充人物的动作',quote:'走进教室',category:'建议',anchor:{x:0.1,y:0.5,w:0.1,h:0.02}},
    {page:1,note:'结尾可以照应开头',quote:'回到家中',category:'建议',anchor:{x:0.1,y:0.7,w:0.1,h:0.02}}
  ];
  const result=await call(`/api/v1/composition-grading-jobs/${essayId}/result`,{method:'POST',body:{
    scores:{content:12,structure:6,language:9,handwriting:3},total:30,
    overallComment:'细节清楚，继续加油。',annotations:notes,scoreMark
  },query:(sql)=>{
    if(sql.startsWith('SELECT * FROM composition_grading_jobs'))return [{id:essayId,composition_id:essayId,status:'claimed'}];
    if(sql.startsWith('SELECT c.*,b.grade_level'))return [{id:essayId,grade_level:'四年级'}];
    if(sql.startsWith('SELECT p.id,p.image_file FROM composition_group_photos'))return [{id:photoA,image_file:imageFile}];
    return [];
  }});
  assert.equal(result.status,200);
  const update=result.calls.find(call=>call.sql.startsWith('UPDATE compositions SET status='));
  assert.match(update.sql,/review_source=CASE WHEN \$7 THEN 'system' ELSE NULL END/);
  assert.equal(update.args[6],true);
  assert.equal(update.args[3],'grade4-composition-40');
  assert.equal(update.args[4],'2026-12-01');
  assert.equal(result.calls.filter(call=>call.sql.startsWith('INSERT INTO composition_annotations')).length,5);
  const hidden=result.calls.find(call=>call.sql.includes("'score_mark')"));
  assert.equal(hidden.args[3],'30');
  assert.deepEqual(JSON.parse(hidden.args[4]),scoreMark);
  const overridden=await call(`/api/v1/composition-grading-jobs/${essayId}/result`,{method:'POST',body:{
    scores:{content:12,structure:6,language:9,handwriting:3},total:30,annotations:notes,scoreMark
  },query:(sql)=>{
    if(sql.startsWith('SELECT * FROM composition_grading_jobs'))return [{id:essayId,composition_id:essayId,status:'claimed'}];
    if(sql.startsWith('SELECT c.*,b.grade_level'))return [{id:essayId,grade_level:'四年级',teacher_score:{total:29}}];
    if(sql.startsWith('SELECT p.id,p.image_file FROM composition_group_photos'))return [{id:photoA,image_file:imageFile}];
    return [];
  }});
  assert.equal(overridden.status,200);
  const preserved=overridden.calls.find(call=>call.sql.startsWith('UPDATE compositions SET status='));
  assert.equal(preserved.args[6],false);
  assert.match(preserved.args[5],/已有教师修改/);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('没有可靠的分数位置时，保留已生成的评分与旁批',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'composition-score-no-mark-'));
  const imageFile=path.join(dir,'source.png');
  await sharp({create:{width:900,height:700,channels:3,background:'#f7f4ed'}}).png().toFile(imageFile);
  try{
  const notes=[
    {page:1,note:'亮点一',category:'亮点',anchor:{x:.1,y:.1,w:.03,h:.03}},
    {page:1,note:'亮点二',category:'亮点',anchor:{x:.2,y:.2,w:.03,h:.03}},
    {page:1,note:'建议一',category:'建议',anchor:{x:.3,y:.3,w:.03,h:.03}},
    {page:1,note:'建议二',category:'建议',anchor:{x:.4,y:.4,w:.03,h:.03}}
  ];
  const result=await call(`/api/v1/composition-grading-jobs/${essayId}/result`,{method:'POST',body:{
    scores:{content:12,structure:6,language:9,handwriting:3},total:30,annotations:notes,scoreMark:null
  },query:(sql)=>{
    if(sql.startsWith('SELECT * FROM composition_grading_jobs'))return [{id:essayId,composition_id:essayId,status:'claimed'}];
    if(sql.startsWith('SELECT c.*,b.grade_level'))return [{id:essayId,grade_level:'四年级'}];
    if(sql.startsWith('SELECT p.id,p.image_file FROM composition_group_photos'))return [{id:photoA,image_file:imageFile}];
    return [];
  }});
  assert.equal(result.status,200);
  assert.equal(result.body.scoreMarked,false);
  assert.equal(result.calls.filter(call=>call.sql.startsWith('INSERT INTO composition_annotations')).length,4);
  assert.equal(result.calls.some(call=>call.sql.includes("'score_mark')")),false);
  const update=result.calls.find(call=>call.sql.startsWith('UPDATE compositions SET status='));
  assert.equal(update.args[6],false);
  assert.match(update.args[5],/分数未能可靠定位/);
  const disabled=await call(`/api/v1/composition-grading-jobs/${essayId}/result`,{method:'POST',body:{
    scores:{content:12,structure:6,language:9,handwriting:3},total:30,annotations:notes,scoreMark:null,
    workerMeta:{scoreMarkDisabled:true}
  },query:(sql)=>{
    if(sql.startsWith('SELECT * FROM composition_grading_jobs'))return [{id:essayId,composition_id:essayId,status:'claimed'}];
    if(sql.startsWith('SELECT c.*,b.grade_level'))return [{id:essayId,grade_level:'四年级'}];
    if(sql.startsWith('SELECT p.id,p.image_file FROM composition_group_photos'))return [{id:photoA,image_file:imageFile}];
    return [];
  }});
  assert.equal(disabled.status,200);
  assert.match(disabled.calls.find(call=>call.sql.startsWith('UPDATE compositions SET status=')).args[5],/分数未能可靠定位/);
  assert.equal(disabled.calls.find(call=>call.sql.startsWith('UPDATE compositions SET status=')).args[6],false);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('不足两条或缺少可靠位置的模型旁批不能保存为自动审核结果',async()=>{
  const first={page:1,note:'描写很具体',quote:'阳光照进窗户',category:'亮点',anchor:null};
  const base={scores:{content:12,structure:6,language:9,handwriting:3},total:30,overallComment:'继续加油。'};
  const query=sql=>{
    if(sql.startsWith('SELECT * FROM composition_grading_jobs'))return [{id:essayId,composition_id:essayId,status:'claimed'}];
    if(sql.startsWith('SELECT c.*,b.grade_level'))return [{id:essayId,grade_level:'四年级'}];
    if(sql.startsWith('SELECT p.id,p.image_file FROM composition_group_photos'))return [{id:photoA}];
    return [];
  };
  for(const annotations of [[first],[first,{...first,note:'换一条评语'}]]){
    const result=await call(`/api/v1/composition-grading-jobs/${essayId}/result`,{method:'POST',body:{...base,annotations},query});
    assert.equal(result.status,422);
    assert.match(result.body.error,/2—5 条旁批/);
    assert.equal(result.calls.some(call=>call.sql.startsWith('INSERT INTO composition_annotations')),false);
    assert.equal(result.calls.some(call=>call.sql.startsWith('UPDATE compositions SET status=')),false);
  }
});

test('原图缺失时不能把作文评分和旁批标为已生成',async()=>{
  const annotations=[
    {page:1,note:'亮点一',category:'亮点',anchor:{x:.1,y:.1,w:.03,h:.03}},
    {page:1,note:'亮点二',category:'亮点',anchor:{x:.2,y:.2,w:.03,h:.03}},
    {page:1,note:'建议一',category:'建议',anchor:{x:.3,y:.3,w:.03,h:.03}},
    {page:1,note:'建议二',category:'建议',anchor:{x:.4,y:.4,w:.03,h:.03}}
  ];
  const result=await call(`/api/v1/composition-grading-jobs/${essayId}/result`,{method:'POST',body:{
    scores:{content:12,structure:6,language:9,handwriting:3},total:30,annotations
  },query:sql=>{
    if(sql.startsWith('SELECT * FROM composition_grading_jobs'))return [{id:essayId,composition_id:essayId,status:'claimed'}];
    if(sql.startsWith('SELECT c.*,b.grade_level'))return [{id:essayId,grade_level:'四年级'}];
    if(sql.startsWith('SELECT p.id,p.image_file FROM composition_group_photos'))return [{id:photoA,image_file:null}];
    return [];
  }});
  assert.equal(result.status,409);
  assert.match(result.body.error,/原图缺失/);
  assert.equal(result.calls.some(call=>call.sql.startsWith('UPDATE compositions SET status=')),false);
});

test('不清楚的字句可用两处不同图片位置，重复位置或重复评语不计数',()=>{
  const first={page:1,note:'这一处细节表达自然',quote:'',category:'亮点',anchor:{x:0.1,y:0.2,w:0.2,h:0.1}};
  const second={page:1,note:'这一处可以补充动作',quote:'',category:'建议',anchor:{x:0.1,y:0.6,w:0.2,h:0.1}};
  assert.equal(hasTwoLocatedCompositionNotes([first,second],1),true);
  assert.equal(hasTwoLocatedCompositionNotes([first,{...second,anchor:first.anchor}],1),false);
  assert.equal(hasTwoLocatedCompositionNotes([first,{...second,note:first.note}],1),false);
  assert.equal(hasTwoLocatedCompositionNotes([first,{...second,anchor:null}],1),false);
});

test('教师标注位置绑定到已有旁批，拒绝越界坐标',async()=>{
  const anchor={x:0.35,y:0.42,w:0,h:0};
  const query=(sql,args)=>{
    if(sql.startsWith('UPDATE composition_annotations SET anchor='))return [{id:noteId,composition_id:essayId,anchor:args[1]}];
    if(sql.startsWith('UPDATE compositions SET reviewed_at='))return [];
    throw new Error(`unexpected query: ${sql}`);
  };
  const valid=await call(`/api/v1/composition-annotations/${noteId}/anchor`,{method:'PATCH',body:{anchor},query});
  assert.equal(valid.status,200);
  assert.deepEqual(valid.calls[0].args[1],anchor);
  assert.equal(valid.calls[1].args[0],essayId);
  const invalid=await call(`/api/v1/composition-annotations/${noteId}/anchor`,{method:'PATCH',body:{anchor:{x:0.9,y:0.2,w:0.2,h:0}},query});
  assert.equal(invalid.status,422);
  assert.equal(invalid.calls.length,0);
});

test('教师新增作文旁批达到五条时拒绝，历史记录不被改写',async()=>{
  const result=await call(`/api/v1/compositions/${essayId}/annotations`,{method:'POST',body:{page:1,category:'建议',note:'补充动作描写'},query:sql=>{
    if(sql.startsWith('SELECT id FROM compositions'))return [{id:essayId}];
    if(sql.startsWith('SELECT photo_id FROM composition_group_photos'))return [{photo_id:photoA}];
    if(sql.startsWith('SELECT count(*)::int AS n FROM composition_annotations'))return [{n:5}];
    return [];
  }});
  assert.equal(result.status,422);
  assert.match(result.body.error,/最多 5 条/);
  assert.equal(result.calls.some(call=>call.sql.startsWith('INSERT INTO composition_annotations')),false);
});

test('PDF 批次保存来源和每页独立照片位置',async()=>{
  const fingerprints=['a'.repeat(40),'b'.repeat(40)];
  const result=await call('/api/v1/composition-imports',{method:'POST',body:{sourceKind:'pdf',sourceName:'作文.pdf',photos:fingerprints.map(fingerprint=>({fingerprint}))},rosterQuery:()=>[{class_name:'四年级一班',grade_level:'四年级'}]});
  assert.equal(result.status,201);
  const insert=result.calls.find(call=>call.sql.startsWith('INSERT INTO composition_batches'));
  assert.equal(insert.args[3],'pdf');assert.equal(insert.args[4],'作文.pdf');
  const photoInserts=result.calls.filter(call=>call.sql.startsWith('INSERT INTO composition_photos'));
  assert.deepEqual(photoInserts.map(call=>call.args[2]),[1,2]);
  assert.deepEqual(photoInserts.map(call=>call.args[3]),fingerprints);
});

test('PDF 转换后的各页图片分别落盘，数据库记录各自文件',async()=>{
  const imageDir=await fs.mkdtemp(path.join(os.tmpdir(),'composition-pages-'));
  const rows=[photoA,photoB].map((id,index)=>({id,batch_id:batchId,slot_no:index+1,source_fingerprint:index?'b'.repeat(40):'a'.repeat(40),image_file:null}));
  const client={query:async(sql,args=[])=>{
    if(sql.startsWith('SELECT status FROM composition_batches'))return {rows:[{status:'uploading'}]};
    if(sql.startsWith('SELECT * FROM composition_photos'))return {rows:[rows[args[1]-1]]};
    if(sql.startsWith('UPDATE composition_photos SET image_file=')){const row=rows.find(row=>row.id===args[0]);Object.assign(row,{image_file:args[1],image_format:args[2],width:args[3],height:args[4]});return {rows:[row]};}
    if(sql.startsWith('SELECT id,image_file FROM composition_photos'))return {rows:rows.filter(row=>row.id===args[0])};
    return {rows:[]};
  },release(){}};
  const app=express();app.use(express.json());mountCompositionImports(app,{db:{query:client.query,connect:async()=>client},imageDir,secret:'test-secret'});
  const server=app.listen(0);
  try{
    const png=await sharp({create:{width:2,height:2,channels:3,background:'#fff'}}).png().toBuffer();
    const paths=[];
    for(const row of rows){
      const form=new FormData();form.append('slotNo',String(row.slot_no));form.append('fingerprint',row.source_fingerprint);form.append('file',new Blob([png],{type:'image/png'}),'page.png');
      const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1/composition-imports/${batchId}/photos`,{method:'POST',body:form});
      assert.equal(response.status,201);
      paths.push(path.join(imageDir,`composition-${row.id}.png`));
    }
    assert.notEqual(paths[0],paths[1]);
    for(const file of paths)assert.deepEqual(await fs.readFile(file),png);
    for(const row of rows){
      const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1/composition-photos/${row.id}/thumbnail`);
      assert.equal(response.status,200);
      const image=await sharp(Buffer.from(await response.arrayBuffer())).metadata();
      assert.equal(image.format,'jpeg');assert.ok(image.width<=240&&image.height<=240);
      assert.ok((await fs.stat(path.join(imageDir,`composition-thumb-${row.id}.jpg`))).size>0);
    }
  }finally{
    await new Promise(resolve=>server.close(resolve));
    await fs.rm(imageDir,{recursive:true,force:true});
  }
});

test('旧作文按需生成缩略图，原图丢失时不返回旧缩略图',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'composition-thumbs-'));
  try{
    const file=path.join(dir,'original.png');
    await fs.writeFile(file,await sharp({create:{width:1200,height:1600,channels:3,background:'#fff'}}).png().toBuffer());
    const thumbnails=createCompositionThumbnails(dir),photo={id:photoA,image_file:file};
    const result=await thumbnails.ensure(photo),meta=await sharp(result).metadata();
    assert.ok(meta.width<=240&&meta.height<=240);
    await fs.rm(file);
    await assert.rejects(thumbnails.ensure(photo),{code:'ENOENT'});
    await thumbnails.remove(photo.id);
    await assert.rejects(fs.access(result),{code:'ENOENT'});
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
