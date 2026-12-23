import {isPrinted,equivalentAnswer,writtenResponse} from './timed-answer-evidence.mjs';
import {timedQuestionKey as normalize} from '../server/src/answer-ink.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {restoreTimedPhotoAnchor} from './timed-page-orientation.mjs';
import {timedNoVisibleAnswer} from '../server/src/timed-score.js';

// Only observations are passed to scoring. Never include the key or a previous grade in the visual check.
export const columnReadingHint='\n同张续写 v1（不适用于修改病句、选择题和作文）：沿答题横线读到栏外、行末下方和下一栏顶部，按题干、笔迹及新题起点区分续写与邻题。栏线不是照片边界。仅抄未划销的最终作答，划销后另写的保留，全部划销且没有改写注明“全部划销”。未看清末尾不等于漏写，不能补字或补标点。';
export const columnScoringHint=columnReadingHint+
  '\ncolumnCheck 是独立观察，结合整图核实，不能作为评分标准。complete 为有效转录，cancelled 为全部划销且无改写，blank 为空白，uncertain 为证据不足。整段划销无改写且整图确认才按未作答计零。uncertain 或两次识别冲突时标待核，不以看不清当未写。'+
  '改写反问句核实句意、反问词和真实句末标点。仿写逐项核实题干限定的描写对象、句式和表达，题材不符不能给满分，句式正确须按细则独立判断可得分，权重不明标待核。劝说等情境题分别核实称呼、对象与语气。不要自定固定扣分。依据说明实际证据，不写内部字段。';
const edge=/截断|裁[切剪]|切断|照片外|图像外|超出(?:横线|页面|栏|边)|(?:末尾|句末|行尾|后半段|边缘).{0,20}(?:不清|潦草|模糊|未能|难以|无法|看不|遮挡)|(?:无法|难以|看不).{0,12}(?:末尾|句末|行尾)/;
const cancelled=/划[销去掉除]|涂[去掉]|全部.{0,4}(?:涂抹|覆盖)|整[段行].{0,5}(?:划|涂)/;
const excluded=/修改(?:符号|病句|下列|下面)|语病|病句|习作|作文|写一篇|选择正确|单选|多选|哪一项|一项是|一项为|判断正误|画[“"]?[√×]|看拼音|写字词|多少元/;
const imitation=/仿写|仿照|仿造|照样子/;
const qualifies=q=>(!q.printed||writtenResponse(q))&&!q.isComposition&&!excluded.test(q.prompt||'')&&
  (q.printed?.kind==='written'||/仿写|仿照|仿造|照样子|换一种说法|增强语气|反问句|改写|写句|写话|说一说|补充|回答|劝说|劝告|说服|表达|写出|简答|概括|谈谈|理由/.test(q.prompt||'')||
    readRisk(q)&&!/A[.、．]|选项|判断题|[_＿]{2,}\s*(?:元|米|千克|分钟)/.test(q.prompt||''));
const plain=s=>String(s||'').normalize('NFKC').replace(/\s/g,'');
const empty=s=>!plain(s)||timedNoVisibleAnswer(s)||plain(s)==='无';
const blank=s=>/^(?:无|未填写|未作答|无作答|空白)?[。.]?$/.test(plain(s));
const readRisk=q=>edge.test([q.studentAnswer,q.uncertainty].join(' '))||
  cancelled.test([q.studentAnswer,q.uncertainty].join(' '))||/续写|续答|跨栏|下一?栏|下一?页/.test(q.uncertainty||'');
const upper=box=>box?.w>.13&&box.panel>0&&box.y<.36;
const lower=box=>box?.w>.13&&box.y>.58&&box.x+box.w<.82;
export function columnTargets(page,alignment){
  const targets=[];
  for(const [questionIndex,q] of page.questions.entries()){
    if(!q.number||!qualifies(q))continue;
    const projected=alignment?.answerZones?.[normalize(q.number)];
    const boxes=projected?.some(b=>b.partial)?null:projected;
    // A verified printed space in a different panel warrants a check even if the initial reading says blank.
    const regions=/^verified_(?:orb|spread)(?:_|$)/.test(alignment?.method)&&boxes?.length>1&&boxes.length<=6?
      boxes.map(b=>restoreTimedPhotoAnchor(b,(360-(alignment.orientationDegrees||0))%360)):null;
    const zone=boxes?.length===1&&/^verified_(?:orb|spread)(?:_|$)/.test(alignment.method)?boxes[0]:null;
    const upright=zone&&restoreTimedPhotoAnchor(zone,(360-(alignment.orientationDegrees||0))%360);
    const nearTop=upper(upright),nearBottom=lower(upright);
    const templateRisk=q.printed?.kind==='written'&&(q.printed.crossColumn||isPrinted(q,q.studentAnswer)||
      !zone||empty(q.studentAnswer)||/折行|换行|涂改|涂销|改写|栏外/.test([q.studentAnswer,q.uncertainty].join(' ')));
    if(!templateRisk&&!nearTop&&!nearBottom&&!readRisk(q)&&!(imitation.test(q.prompt)&&empty(q.studentAnswer)))continue;
    targets.push({sequenceNo:page.sequenceNo,questionIndex,number:q.number,prompt:String(q.prompt||'').slice(0,600),
      ...(regions?{regions}:{}),...(upright?{upright}:{}),example:q.printed?.example?.slice(0,400),
      risk:!!(templateRisk||nearTop||nearBottom||readRisk(q)||empty(q.studentAnswer))});
  }
  return targets;
}

// Keep the full sheet for recognition and scoring. These strips are temporary, never display pages.
export function contextRect(box,width,height){
  const {x,y,w,h}=box;
  if(![x,y,w,h].every(Number.isFinite)||w<=0||h<=0||x<0||y<0||x+w>1.00001||y+h>1.00001)return null;
  const left=Math.max(0,Math.floor((x-.055)*width));
  const top=Math.max(0,Math.floor((y-.14)*height));
  return {left,top,width:Math.min(width,Math.ceil((x+w+.112)*width))-left,
    height:Math.min(height,Math.ceil((y+h+.108)*height))-top};
}
export async function makeContext(original,rotation,plans,file){
  plans=plans.flatMap(p=>p.regions?.length?p.regions.map(upright=>({upright})):[p]);
  const {width:w,height:h}=await sharp(original).metadata();
  const [width,height]=rotation%180?[h,w]:[w,h];
  const boxes=plans.map(p=>p.upright&&contextRect(p.upright,width,height));
  // Unknown templates keep the full photo, as do isolated bottom rows without the following column.
  const strips=plans.length<=8&&boxes.every(Boolean)&&plans.every(p=>!lower(p.upright)||
    plans.some(next=>upper(next.upright)&&next.upright.panel===p.upright.panel+1));
  if(!strips){
    await sharp(original).rotate(rotation).resize({width:3600,height:3600,fit:'inside',withoutEnlargement:true})
      .jpeg({quality:95}).toFile(file);
    return false;
  }
  let top=0,maxWidth=0;
  const layers=[];
  for(const box of boxes){
    const {data,info}=await sharp(original).rotate(rotation).extract(box)
      .resize({width:1580,height:760,fit:'inside',withoutEnlargement:true})
      .png().toBuffer({resolveWithObject:true});
    layers.push({input:data,left:0,top});
    maxWidth=Math.max(maxWidth,info.width);top+=info.height+18;
  }
  await sharp({create:{width:maxWidth,height:top-18,channels:3,background:'#eeeeee'}})
    .composite(layers).jpeg({quality:96}).toFile(file);
  return true;
}

const oneOf=(...values)=>({type:'string',enum:values});
const fields={questionIndex:{type:'integer'},number:{type:'string'},
  state:oneOf('complete','cancelled','blank','uncertain'),text:{type:'string'},
  ending:oneOf('visible','unclear','none'),topic:oneOf('matches','different','unclear','na'),
  pattern:oneOf('present','absent','unclear','na'),location:{type:'string'}};
export const columnContract={type:'object',additionalProperties:false,required:['observations'],properties:{
  observations:{type:'array',items:{type:'object',additionalProperties:false,required:Object.keys(fields),properties:fields}}}};
function checkObservation(target,response){
  if(!Array.isArray(response?.observations))return null;
  const matches=response.observations.filter(o=>o?.questionIndex===target.questionIndex);
  const o=matches?.[0];
  if(matches?.length!==1||o.number!==target.number||typeof o.text!=='string'||o.text.length>1000||
    typeof o.location!=='string'||!o.location.trim()||o.location.length>120||
    ['state','ending','topic','pattern'].some(key=>!fields[key].enum.includes(o[key]))||
    o.state==='complete'&&(empty(o.text)||o.ending!=='visible')||
    ['blank','cancelled'].includes(o.state)&&(plain(o.text)||o.ending!=='none'))return null;
  return Object.fromEntries(Object.keys(fields).map(key=>[key,o[key]]));
}

export async function checkColumns({report,photos,originals,tmp,runTask}){
  const checks=[];
  for(const page of report.pages){
    const alignment=report.templateAlignment?.pages?.find(p=>p.sequenceNo===page.sequenceNo);
    const targets=columnTargets(page,alignment);
    if(!targets.length)continue;
    for(let start=0;start<targets.length;start+=4){
      const selected=targets.slice(start,start+4);
      const original=originals[photos.findIndex(p=>p.sequenceNo===page.sequenceNo)];
      const file=path.join(tmp,'column-check-'+page.sequenceNo+'.jpg');
      let response,mode='unavailable';
      try{
        const strips=await makeContext(original,alignment?.orientationDegrees||0,selected,file);
        mode=strips?'strips':'whole';
        response=await runTask({taskKey:'timed_homework_page',pageNo:page.sequenceNo,images:[file],
          focusedContract:columnContract,focusedName:'timed_column_check_v1',focusedMaxTokens:1800,maxAttempts:1,timeoutMs:45000,
          suffix:columnReadingHint+'\n本次仅按 observations 结构核对指定题，不评分。'+
            (strips?'图中从上至下为同一原图顺序放大的答题区域，灰色间隔区分各块，同一题按 blocks 数量连续排列，各块顺序与清单相同，可能包含邻题印刷字或栏外折行。':'图中为完整原图。')+
            '每题按原索引和题号返回一次。location 简述实际位置及划销、改写证据。state 取 complete（最终作答可读，含确认只写片段）、cancelled（全部划销且未重写）、blank（检查所有续写位置确实空白）、uncertain（末尾看不清、被遮挡、归属不清等）。'+
            'text 只抄实际有效笔迹和标点，空白或全部划销填空串。ending 表示末尾是否看得清，visible 不要求有标点，未写为 none，看不清为 unclear。仿写分别判断对象 topic 与指定句式 pattern，不适用填 na。材料、范例、邻题和被划掉的字不能充当答案。'+
            '\n<task_metadata>'+JSON.stringify({sequenceNo:page.sequenceNo,questions:selected.map(({questionIndex,number,prompt,example,regions})=>({questionIndex,number,prompt,blocks:regions?.length||1,printedExample:example}))})+'</task_metadata>'});
      }catch(error){
        mode='unavailable';
        console.warn('同张作答补读不可用',page.sequenceNo,
          ['network','timeout','invalid_output','rate_limit','auth'].includes(error.code)?error.code:'other');
      }
      finally{await fs.unlink(file).catch(()=>{});}
      const confirm=[];
      for(const target of selected){
        const {sequenceNo,questionIndex,number,risk}=target;
        const question=page.questions[questionIndex];
        const observation=checkObservation(target,response);
        const originalAnswer=question.studentAnswer||'';
        const compatible=observation?.state==='complete'&&!empty(originalAnswer)&&
          plain(observation.text).startsWith(plain(originalAnswer))&&plain(originalAnswer).length>=4;
        const extended=compatible&&!equivalentAnswer(observation.text,originalAnswer);
        if(extended)question.studentAnswer=observation.text;
        const record={sequenceNo,questionIndex,number,mode,risk,observation,originalAnswer,extended:!!extended};
        checks.push(record);
        if(question.printed?.kind==='written'&&observation&&observation.state!=='uncertain'&&
          (observation.state==='complete'?!equivalentAnswer(observation.text,originalAnswer)&&!extended:
            !blank(originalAnswer)&&!isPrinted(question,originalAnswer)))confirm.push({target,record});
      }
      // Confirm contradictory readings independently against the original, never the key or proposal.
      if(confirm.length){
        try{
          const local=await makeContext(original,alignment?.orientationDegrees||0,confirm.map(v=>v.target),file);
          const again=await runTask({taskKey:'timed_homework_page',pageNo:page.sequenceNo,images:[file],
            focusedContract:columnContract,focusedName:'timed_column_confirm_v2',focusedMaxTokens:2000,maxAttempts:1,timeoutMs:60000,
            suffix:columnReadingHint+'\n仅按 observations 核对所列手写内容，勿照录示例。空白为 blank，全部划掉为 cancelled，二者 text 为空、ending 为 none。看清末尾为 visible，存疑为 uncertain。'+
              JSON.stringify({sequenceNo:page.sequenceNo,view:local?'按题序排列各块，包含相邻行':'整张',questions:confirm.map(({target:t})=>({questionIndex:t.questionIndex,number:t.number,prompt:t.prompt,blocks:t.regions?.length||1,printedExample:t.example}))})});
          for(const {target,record} of confirm){
            const o=checkObservation(target,again);
            record.repeat=o;
            record.agreed=!!o&&o.state===record.observation.state&&equivalentAnswer(o.text,record.observation.text);
          }
        }catch{for(const {record} of confirm)record.confirmFailed=true;}finally{await fs.unlink(file).catch(()=>{});}
      }
    }
  }
  return checks;
}

export function protectColumnScores(scores,pages,checks){
  for(const row of scores){
    const q=pages.find(p=>p.sequenceNo===row.sequenceNo)?.questions?.[row.questionIndex];
    if(!q||row.questionNumber!==q.number||!qualifies(q)||row.isComposition||row.crossPageNeedsReview)continue;
    const check=checks.find(c=>c.sequenceNo===row.sequenceNo&&c.questionIndex===row.questionIndex&&c.number===q.number);
    const obs=check?.observation;
    const reasons=[];
    // Two reads of the same visible prefix do not establish that later ink
    // is empty. Preserve its score, and keep a possible missing suffix visible.
    if(check?.agreed&&obs?.state==='complete'&&row.awardedScore<row.maxScore&&
      plain(check.originalAnswer).includes(plain(obs.text))&&plain(obs.text)&&
      edge.test(plain(check.originalAnswer).replace(plain(obs.text),'')))
      reasons.push('两次补读只确认了可读片段，初读报告结尾另有不清笔迹');
    if((!obs&&check?.risk)||obs?.state==='uncertain'||obs?.ending==='unclear'||
      edge.test(row.basis||'')||(!obs&&edge.test(q.uncertainty||'')))reasons.push('栏边或续写内容尚未确认');
    if(!check?.resolved&&obs?.state==='complete'&&(!equivalentAnswer(obs.text,q.studentAnswer)||
      !equivalentAnswer(obs.text,row.studentAnswer)||check.extended))reasons.push('两次识别或评分采用的作答有差异');
    if(!check?.resolved&&['blank','cancelled'].includes(obs?.state)&&(!blank(q.studentAnswer)||!blank(row.studentAnswer)||
      edge.test(q.uncertainty||'')||row.awardedScore!==0))reasons.push('请确认答题区和划销后的有效作答');
    if(!obs&&cancelled.test([q.studentAnswer,q.uncertainty,row.basis].join(' '))&&row.awardedScore>0)
      reasons.push('请确认得分内容未被划销');
    if(imitation.test(q.prompt)&&(obs?.topic==='different'&&
      (obs.pattern==='present'||row.awardedScore===row.maxScore)||
      obs?.state==='complete'&&(obs.topic==='unclear'||obs.pattern==='unclear'||
        obs.pattern==='absent'&&row.awardedScore===row.maxScore)||
      /(?:题材|对象|主题|内容|题意).{0,10}(?:不符|偏离)|未围绕|没有介绍|不符合.{0,6}要求/.test(row.basis||'')&&
      (row.awardedScore===row.maxScore||/(?:使用|运用|符合|具备|包含).{0,24}句式/.test(row.basis))))
      reasons.push('请分别核对仿写对象与句式得分');
    if(/劝说|说服|劝告/.test(q.prompt)&&row.awardedScore>0&&
      /(?:缺少|缺乏|没有|未体现|无).{0,8}称呼.{0,10}(?:劝说|语气)/.test(row.basis||''))
      reasons.push('请核对称呼和劝说语气的给分依据');
    if(!reasons.length)continue;
    row.answerNeedsReview=true;row.needsReview=true;
    check&&(check.reviewReasons=[...new Set(reasons)]);
    const evidence=obs?' 补读位置：'+obs.location+
      (obs.state==='cancelled'?'（疑似全部划销）':obs.state==='blank'?'（疑似空白）':
        obs.text&&plain(obs.text)!==plain(row.studentAnswer)?'，可见「'+obs.text.slice(0,160)+'」':''):'';
    row.basis=String(row.basis||'').slice(0,1600)+' 待核：'+reasons.join('，')+'。'+evidence;
  }
}
