import {timedNoVisibleAnswer,explicitEssayAbsence} from './timed-score.js';

const categories=['语言基础类','阅读类','表达类','积累与拓展类'];
const round=value=>Math.round((value+Number.EPSILON)*100)/100;

// Match the task, not the student's answer or the teacher's private review notes.
const skills=[
  [/看拼音|拼音写词/,'看拼音写词','遮住原词听写，再对照原文订正'],
  [/读音|注音|多音字/,'字音辨析','把易混读音放进词语里朗读'],
  [/错别字|字形|书写正确/,'字形辨析','给易错字组词，比较形近字的偏旁'],
  [/词语运用|选词填空|词语使用/,'词语运用','把备选词代入原句，比较词义'],
  [/修改符号|病句|语病/,'修改病句','逐句检查搭配、成分和重复用词'],
  [/仿照|仿写|照样子/,'仿写','圈出指定对象和句式，再仿写一句'],
  [/反问句|增强语气|换一种说法/,'句式转换','改写后对照原意，检查语气和标点'],
  [/说服|劝说|劝告/,'劝说表达','先称呼对方，再结合材料说明理由'],
  [/提取|档案卡|梳理/,'提取信息','圈出题目关键词，回原文逐项找依据'],
  [/说明方法|一系列数字|列数字/,'说明方法','找出说明方法，再说清突出了什么特点'],
  [/主要意思|概括|主要内容/,'概括要点','给每段标出关键词，再合并相近要点'],
  [/路线|示意图|导览图/,'读图','在图上标出起点和终点，再逐段核对'],
  [/门票|票价/,'票价信息应用','先核对年龄和日期，再按人数算票价'],
  [/判断.{0,10}正误|对的画/,'正误判断','把每条说法与原文逐一对照'],
  [/诗句|古诗|默写/,'诗文积累','背诵后默写，逐字对照原句']
];
const general=new Map([
  ['语言基础类',['字词句','订正错题，再给易错词造句']],
  ['阅读类',['阅读理解','圈出题干关键词，回原文找依据']],
  ['表达类',['语言表达','按题目要求逐项检查并改写答案']],
  ['积累与拓展类',['知识积累','整理易混知识点，隔天自测']]
]);
function skill(row){
  const prompt=String(row.prompt||'').slice(0,160);
  const match=skills.find(([pattern])=>pattern.test(prompt));
  const [name,practice]=match?match.slice(1):general.get(row.category)||['本题','对照答案找出漏项，再独立重做'];
  return {name,practice};
}

// Neither a 0 nor a positive machine score proves whether an essay was submitted.
function hasEssay(row){
  const answer=typeof row.studentAnswer==='string'?row.studentAnswer.trim():'';
  if(!answer||explicitEssayAbsence(answer)||timedNoVisibleAnswer(answer)||answer===String(row.prompt||'').trim())return false;
  if(/^(?:无|空白|未写|未提交|未提供照片|未见正文|略|无可见正文作答|无法识别|无法辨认)[。！.!]?$/.test(answer))return false;
  const description=answer.replace(/[\s（）()【】]/g,'');
  const content=description.replace(/^(?:学生)?(?:作文|习作)(?:内容|正文)?[：:]?/,'');
  if(!content||timedNoVisibleAnswer(content)||/^(?:无|略|未交|未提交|未上传|没写|未写|未提供|空白|无正文|未提供照片|未见正文)[。！.!]?$/.test(content))return false;
  if(/^(?:本页|该页|照片|图片|学生|作文|习作|答题区|卷面|试卷|仅|只).{0,40}(?:未见|未显示|未提供|未拍|未写|未提交|未作答|没有写|无可见|无学生|空白|仅有题目|只有题目).{0,24}$/.test(description)||
    /^(?:未写|没有写|未提交|未见|无|未提供|未显示|仅有|只有|仅显示|未上传|未拍摄)(?:学生)?(?:作文|习作|正文|作答|答题|照片|题目).{0,16}$/.test(description))return false;
  return /[\p{L}\p{N}]/u.test(answer);
}

function practiceForEssay(row){
  if(row.offTopic)return '写前圈出题目要求，逐段核对是否切题';
  // Only use comments anchored to actual writing, never copy them into the report.
  const feedback=(Array.isArray(row.marginalNotes)?row.marginalNotes:[])
    .filter(n=>n?.excerpt&&row.studentAnswer.includes(n.excerpt)).map(n=>n.comment).join(' ');
  if(/(?:补充|增加|缺少|加入).{0,8}(?:动作|细节|描写)/.test(feedback))return '选一个场景，补写动作和细节';
  if(/(?:注意|检查|改正).{0,8}(?:标点|错别字)/.test(feedback))return '逐句朗读作文，订正错字和标点';
  return '围绕题意，选一段补充具体细节';
}

function summarize(scored){
  const essay=scored.find(row=>row.isComposition);
  const ordinary=scored.filter(row=>!row.isComposition);
  const correct=ordinary.filter(row=>row.awardedScore===row.maxScore);
  const loss=row=>round(row.maxScore-row.awardedScore);
  const mistakes=ordinary.filter(row=>loss(row)>0).sort((a,b)=>loss(b)-loss(a));
  const focus=mistakes[0],target=focus&&skill(focus);
  const weakSkills=new Set(mistakes.map(row=>skill(row).name));
  const names=[...new Set(correct.map(row=>skill(row).name))].filter(n=>n!=='本题'&&!weakSkills.has(n)).slice(0,2);
  const best=ordinary.filter(row=>row.awardedScore>0)
    .sort((a,b)=>b.awardedScore/b.maxScore-a.awardedScore/a.maxScore)[0];
  const strong=names.length?names.join('、')+(names.length>1?'均得满分':'得满分'):
    correct.length?correct.length+'道题得满分':best?
      skill(best).name+'已得'+round(best.awardedScore)+'/'+round(best.maxScore)+'分':'暂未发现明确优势';
  const number=String(focus?.questionNumber||'');
  const label=/^[一二三四五六七八九十百0-9()（）.-]{1,9}$/.test(number)?number+' ':'';
  let strength=strong;
  let weakness=focus?label+target.name+'失'+loss(focus)+'分':'已评分题目未见失分';
  const second=!essay&&mistakes.find(row=>skill(row).name!==target.name&&skill(row).name!=='本题');
  if(second)weakness+='，'+skill(second).name+'失'+loss(second)+'分';
  let action=target?.practice||'换一道同类题，独立解答并说明理由';
  if(essay){
    const grade='作文'+round(essay.awardedScore)+'/'+round(essay.maxScore)+'分';
    if(essay.awardedScore/essay.maxScore>=.85&&!essay.offTopic){
      strength=(correct.length?strong+'，':'')+grade;
      if(!focus&&loss(essay)){
        weakness='作文还有'+loss(essay)+'分提升空间';
        action=practiceForEssay(essay);
      }
    }else{
      weakness=(focus?weakness+'，':'')+(essay.offTopic?'作文偏题':grade);
      action=(focus?action+'。':'')+practiceForEssay(essay);
    }
  }
  const sections=[['优势点',strength],['薄弱点',weakness],['改进措施',action]];
  const render=()=>sections.map(([title,body])=>title+'　'+body+'。').join('\n');
  if(second){
    const extra='。'+skill(second).practice;
    if(Array.from(render()+extra).length<=100)sections[2][1]+=extra;
  }
  if(Array.from(render()).length>100)sections[1][1]=weakness.slice(label.length);
  if(Array.from(render()).length>100)sections[2][1]=essay&&(loss(essay)||essay.offTopic)?
    practiceForEssay(essay):action;
  if(Array.from(render()).length>100)sections[0][1]=correct.length+'道题得满分';
  return render();
}

// Pure projection of the latest scores. Pending rows are not evidence of a weakness.
export function buildTimedPaperAnalysis(rows,pending=[]){
  if(!Array.isArray(rows))return null;
  if(!Array.isArray(pending))pending=[];
  const eligible=rows.filter(row=>row&&row.maxScore!==0&&(!row.isComposition||hasEssay(row)));
  const scored=eligible.filter(row=>Number.isFinite(row.maxScore)&&row.maxScore>0&&
    Number.isFinite(row.awardedScore)&&row.awardedScore>=0&&row.awardedScore<=row.maxScore&&
    !row.needsReview&&(categories.includes(row.category)||row.questionNumber)&&
    !pending.some(item=>item&&item.sequenceNo===row.sequenceNo&&(item.questionIndex!=null?
      item.questionIndex===row.questionIndex:item.questionNumber===row.questionNumber)));
  if(!scored.length)return null;
  const statistics=categories.map(category=>{
    const items=scored.filter(row=>row.category===category);
    const count=items.length,wrong=items.filter(row=>row.awardedScore<row.maxScore).length;
    const maxScore=round(items.reduce((sum,row)=>sum+row.maxScore,0));
    const awardedScore=round(items.reduce((sum,row)=>sum+row.awardedScore,0));
    const pendingCount=eligible.filter(r=>r.category===category).length-count;
    const mastery=!count?(pendingCount?'待核对':'未设题'):awardedScore/maxScore>=.85?'掌握较好':
      awardedScore/maxScore>=.6?'基本掌握':'需加强';
    return {category,count,wrong,maxScore,awardedScore,mastery,...(pendingCount?{pendingCount}:{})};
  });
  const unclassified=eligible.filter(r=>!categories.includes(r.category)).length;
  return {version:2,...(unclassified?{unclassified}:{}),text:summarize(scored),partial:eligible.length>scored.length,statistics};
}
