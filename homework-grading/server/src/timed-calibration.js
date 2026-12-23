import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {timedQuestionKey,validAnchor} from './answer-ink.js';

const fail=()=>{throw Object.assign(new Error('请核对底稿、张号、题号和作答框，避免越界或重叠'),{status:422});};
export function calibration(input,paper){
  if(!paper||input?.sha256!==paper.sha256||!Array.isArray(input.boxes)||input.boxes.length>500)fail();
  const list=[];
  for(const box of input.boxes){
    const {sheet,number,x,y,w,h}=box||{};
    if(!Number.isInteger(sheet)||sheet<1||sheet>paper.page_count||typeof number!=='string'||
      !/^[一二三四五六七八九十百0-9（）().、\s\-]{1,32}$/u.test(number)||!timedQuestionKey(number)||
      !validAnchor({x,y,w,h})||w*h<.00004||w*h>.08||w>.96||h>.55)fail();
    const other=list.filter(b=>b.sheet===sheet);
    if(other.filter(b=>timedQuestionKey(b.number)===timedQuestionKey(number)).length>=64||
      other.some(b=>Math.max(0,Math.min(x+w,b.x+b.w)-Math.max(x,b.x))*
        Math.max(0,Math.min(y+h,b.y+b.h)-Math.max(y,b.y))>.45*Math.min(w*h,b.w*b.h)))fail();
    list.push({sheet,number:number.trim(),x,y,w,h});
  }
  return list;
}
let busy=false;
export async function blankPreview(paper,page){
  if(!Number.isInteger(page)||page<1||page>paper.page_count)fail();
  if(busy)throw Object.assign(new Error('正在准备另一张底稿，请稍后再试'),{status:429});
  busy=true;
  try{
    const {stdout}=await promisify(execFile)('pdftoppm',['-singlefile','-f',String(page),'-l',String(page),
      '-scale-to','1900','-jpeg',paper.source_file],{encoding:'buffer',maxBuffer:9000000,timeout:20000});
    if(stdout[0]!==255||stdout[1]!==216)throw Error();
    return stdout;
  }catch{throw Object.assign(new Error('底稿预览失败，请重试或跳过校准'),{status:422});}
  finally{busy=false;}
}
