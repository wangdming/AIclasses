import {truncatedTimedOutput} from './timed-page-recovery.mjs';

// Bound the identity space per request, never to the paper's historical ids.
// Multiple different corrections on the same question remain legal.
export function markContract(target){
  const ids=target.map(t=>t.questionIndex);
  if(!ids.length||new Set(ids).size!==ids.length||ids.some(i=>!Number.isSafeInteger(i)||i<0))
    throw Object.assign(Error('定位题目索引无效'),{code:'invalid_output'});
  const unit={type:'number',minimum:0,maximum:1};
  const fields={questionIndex:{type:'integer',enum:ids},x:unit,y:unit,w:unit,h:unit,confidence:unit,
    correctAnswer:{type:'string',minLength:1,maxLength:120}};
  return {type:'object',additionalProperties:false,required:['marks'],properties:{
    marks:{type:'array',items:{type:'object',additionalProperties:false,required:Object.keys(fields),properties:fields}}
  }};
}

// Keep the full sheet for coordinate consistency. Only the question list shrinks.
// Normally one page attempt and one targeted repair. Split a truncated or malformed list once.
export async function locateTimedErrors({rows,image,pageNo,runTask,accept,missing,reasons,onFailure}){
  // 经验 E01 · 145 次成功请求最长 1089。截断时缩小题集，避免扩大异常输出。
  const limit=2048;
  async function attempt(target,stage){
    const focused=stage!=='page';

    const context=focused?'仅核对所列题目。上次未通过的原因如下。'+
      JSON.stringify(target.map(item=>({questionIndex:item.questionIndex,reasons:reasons(item)})))+
      '。answer_not_in_reference 须从对应参考答案或有依据的局部订正中摘录。invalid_coordinates 须用 0 到 1 的相对坐标，x+w、y+h 均不超过 1。':'';
    const payload=target.map(({questionIndex,questionId,questionNumber,studentAnswer,referenceAnswer,basis})=>
      ({questionIndex,questionId,questionNumber,studentAnswer,referenceAnswer,basis}));
    try{
      const result=await runTask({taskKey:'timed_answer_marks',images:[image],pageNo,
        focusedContract:markContract(target),focusedName:'timed_answer_marks_v3',focusedMaxTokens:limit,maxAttempts:stage==='page'?2:1,retryTruncated:false,
        suffix:'\n定位预算 v5。只输出一个含 marks 数组的对象。未找到可靠位置时返回空数组。每处固定七个字段，correctAnswer 为单行、最多120字。每处只返回一次证据充分的订正。不要循环输出相同坐标，不输出推理。照抄所给 questionIndex，不重排编号，使用整张图相对坐标，严格按约定结构返回。只列有证据的具体错处，坐标无法确认时省略，不猜位置，不重复生成解释。'+
          '同一错误不重复。坐标及置信度都用0至1的小数，最多四位小数。不得复制整段范文。'+
          (stage==='compact_retry'?'上次单题定位被截断。仅列能够准确定位的错处，correctAnswer 仅摘录必要的订正短语。无可靠坐标或摘录不能明确说明错误时返回空 marks。':'')+
          context+'\n<wrong_answers>'+JSON.stringify(payload)+'</wrong_answers>'});
      accept(result,target,stage);
      return 'ok';
    }catch(error){
      onFailure(error,target,stage);
      if(truncatedTimedOutput(error,limit))return 'truncated';
      return error.code==='invalid_output'?'invalid':'failed';
    }
  }
  if(!rows.length)return;
  const state=await attempt(rows,'page');
  if(state==='failed')return;
  const unresolved=rows.filter(missing);
  if(!unresolved.length)return;
  if(state==='truncated'||(state==='invalid'&&unresolved.length>1)){
    if(unresolved.length===1){
      // A single truncated answer (often a multi-edit question) cannot
      // be split. Permit one compact request, with the same validators.
      await attempt(unresolved,'compact_retry');return;
    }
    const mid=Math.ceil(unresolved.length/2);
    for(const part of [unresolved.slice(0,mid),unresolved.slice(mid)]){
      if(await attempt(part,'split_retry')==='failed')break;
    }
  }else await attempt(unresolved,'focused_retry');
}
