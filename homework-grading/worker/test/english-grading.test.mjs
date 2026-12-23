import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import {englishTasks} from '../english-prompts.mjs';
import {gradeEnglish,englishGroups,englishWindowGroups} from '../english-grading.mjs';
import {repeatedLayout} from '../english-layout.mjs';
import {englishRubric,normalizeEnglishReport} from '../../server/src/english-grading.js';

const telemetry={span:(name,fields,run)=>run()};
const vector=n=>({rotation:0,ink:[0,1,2].map(i=>Number(n===i)),sheet:[0,1,2].map(i=>Number(n===i))});
test('重复版式不预设张数，错序、缺页、重复和无边界不能自动成组',()=>{
  assert.equal(repeatedLayout([0,1,0,1,0,1].map(vector)),2);
  assert.equal(repeatedLayout([0,1,2,0,1,2,0,1,2].map(vector)),3);
  for(const values of [[0,1,0,1,0],[0,1,1,0,0,1],[0,1,0,1,1,1],[0,0,0,0,0,0]])
    assert.equal(repeatedLayout(values.map(vector)),null);
});
test('分组按张号核对覆盖，只对无效分组重试一次',async()=>{
  let calls=0;
  const list=await englishGroups(['a','b'],[],null,async()=>({
    groups:[{pageIndices:++calls===1?[1,1]:[1,2],confidence:.9}]}));
  assert.deepEqual(list[0].pageIndices,[1,2]);assert.equal(calls,2);
  await assert.rejects(englishGroups(['a','b'],[],null,async()=>({groups:[{pageIndices:[1],confidence:1}]})),/未分组/);
});
test('四类任务强制封闭结构，不允许缺字段、解释和错误类型',()=>{
  const ajv=new Ajv({strict:false});
  for(const task of Object.values(englishTasks)){
    const validate=ajv.compile(task.outputContract);
    assert.equal(validate({}),false);assert.equal(validate({reason:'ok'}),false);
  }
  const check=ajv.compile(englishTasks.english_sheet_read.outputContract);
  const item={number:'1',answer:'B',state:'answered',region:{x:.1,y:.2,w:.1,h:.1,confidence:.9}};
  assert.ok(check({unreadable:false,answers:[item]}));
  for(const change of [{number:1},{extra:true},{region:null},{state:'sure'}])
    assert.ok(!check({unreadable:false,answers:[{...item,...change}]}));
});
test('合成同版结构覆盖三个整张、两张标准、预填项、多空、听力、末张写作',async()=>{
  const ranges=[[1,5,5],[6,10,5],[11,15,10],[16,20,10],[21,25,5],[26,35,10],[36,52,20],
    [53,57,5],[58,64,12],[65,72,8],[73,76,4]];
  const sections=ranges.map(([start,end,total])=>({total,title:'练习',items:Array.from({length:end-start+1},(_,i)=>{
    const n=start+i,slots=[36,39,40].includes(n)?2:1;
    const kind=n===61?'example':start===36?'fill':start===58?'order':'choice';
    return {number:String(n),sheet:n<=44?1:2,kind,stem:'part '+n,slots,
      answer:kind==='fill'?slots===2?'x | y':'z':kind==='choice'?'A':'3',clear:true,maxScore:kind==='example'?0:null};
  })}));
  const answers=sections.flatMap(s=>s.items).map(({number,answer,clear})=>({number,answer,clear}));
  const references=[answers.slice(0,44),answers.slice(44)].map((answers,i)=>({mime_type:'image/jpeg',
    sha256:String(i).repeat(64),extracted_text:JSON.stringify({answers,notes:'test'})}));
  sections.push({title:'短文',criteria:'test',total:6,items:[{number:'写作',kind:'writing',slots:1,sheet:3,
    stem:'Write about a toy',maxScore:6,clear:false,answer:''}]});
  const raw={title:'paper',sheets:3,fullScore:100,sections};
  const rubric=englishRubric(raw,references);
  assert.equal(rubric.questions.length,77);
  assert.equal(rubric.questions[35].adjustedMaxScore,2);assert.equal(rubric.questions[60].adjustedMaxScore,0);
  const reads=[],scores=[];
  const report=await gradeEnglish({job:{canonicalRubric:rubric,photos:[{},{},{}]},files:['a','b','c'],telemetry,
    runTask:async({taskKey,suffix})=>{
      const {rows}=JSON.parse(suffix);
      if(taskKey==='english_sheet_read'){
        assert.ok(rows.every(q=>!('referenceAnswer' in q)&&!('answer' in q)));
        reads.push(rows.map(q=>q.number));
        return {unreadable:false,answers:rows.filter(q=>q.number!=='1'||reads.length>1).map(q=>({
          number:q.number,state:'answered',answer:q.number==='写作'?'Toy':q.number==='1'?'B':answers[Number(q.number)-1].answer,
          region:{x:.1,y:.01*Number(q.number||0)||.1,w:.02,h:.01,confidence:.9}}))};
      }
      assert.equal(rows[0].criteria,'test');
      scores.push(rows);
      return {scores:[{number:'写作',answer:'Toy',awardedScore:scores.length===1?7:3,maxScore:6,basis:'短文未完成',review:false}]};
    }});
  assert.deepEqual(reads[1],['1']);assert.equal(scores.length,2);
  const {items,summary}=normalizeEnglishReport(report,rubric,[1,2,3].map(()=>({groupNo:1})),1);
  assert.equal(items.length,76);assert.equal(items[0].awardedScore,0);assert.equal(items.at(-1).awardedScore,3);
  assert.equal(items.at(-1).referenceAnswer,'');assert.equal(items.at(-1).needsReview,true);
  assert.equal(summary.provisionalScore,96);assert.equal(summary.awardedScore,null);
  assert.deepEqual(report.pages.map(p=>p.questions.length),[44,31,1]);
});

test('超出整批缓存预算时逐窗释放，重叠张只计一次',async()=>{
  const released=[];
  const groups=await englishWindowGroups(25,(start,count)=>{
    assert.equal(released.length,start?1:0);
    return {images:Array.from({length:count},(_,i)=>start+i),release:()=>released.push(start)};
  },async({images})=>({groups:images.map((_,i)=>({pageIndices:[i+1],confidence:.95}))}));
  assert.deepEqual(released,[0,16]);
  assert.deepEqual(groups.flatMap(g=>g.pageIndices),Array.from({length:25},(_,i)=>i+1));
});
