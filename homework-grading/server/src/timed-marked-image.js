import sharp from 'sharp';
export {rotateTimedViewAnchor} from './answer-ink.js';
import {visibleBasis,coverTotal,uprightRows,validAnchor,scoreStatus,answerAnchors,inkCenter,layoutInk,glyphSvg,labelSvg,deduction} from './answer-ink.js';
import {canMarkTimedCorrection} from './timed-answer-corrections.js';

const escapeXml=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]));
const wrap=(text,limit=20)=>{
  const lines=[];
  for(const paragraph of String(text??'').split(/\r?\n/)){
    let line='';
    for(const char of paragraph){if(line.length>=limit){lines.push(line);line='';}line+=char;}
    lines.push(line);
  }
  return lines;
};
const scoreText=value=>Number.isInteger(value)?String(value):String(Number(value.toFixed(2)));
export const timedPhotoMarkLabel=deduction;
export function timedPhotoMarkPositions(feedback,width,height){
  return feedback.map(block=>inkCenter(block.anchor,width,height));
}
export const briefAnalysis=value=>{
  const raw=visibleBasis(value).replace(/\s+/g,' ').trim();
  const student=raw.search(/学生|原图复核|作文原图完整复核|作答(?:未|不|已)/);
  const selected=student>=0?raw.slice(student):raw.replace(/^来源文件[^：:]{0,180}[：:]/,'');
  const sentenceEnd=selected.search(/[。！？]/);
  return (sentenceEnd>=0?selected.slice(0,sentenceEnd+1):selected)||'请结合原题和评分依据核对。';
};

export function timedPageFeedbackBlocks(scoreRows){
  return scoreRows.map(row=>{
    const status=scoreStatus(row);
    if(!status)return null;
    const anchor=answerAnchors(row)[0]||null;
    return {row,status,anchor,
      scoreLabel:status==='correct'&&!row.open_response?null:
        `得 ${scoreText(Number(row.awarded_score))} / ${scoreText(Number(row.max_score))} 分`,
      answer:status==='correct'||row.open_response?null:String(row.reference_answer||'').trim()||'参考答案待核对',
      analysis:status==='correct'&&!row.open_response?null:briefAnalysis(row.score_basis)};
  }).filter(Boolean);
}

export function timedCorrectionBlocks(scoreRows){
  const blocks=[];
  for(const row of scoreRows){
    if(!canMarkTimedCorrection(row))continue;
    const anchors=Array.isArray(row.answer_anchor)?row.answer_anchor:[row.answer_anchor];
    const verified=anchors.filter(anchor=>validAnchor(anchor)&&
      typeof anchor.correctAnswer==='string'&&anchor.correctAnswer.trim()&&
      String(row.reference_answer).includes(anchor.correctAnswer.trim()));
    if(verified.length){
      for(const anchor of verified)blocks.push({row,anchor,answer:anchor.correctAnswer.trim()});
    }else if(!row.needs_review){
      // Legacy records have one position and no concise correction field.
      blocks.push({row,anchor:validAnchor(row.answer_anchor)?row.answer_anchor:null,
        answer:String(row.reference_answer).trim()});
    }
  }
  return blocks;
}

export async function renderTimedMarkedImage(original,scoreRows,{compositionGrade=null,viewRotation=0,
  totalScore=null,deductionOnly=false,includeLayout=false,title='限时作业批改旁批'}={}){
  if(![0,90,180,270].includes(viewRotation))throw new Error('照片旋转角度无效');
  const orientedRows=uprightRows(scoreRows,viewRotation);
  const {data,info}=await sharp(original,{limitInputPixels:40000000}).autoOrient().rotate(viewRotation)
    .resize({width:1500,height:3200,fit:'inside',withoutEnlargement:true}).png().toBuffer({resolveWithObject:true});
  const width=info.width,pad=26,lineHeight=34,feedback=timedPageFeedbackBlocks(orientedRows),
    photoRight=width,notes=feedback.filter(block=>!block.row.secondary&&(block.status!=='correct'||block.row.open_response));
  const grade=['优秀','良好'].includes(compositionGrade)?compositionGrade:null;
  const layout=margin=>{
    const limit=Math.max(16,Math.round(20*margin/660));
    const blocks=[...(grade?[{kind:'composition_grade',grade,height:100}]:[]),...notes.map(block=>{
      const answerLines=block.answer?wrap('正确答案：'+block.answer,limit):[];
      const analysisLines=block.analysis?wrap('简要分析：'+block.analysis,limit):[];
      return {...block,answerLines,analysisLines,
        height:78+(answerLines.length+analysisLines.length)*lineHeight};
    })];
    return {blocks,requiredHeight:blocks.reduce((total,block)=>total+block.height+14,72)+pad};
  };
  let margin=notes.length||grade?660:0,{blocks,requiredHeight}=layout(margin||660);
  if(margin&&requiredHeight>info.height){margin=Math.round(margin*1.5);({blocks,requiredHeight}=layout(margin));}
  const fullHeight=Math.max(info.height,requiredHeight);
  if((photoRight+margin)*fullHeight>70000000)throw new Error('批改图片尺寸超过安全上限');
  const svg=[`<svg xmlns="http://www.w3.org/2000/svg" width="${photoRight+margin}" height="${fullHeight}">`];
  if(margin)svg.push(`<rect x="${photoRight}" y="0" width="${margin}" height="${fullHeight}" fill="#fffdfa"/>`,
    `<line x1="${photoRight}" x2="${photoRight}" y1="0" y2="${fullHeight}" stroke="#d8e1e6" stroke-width="2"/>`,
    `<text x="${photoRight+pad}" y="47" font-family="Noto Sans CJK SC,WenQuanYi Zen Hei Mono,sans-serif" font-size="29" font-weight="700" fill="#9e3434">${escapeXml(title)}</text>`);
  let top=73;
  for(const block of blocks){
    const {row,answerLines,analysisLines,height,status}=block;
    svg.push(`<rect x="${photoRight+pad}" y="${top}" width="${margin-pad*2}" height="${height}" rx="12" fill="#fff8f6" stroke="#e0b8b2"/>`);
    if(block.kind==='composition_grade'){
      svg.push(`<text x="${photoRight+pad+15}" y="${top+61}" font-family="Noto Sans CJK SC,WenQuanYi Zen Hei Mono,sans-serif" font-size="36" font-weight="700" fill="#b83f3f">作文等第：${block.grade}</text>`);
      top+=height+14;continue;
    }
    const color=status==='wrong'?'#b83f3f':'#a76015';
    svg.push(`<text x="${photoRight+pad+15}" y="${top+38}" font-family="Noto Sans CJK SC,WenQuanYi Zen Hei Mono,sans-serif" font-size="27" font-weight="700" fill="${color}">题 ${escapeXml(row.question_number)} · ${escapeXml(block.scoreLabel)}</text>`);
    let y=top+74;
    for(const line of answerLines){svg.push(`<text x="${photoRight+pad+15}" y="${y}" font-family="Noto Sans CJK SC,WenQuanYi Zen Hei Mono,sans-serif" font-size="26" fill="#9d4545">${escapeXml(line)}</text>`);y+=lineHeight;}
    for(const line of analysisLines){svg.push(`<text x="${photoRight+pad+15}" y="${y}" font-family="Noto Sans CJK SC,WenQuanYi Zen Hei Mono,sans-serif" font-size="26" fill="#76514e">${escapeXml(line)}</text>`);y+=lineHeight;}
    top+=height+14;
  }
  for(const {glyph,label} of layoutInk(orientedRows,width,info.height,{deductionOnly})){
    if(glyph)svg.push(glyphSvg(glyph));
    if(label)svg.push(labelSvg(label));
  }
  const total=coverTotal(totalScore,width,info.height);
  if(total)svg.push(`<text x="${total.x}" y="${total.y}" font-size="${total.font}" font-weight="bold" text-anchor="end" font-family="Noto Sans CJK SC,sans-serif" fill="#dc181e" stroke="white" stroke-width="1" paint-order="stroke">${total.text}</text>`);
  svg.push('</svg>');
  const image=await sharp({create:{width:photoRight+margin,height:fullHeight,channels:4,background:'#ffffff'}})
    .composite([{input:data,left:0,top:0},{input:Buffer.from(svg.join('')),left:0,top:0}]).png().toBuffer();
  return includeLayout?{image,photoWidth:photoRight,photoHeight:info.height}:image;
}
