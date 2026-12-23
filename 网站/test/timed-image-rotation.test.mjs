import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('旋转后定位红叉时坐标回到上传原图，弹窗提供四种方向操作',async()=>{
  const source=await fs.readFile(new URL('../src/grading/timed-homework.js',import.meta.url),'utf8');
  const html=await fs.readFile(new URL('../src/grading/timed-homework.html',import.meta.url),'utf8');
  const start=source.indexOf('  const originalImagePoint='),end=source.indexOf('\n  function drawModalImage()',start);
  assert.ok(start>=0&&end>start);
  const point=new Function(source.slice(start,end)+'\nreturn originalImagePoint;')();
  assert.deepEqual(point(.72,.16,90),{x:.16,y:.28});
  assert.deepEqual(point(.72,.7,180),{x:.28,y:.30000000000000004});
  assert.deepEqual(point(.24,.72,270),{x:.28,y:.24});
  for(const id of ['timed-image-left','timed-image-half','timed-image-right','timed-image-reset'])
    assert.match(html,new RegExp(`id="${id}"`));
  assert.match(source,/state\.markTarget\(point\.x,point\.y\)/);
  assert.doesNotMatch(source,/rotatedImageUrl|privateImage\(.*degrees/);
  assert.match(html,/<canvas id="timed-image-large"/);
});

test('打开后旋转只重绘本地照片，批改旁批保持正向且无需网络请求',async()=>{
  const source=await fs.readFile(new URL('../src/grading/timed-homework.js',import.meta.url),'utf8');
  const start=source.indexOf('  function drawModalImage()'),end=source.indexOf('\n  function hideDetail()',start);
  assert.ok(start>=0&&end>start);
  const calls=[],canvas={width:0,height:0,getContext:()=>({
    setTransform:(...args)=>calls.push(['scale',...args]),
    fillRect:()=>{},save:()=>{},restore:()=>{},translate:(...args)=>calls.push(['translate',...args]),
    rotate:radians=>calls.push(['rotate',radians]),
    drawImage:(...args)=>calls.push(['draw',...args])})};
  const status={textContent:''},state={modalImage:{naturalWidth:1160,naturalHeight:900},
    modalPhotoWidth:500,modalPhotoHeight:600,modalSourceUrl:'/photos/id/marked',modalRotation:0};
  const run=new Function('state','$','reportError','sizeModalImage',source.slice(start,end)+
    '\nreturn {showImageRotation,drawModalImage};')(state,id=>id==='timed-image-large'?canvas:status,()=>{},()=>{});
  run.showImageRotation(90);
  assert.equal(canvas.width,1260);
  assert.equal(canvas.height,900);
  assert.ok(calls.some(call=>call[0]==='rotate'&&call[1]===Math.PI/2));
  assert.ok(calls.some(call=>call[0]==='draw'&&call[2]===500&&call[4]===660&&call[6]===600),
    '旁批应从原图右侧裁出并在旋转后照片右侧正向绘制');
  assert.equal(state.modalRotation,90);
  assert.equal(status.textContent,'');
});

test('三类标记和扣分按旋转后画布排版，旋转矩阵不作用于笔画',async()=>{
  const ink=await import('../../homework-grading/server/src/answer-ink.js');
  const source=await fs.readFile(new URL('../src/grading/timed-homework.js',import.meta.url),'utf8');
  const body=source.slice(source.indexOf('  function drawModalImage()'),source.indexOf('  function showImageRotation('));
  assert.ok(body.indexOf('ctx.restore()')<body.indexOf('paintFeedback('));
  const anchor={x:.2,y:.35,w:.10,h:.04};
  for(const [angle,x,y] of [[0,.25,.37],[90,.63,.25],[180,.75,.63],[270,.37,.75]]){
    for(const [score,status] of [[4,'correct'],[3,'partial'],[0,'wrong']]){
      const row={page:1,question_index:5,question_number:'三-3',max_score:4,awarded_score:score};
      const moved=ink.placeRow(row,{'1-5':{target:2,questionNumber:'三-3',anchor}});
      assert.equal(moved.page,2);
      const [mark]=ink.layoutInk(ink.uprightRows([moved],angle),1000,1000,{deductionOnly:true});
      assert.equal(mark.x,x*1000);assert.equal(mark.y,y*1000);
      assert.equal(mark.glyph.path,ink.inkPaths[status]);
      assert.equal(mark.note,score===4?'':'-'+(4-score));
    }
  }
});
