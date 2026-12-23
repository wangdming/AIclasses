const uncertain=/涂改|涂掉|改写|改选|更改|改填|划掉|划去|划销|划除|划线删除|擦除|括号外|括号[左右]侧|[（(].{0,6}[）)]外|(?:^|[^A-Z])L(?![A-Z])/i;
const single=/单选|选出|选择|一项|哪项|哪一个|哪个|选项/;
const enumField=(...values)=>({type:'string',enum:values});
export const revisionContract={
  type:'object',additionalProperties:false,
  required:['questionNumber','options','inside','insideLetter','outside','location','unique','confidence'],
  properties:{
    questionNumber:{type:'string'},options:{type:'string'},
    insideLetter:enumField('A','B','C','D','none','unclear'),inside:enumField('cancelled','blank','intact','unclear'),
    outside:enumField('A','B','C','D','L','none','unclear'),
    location:enumField('left','right','above','below','other'),
    unique:{type:'boolean'},confidence:{type:'number'}
  }
};
export const revisionHint='单选先检查括号内原选项是否划销，再检查括号外四周、行尾、题号旁和折行处。记录旧选项、划销依据、改写字母形状及位置。划销的字母不计。不要把勾、选项前印刷字母、邻题笔迹视作改选。若像 L，照实写 L 形及本题实际选项，不根据正确答案猜测。';
export const editHint='修改病句逐处核对原字、圈删、增补符号与行间小字。冗余成分被圈删可表示删除，区分仅圈出供替换的字。缺主语处补入指代明确的代词也可成立。仅圈出错字而无清晰正确替换字，不计改对。不要把标准答案当作手写内容。看不清的修改点单独标待核。';
export function revisedChoiceTarget(question,standard){
  const prompt=String(question?.prompt||'');
  return !!(single.test(prompt)&&!/多选|可选多项|不定项|选择两项/.test(prompt)&&
    /^[A-D]$/i.test(String(standard?.answer||'').trim())&&standard.maxScore>0&&
    uncertain.test([question.studentAnswer,question.uncertainty].join(' ')));
}
const optionSet=value=>String(value||'').normalize('NFKC').toUpperCase().replace(/[、,，\s]/g,'');
export function revisedChoice(question,result){
  if(!question?.number||result?.questionNumber!==question.number||result.unique!==true||
    !['cancelled','blank','intact'].includes(result.inside)||
    !Number.isFinite(result.confidence)||result.confidence<.85||result.confidence>1)return null;
  const options=optionSet(result.options);
  if(!/^ABC(?:D)?$/.test(options))return null;
  const printed=String(question.prompt||'').normalize('NFKC').toUpperCase();
  const labels=[...printed.matchAll(/(?<![A-Z])([A-Z])\s*[.、:．)]/g)].map(m=>m[1]);
  if(labels.some(letter=>!options.includes(letter))||labels.length>=3&&labels.join('')!==options)return null;
  if(result.inside==='intact'){
    const v=result.insideLetter;
    const first=String(question.studentAnswer||'').trim().toUpperCase();
    return result.outside==='none'&&result.confidence>=.95&&/^[A-D]$/.test(v||'')&&options.includes(v)&&
      first===v?v:null;
  }
  if(!['left','right','above','below'].includes(result.location))return null;
  const shape=result.outside;
  if(shape==='L'){
    if(labels.join('')!==options||/(?:^|[^A-Z])L(?![A-Z])/.test(printed))return null;
    return 'C';
  }
  return typeof shape==='string'&&/^[A-D]$/.test(shape)&&options.includes(shape)?shape:null;
}
export async function reviewRevisedChoice({question,image,sequenceNo,runTask}){
  const result=await runTask({taskKey:'timed_homework_page',images:[image],pageNo:sequenceNo,
    focusedName:'timed_choice_revision_v1',focusedContract:revisionContract,focusedMaxTokens:400,
    maxAttempts:1,timeoutMs:30000,suffix:'\n只核对本张完整照片中的一道单选题，按本次专用结构输出，不评分。'+revisionHint+
      'questionNumber照抄题号；options按印刷顺序只写实际选项字母串。inside说明括号内笔迹是否被划销，insideLetter仅记录括号内唯一有效字母，空白或已完全划销为none，无法判读为unclear，outside只写紧贴括号外改写字母原形，location为方位。'+
      'unique仅在笔迹明确属于该题、没有其他有效选择时为true。confidence表示对观察结果的把握，范围0到1。'+
      '\n<question>'+JSON.stringify({number:question.number,prompt:question.prompt})+'</question>'});
  const choice=revisedChoice(question,result);
  if(choice&&result.inside==='intact')return {choice,shape:choice,inside:true};
  return {choice,shape:choice?result.outside:null};
}
export function retainChoiceReview(scores,reviews){
  for(const item of scores){
    const review=reviews.find(r=>r.source==='bracket_revision'&&r.sequenceNo===item.sequenceNo&&
      r.questionIndex===item.questionIndex&&r.questionNumber===item.questionNumber);
    if(!review||item.crossPageNeedsReview)continue;
    if(!review.choice||review.choice!==item.studentAnswer||review.shape==='L'){
      item.needsReview=true;
      item.choiceNeedsReview=true;
    }
  }
}
