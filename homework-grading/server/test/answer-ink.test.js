import test from 'node:test';
import assert from 'node:assert/strict';
import {layoutInk,inkPaths,inkRed,manualGlyph,labelSvg,sheetRows,coverTotal,visibleBasis} from '../src/answer-ink.js';
const row={max_score:2,awarded_score:1,answer_region:{x:.3,y:.6,w:.08,h:.05},reference_answer:'C'};
test('已保存总分含零分时可显示，来源图片合集编号只在展示中隐藏',()=>{
  assert.equal(coverTotal(0,800,1000).text,'总分 0');
  assert.equal(coverTotal(null,800,1000),null);
  assert.equal(visibleBasis('评分标准图片合集 abcdef0123456789abcd：题 1 正确答案 A'),
    '题 1 正确答案 A');
});
test('曲线勾、带横笔的半勾和窄叉共用红色细笔，扣分不重复',()=>{
  assert.equal(inkRed,'#dc181e');
  const marks=layoutInk([2,1,0].map((awarded_score,i)=>({...row,awarded_score,
    answer_region:{...row.answer_region,y:.2+i*.2}})),1000,1600);
  assert.deepEqual(marks.map(m=>m.glyph.path),Object.values(inkPaths));
  for(const [i,kind] of ['check','partial','cross'].entries()){
    const {glyph,size}=marks[i];
    assert.equal(manualGlyph(kind,2,3,40,40).path,glyph.path);
    assert.equal(size,123);
    assert.ok(glyph.stroke*glyph.scale<9);
    assert.match(glyph.path,/C/);
  }
  assert.equal(marks[0].label,undefined);
  assert.equal(marks[1].label.font,63);
  assert.match(marks[1].glyph.path,/ M .* Q /);
  assert.match(marks[2].label.text,/-2.*参考 C/);
  const anchors=[.12,.54].map(x=>({...row.answer_region,x,correctAnswer:'C'}));
  const multi=layoutInk([{...row,answer_anchor:anchors}],1000,1600);
  assert.equal(multi.length,2);
  assert.equal(multi.filter(m=>m.label.text.startsWith('-')).length,1);
});
test('未定位、无分数、开放题不猜位置，边界旁批留在图内，安全处理文字',()=>{
  for(const extra of [{answer_region:null},{answer_region:{...row.answer_region,x:1}},
    {answer_region:{...row.answer_region,confidence:.2}},{awarded_score:null},{open_response:true}]){
    assert.deepEqual(layoutInk([{...row,...extra}],1000,1600),[]);
  }
  for(const x of [0,.95])for(const y of [0,.95]){
    const [{label}]=layoutInk([{...row,answer_region:{x,y,w:.05,h:.05},reference_answer:'<>&'}],800,600);
    assert.ok(label.x>=0&&label.y>=label.font&&label.x+label.text.length*label.font<=800&&label.y<=600);
    assert.match(labelSvg(label),/&lt;&gt;&amp;/);
  }
});

test('整张裁边与手工定位使用同一原图坐标，边缘定位可扩展视图',()=>{
  const crop={x:0,y:.25,w:1,h:.5,rotation:0};
  const a=sheetRows([row],crop,0);
  assert.equal(a.rows[0].answer_anchor[0].y,.7);
  assert.equal(row.answer_region.y,.6);
  const edge={...row,manualPlacement:true,answer_region:{x:.3,y:.09,w:.06,h:.04}};
  const b=sheetRows([edge],crop,270);
  assert.equal(b.crop.y,.09);
  assert.equal(b.crop.rotation,270);
  assert.equal(b.rows[0].answer_anchor[0].y,0);
});
test('负号紧靠扣分数字，去掉末尾零并保留百分位，满分不显示扣分',()=>{
  for(const [max_score,awarded_score,expected] of [['3.00','0.00','-3'],[2,1.5,'-0.5'],[3,2.99,'-0.01'],[2,2,'']]){
    const [mark]=layoutInk([{...row,max_score,awarded_score}],800,1200,{deductionOnly:true});
    assert.equal(mark.note,expected);
    assert.equal(mark.label?.text??'',expected);
  }
});
test('超窄图上的符号和小数扣分不越界',()=>{
  for(const [width,height] of [[90,400],[300,120],[1200,900]])for(const x of [0,.95])for(const y of [0,.95]){
    const [mark]=layoutInk([{...row,max_score:30,awarded_score:.5,answer_region:{x,y,w:.05,h:.05}}],width,height,{deductionOnly:true});
    const {size,label}=mark;
    assert.equal(label.text,'-29.5');
    for(const [n,limit] of [[mark.x,width],[mark.y,height]])assert.ok(n>=size*.56&&n+size*.56<=limit);
    assert.ok(label.x>=0&&label.x+label.text.length*label.font<=width);
    assert.ok(label.y>=label.font&&label.y+.3*label.font<=height);
  }
});

test('多空按顺序对照，跨栏仍只扣一次，未知权重、冲突、人工覆盖不拆分',async()=>{
  const {sourceRows,columnRows,layoutInk,fillMarks,inkPaths}=await import('../src/answer-ink.js');
  const rects=[0,1,2].map(i=>({x:i/3,y:0,w:1/3,h:1,rotation:0}));
  const boxes=[.1,.42,.77].map((x,i)=>({x,y:.25,w:.1,h:.05,panel:i,slot:i+1,inkPixels:120}));
  const row={question_number:'八-1',student_answer:'甲；错；错',reference_answer:'甲、乙、丙',slot_rule:'每空2分',
    max_score:6,awarded_score:2};
  const mapped=sourceRows([row],rects,{八1:boxes});
  const marks=rects.flatMap((_,i)=>layoutInk(columnRows(mapped,rects,i),900,1500,{deductionOnly:true}));
  assert.deepEqual(marks.map(m=>m.glyph.path),[inkPaths.correct,inkPaths.wrong,inkPaths.wrong]);
  assert.deepEqual(marks.map(m=>m.note),['','-4','']);
  for(const bad of [{slot_rule:''},{student_answer:'甲；乙'},{manualPlacement:true},{awarded_score:4},{needs_review:true}])
    assert.equal(fillMarks({...row,...bad},boxes),null);
  assert.equal(fillMarks({...row,awarded_score:6,student_answer:row.reference_answer},boxes).length,3);
  assert.equal(fillMarks(row,[boxes[0],{...boxes[0],slot:2},boxes[2]]),null);
});
