import {noteSvg,validAnchor} from './answer-ink.js';
import sharp from 'sharp';
import {orderCompositionNotes} from './composition-note-order.js';
import {scoreMarkSvg} from './composition-score-mark.js';

const palette={亮点:'#397A61',错字:'#B45E5E',病句:'#B45E5E'};
const suggestion='#476F9A';
const escapeXml=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]));
const colorFor=category=>palette[category]||suggestion;
const wrap=(text,length)=>{
  const rows=[];
  for(const paragraph of String(text??'').split(/\r?\n/)){
    let row='',units=0;
    for(const char of paragraph){const size=/[\x00-\xff]/.test(char)?0.55:1;if(row&&units+size>length){rows.push(row);row='';units=0;}row+=char;units+=size;}
    rows.push(row);
  }
  return rows;
};

// The output is a separate PNG. The uploaded original is never modified.
export async function renderCompositionMarkedImage(original,notes){
  const scoreMark=notes.find(note=>note.source==='score_mark');
  const visibleNotes=notes.filter(note=>note.source!=='score_mark');
  const {data:left,info}=await sharp(original,{limitInputPixels:40000000}).autoOrient()
    .resize({width:1500,height:3200,fit:'inside',withoutEnlargement:true}).png().toBuffer({resolveWithObject:true});
  const width=info.width,gap=14,pad=26,lineHeight=39,ordered=orderCompositionNotes(visibleNotes);
  const layout=margin=>{
    const rows=[];let cursor=pad+46;
    for(const [index,note] of ordered.entries()){
      const lines=wrap(note.teacher_note??note.note,Math.max(13,Math.floor((margin-90)/29)));
      const height=55+lines.length*lineHeight+18+gap;
      rows.push({index:index+1,note,lines,top:cursor,height});cursor+=height;
    }
    return {rows,requiredHeight:cursor+pad};
  };
  let margin=Math.max(530,Math.round(width*.55)),{rows,requiredHeight}=layout(margin);
  if(requiredHeight>info.height){margin=Math.round(margin*1.5);({rows,requiredHeight}=layout(margin));}
  const fullWidth=width+margin,fullHeight=Math.max(info.height,requiredHeight);
  if(fullWidth*fullHeight>70000000)throw new Error('旁批图片尺寸超过安全上限');
  const svg=[`<svg xmlns="http://www.w3.org/2000/svg" width="${fullWidth}" height="${fullHeight}" viewBox="0 0 ${fullWidth} ${fullHeight}">`,
    `<rect x="${width}" y="0" width="${margin}" height="${fullHeight}" fill="#fffdfa"/>`,
    `<line x1="${width}" y1="0" x2="${width}" y2="${fullHeight}" stroke="#d8e1e6" stroke-width="2"/>`,
    `<text x="${width+pad}" y="45" font-family="WenQuanYi Zen Hei Mono,Noto Sans CJK SC,Arial,sans-serif" font-size="28" font-weight="700" fill="#334c5b">作文旁批</text>`];
  const occupied=[];
  for(const row of rows){
    const {note,index,top,height,lines}=row,color=colorFor(note.category),anchor=note.anchor;
    svg.push(`<rect x="${width+pad}" y="${top}" width="${margin-pad*2}" height="${height-gap}" rx="13" fill="#f7f9f8" stroke="${color}" stroke-opacity=".35"/>`);
    svg.push(`<text x="${width+pad+16}" y="${top+36}" font-family="WenQuanYi Zen Hei Mono,Noto Sans CJK SC,Arial,sans-serif" font-size="27" font-weight="700" fill="${color}">${index} · ${escapeXml(note.category)}</text>`);
    for(const [lineIndex,line] of lines.entries())svg.push(`<text x="${width+pad+16}" y="${top+78+lineIndex*lineHeight}" font-family="WenQuanYi Zen Hei Mono,Noto Sans CJK SC,Arial,sans-serif" font-size="28" fill="${color}">${escapeXml(line)}</text>`);
    if(validAnchor(anchor)){
      svg.push(noteSvg(anchor,note.teacher_note??note.note,width,info.height,occupied));
      const x=Math.max(19,Math.min(width-19,Math.round((anchor.x+anchor.w/2)*width)));
      const y=Math.max(19,Math.min(info.height-19,Math.round((anchor.y+anchor.h/2)*info.height)));
      svg.push(`<circle cx="${x}" cy="${y}" r="12" fill="${color}" stroke="#fff" stroke-width="3"/>`);
      svg.push(`<text x="${x}" y="${y+5}" text-anchor="middle" font-family="Arial,sans-serif" font-size="15" font-weight="700" fill="#fff">${index}</text>`);
    }
  }
  if(scoreMark)svg.push(scoreMarkSvg(scoreMark.note,scoreMark.anchor,width,info.height));
  svg.push('</svg>');
  return sharp({create:{width:fullWidth,height:fullHeight,channels:4,background:'#ffffff'}})
    .composite([{input:left,left:0,top:0},{input:Buffer.from(svg.join('')),left:0,top:0}]).png().toBuffer();
}
