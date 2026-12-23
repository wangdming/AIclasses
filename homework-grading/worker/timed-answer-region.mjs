import {createHash} from 'node:crypto';
import {restoreTimedPhotoAnchor} from './timed-page-orientation.mjs';
import {validAnchor} from '../server/src/answer-ink.js';

const instructions='\n作答位置 v2：每道题（含满分）用 answerRegion 对象返回实际作答位置。x、y 为左上角，w、h 为宽高，均按本图完整宽高归一化到 0 至 1，confidence 是 0 到 1 的定位置信度。只圈作答，不框题干。检查题号旁、括号外、跨栏和换行笔迹。未填写时仅定位明确的答题空格。无法可靠定位或跨图时五个值都填 0。位置不影响得分。';
export function withAnswerRegion(prompt){
  const contract=structuredClone(prompt.outputContract);
  const item=contract?.properties?.questions?.items;
  if(!item?.properties?.questionIndex||!Array.isArray(item.required)||item.properties.answerRegion)return null;
  const fields=['x','y','w','h','confidence'];
  item.properties.answerRegion={type:'object',additionalProperties:false,required:fields,
    properties:Object.fromEntries(fields.map(k=>[k,{type:'number'}]))};
  item.required.push('answerRegion');
  const text=prompt.text+instructions;
  return {text,outputContract:contract,sha256:createHash('sha256').update(text).update(JSON.stringify(contract)).digest('hex')};
}
export function takeRegion(raw,angle=0){
  if(!raw||![0,90,180,270].includes(angle))return null;
  if(Array.isArray(raw)&&raw.length!==5)return null;
  const [x,y,w,h,confidence]=Array.isArray(raw)?raw:[raw.x,raw.y,raw.w,raw.h,raw.confidence];
  if(!Number.isFinite(confidence))return null;
  const area={x,y,w,h,confidence:Number.isInteger(confidence)&&confidence>=75&&confidence<=100?
    confidence/100:confidence};
  if(area.confidence<0||area.confidence>1)return null;
  if(!validAnchor(area)||w*h>.2||w>.96||h>.55)return null;
  return restoreTimedPhotoAnchor(area,angle);
}
