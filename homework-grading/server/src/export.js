import {noteSvg} from './answer-ink.js';
import fs from 'node:fs/promises';
import sharp from 'sharp';
import {markShapes} from './marks.js';

const escape = value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const colors = {error:'#d94e4c',warning:'#d48320',praise:'#37846c'};
function wrap(value, width=18) {
  const chars=Array.from(String(value||'')), result=[];
  for(let i=0;i<chars.length;i+=width) result.push(chars.slice(i,i+width).join(''));
  return result.length ? result : [''];
}
export async function exportPng(page, rows, marks=[]) {
  const image = await fs.readFile(page.image_file);
  const iw=page.width, ih=page.height, pad=28, noteX=iw+76;
  const layout=sideW=>{
    const lineWidth=Math.max(1,Math.floor((sideW-76)/25));
    let bottom=30;
    const cards=rows.map(row=>{
      const lines=wrap(row.note,lineWidth), quote=wrap(row.quote ? '原文：'+row.quote : '',lineWidth), suggestion=wrap(row.suggestion ? '建议：'+row.suggestion : '',lineWidth);
      const h=82+lines.length*32+(row.quote?quote.length*25:0)+(row.suggestion?suggestion.length*25:0);
      const top=Math.max(bottom,Math.round(row.anchor.y*ih-h/2));
      bottom=top+h+14;
      return {row,lines,quote,suggestion,h,top};
    });
    const footerY=Math.max(ih+pad+20,bottom+20);
    const footerLines=page.overall_comment ? wrap(page.overall_comment,Math.max(1,Math.floor((sideW-40)/22))) : [];
    const height=Math.max(ih+2*pad,bottom+50,page.overall_comment ? footerY+50+footerLines.length*30 : 0);
    return {cards,cardsBottom:bottom,footerY,footerLines,height};
  };
  let sideW=420,{cards,cardsBottom,footerY,footerLines,height}=layout(sideW);
  if(cardsBottom>ih+pad){sideW=Math.round(sideW*1.5);({cards,footerY,footerLines,height}=layout(sideW));}
  const width=iw+sideW+100,cardWidth=sideW-40;
  if(width*height>70000000)throw new Error('旁批图片尺寸超过安全上限');
  const items=[`<rect width="${width}" height="${height}" fill="#f7f8f7"/>`];
  const base64=image.toString('base64');
  items.push(`<image x="${pad}" y="${pad}" width="${iw}" height="${ih}" href="data:image/jpeg;base64,${base64}"/>`);
  for(const mark of marks)items.push(markShapes(mark,iw,ih,pad,pad));
  cards.forEach(({row,lines,quote,suggestion,h,top})=>{
    const color=colors[row.severity]||colors.warning;
    const ax=pad+(row.anchor.x+row.anchor.w)*iw, ay=pad+(row.anchor.y+row.anchor.h/2)*ih;
    const bx=pad+row.anchor.x*iw, by=pad+row.anchor.y*ih, bw=row.anchor.w*iw, bh=row.anchor.h*ih;
    items.push(`<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="6" fill="${color}" fill-opacity=".12" stroke="${color}" stroke-width="3"/>`);
    items.push(`<circle cx="${bx+bw}" cy="${by}" r="18" fill="${color}"/><text x="${bx+bw}" y="${by+8}" text-anchor="middle" fill="white" font-size="22" font-weight="700">${row.index}</text>`);
    items.push(`<path d="M ${ax} ${ay} L ${iw+48} ${ay} L ${iw+48} ${top+30} L ${noteX} ${top+30}" fill="none" stroke="${color}" stroke-width="2" stroke-opacity=".75"/>`);
    items.push(`<rect x="${noteX}" y="${top}" width="${cardWidth}" height="${h}" rx="14" fill="white" stroke="#dce4e2"/><rect x="${noteX}" y="${top}" width="5" height="${h}" rx="3" fill="${color}"/>`);
    items.push(`<text x="${noteX+18}" y="${top+32}" font-size="22" font-weight="700" fill="${color}">${row.index} · ${escape(row.category)}${row.status==='ai_draft'?' · AI 待确认':''}</text>`);
    let y=top+68;
    for(const line of lines){items.push(`<text x="${noteX+18}" y="${y}" font-size="25" fill="#182c35">${escape(line)}</text>`);y+=32;}
    if(row.quote) for(const line of quote){items.push(`<text x="${noteX+18}" y="${y}" font-size="19" fill="#657983">${escape(line)}</text>`);y+=25;}
    if(row.suggestion) for(const line of suggestion){items.push(`<text x="${noteX+18}" y="${y}" font-size="19" fill="#176d89">${escape(line)}</text>`);y+=25;}
  });
  const occupied=rows.map(({anchor:a})=>({x:(a.x+a.w)*iw-20,y:a.y*ih-20,w:40,h:40}));
  items.push('<g transform="translate('+pad+' '+pad+')">');
  for(const row of rows)items.push(noteSvg(row.anchor,row.suggestion||row.note,iw,ih,occupied));
  items.push('</g>');
  if(page.overall_comment){
    const y=footerY;
    items.push(`<text x="${noteX}" y="${y}" font-size="22" font-weight="700" fill="#182c35">总评建议</text>`);
    footerLines.forEach((line,i)=>items.push(`<text x="${noteX}" y="${y+36+i*30}" font-size="22" fill="#47616c">${escape(line)}</text>`));
  }
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}"><g font-family="Noto Sans CJK SC, sans-serif">${items.join('')}</g></svg>`;
  return sharp(Buffer.from(svg),{density:72}).png().toBuffer();
}
