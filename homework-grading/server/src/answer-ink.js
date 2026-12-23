export const inkRed='#dc181e';
export const inkPaths={
  correct:'M 2 61 C 11 70 21 99 30 98 C 48 95 78 22 98 2',
  partial:'M 13 73 C 19 70 19 99 26 98 C 32 98 61 30 88 2 M 48 31 Q 63 37 76 47',
  wrong:'M 24 94 C 28 105 55 46 68 2 M 26 29 C 37 17 54 84 79 89'
};
export const validAnchor=a=>!!a&&['x','y','w','h'].every(k=>Number.isFinite(a[k]))&&
  a.x>=0&&a.y>=0&&a.w>0&&a.h>0&&a.x+a.w<=1.000001&&a.y+a.h<=1.000001&&
  (a.confidence===undefined||Number.isFinite(a.confidence)&&a.confidence>=.8&&a.confidence<=1);
// Store point overrides separately from scoring and the original OCR marks.
export const placementKey=(sequence,index)=>sequence+'-'+index;
export function placeRow(row,placements){
  const p=placements?.[placementKey(row.page,row.question_index)];
  if(!p||p.questionNumber!==row.question_number||!validAnchor(p.anchor))return row;
  return {...row,page:p.target,manualPlacement:true,answer_anchor:null,answer_region:p.anchor};
}
export function rotateTimedViewAnchor(anchor,degrees){
  if(!validAnchor(anchor)||degrees===0)return anchor;
  const {x,y,w,h}=anchor,round=value=>Math.round(value*1e6)/1e6;
  if(degrees===90)return {...anchor,x:round(1-y-h),y:x,w:h,h:w};
  if(degrees===180)return {...anchor,x:round(1-x-w),y:round(1-y-h),w,h};
  if(degrees===270)return {...anchor,x:y,y:round(1-x-w),w:h,h:w};
  throw new Error('照片旋转角度无效');
}
export function uprightRows(rows,degrees){
  return degrees?rows.map(row=>({...row,answer_region:rotateTimedViewAnchor(row.answer_region,degrees),
    answer_anchor:Array.isArray(row.answer_anchor)?row.answer_anchor.map(a=>rotateTimedViewAnchor(a,degrees)):
      rotateTimedViewAnchor(row.answer_anchor,degrees)})):rows;
}
export function scoreStatus(row){
  const max=Number(row.max_score),value=row.awarded_score,score=Number(value);
  if(!Number.isFinite(max)||max<=0||value==null||String(value).trim()===''||
    !Number.isFinite(score)||score<0||score>max)return null;
  return score===max?'correct':score===0?'wrong':'partial';
}
export const deduction=block=>block.status==='correct'?'':
  '-'+Number((Number(block.row.max_score)-Number(block.row.awarded_score)).toFixed(2));
export function answerAnchors(row){
  const list=Array.isArray(row.answer_anchor)?row.answer_anchor:[row.answer_anchor];
  const anchors=list.filter(validAnchor);
  return anchors.length?anchors:validAnchor(row.answer_region)?[row.answer_region]:[];
}
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
export function inkCenter(anchor,width,height){
  return validAnchor(anchor)?{x:Math.round((anchor.x+anchor.w/2)*width),
    y:Math.round((anchor.y+anchor.h/2)*height)}:null;
}
export function markGlyph(status,x,y,size){
  return {path:inkPaths[status],x:x-size/2,y:y-size/2,scale:size/100,
    stroke:Math.min(8,Math.max(5.4,175/size))};
}
function localNote(row,anchor){
  const reference=String(row.reference_answer||'').trim(),correction=String(anchor.correctAnswer||'').trim();
  if(correction&&reference.includes(correction))return '改为 '+correction;
  if(reference&&reference.length<=14&&!/待核|不详|暂无|无法|略$/.test(reference))return '参考 '+reference;
  return visibleBasis(row.score_basis).replace(/^来源文件.*?(?=学生|作答)/,'').split(/[。！？\n]/)[0].trim();
}
export function noteLayout(x,y,size,text,width,height,occupied,scale=1){
  const baseFont=Math.min(24,Math.max(13,Math.round(Math.min(width,height)*.021)),width/10);
  // Keep a decimal deduction intact even when the image is very narrow.
  const deductionLength=text.match(/^-\d+(?:\.\d+)?/)?.[0].length||0;
  const font=Math.min(baseFont*scale,Math.max(1,height-8)/1.35,
    Math.max(1,width-8)/Math.max(2,deductionLength));
  const limit=Math.max(deductionLength,Math.min(19,Math.floor((width-8)/font)));
  const chars=Array.from(text.replace(/\s+/g,' ').trim());
  if(chars.length>limit){
    if(limit<=deductionLength)chars.length=limit;
    else chars.splice(limit-1,Infinity,'…');
  }
  const w=chars.length*font,h=font*1.3,r=size/2+4;
  const candidates=[[x+r,y-h/2],[x-r-w,y-h/2],[x-w/2,y+r],[x-w/2,y-r-h]];
  if(scale>1)for(const left of [x+r,x-r-w,x-w/2]){
    for(const offset of [0,h,2*h])candidates.push([left,y+r+offset],[left,y-r-h-offset]);
  }
  if(scale>1){
    // Try nearby free strips before placing text over other deductions.
    for(const dx of [0,-.5,.5,-1,1])for(const dy of [0,1,-1,2,-2,3,-3,4,-4]){
      candidates.push([x-w/2+w*dx,y-h/2+dy*(h+5)]);
    }
  }
  let best,least=Infinity;
  for(const [left,top] of candidates){
    const a=clamp(left,3,width-w-3),b=clamp(top,3,height-h-3);
    const overlap=occupied.reduce((sum,box)=>sum+Math.max(0,Math.min(a+w,box.x+box.w)-Math.max(a,box.x))*
      Math.max(0,Math.min(b+h,box.y+box.h)-Math.max(b,box.y)),0);
    const cost=overlap*10+(scale===1?Math.abs(a-left)+Math.abs(b-top):
      Math.hypot(Math.max(0,Math.abs(a+w/2-x)-w/2),Math.max(0,Math.abs(b+h/2-y)-h/2))+
      Math.hypot(a+w/2-x,b+h/2-y)*.2);
    if(cost<least){best={x:a,y:b,w,h};least=cost;}
  }
  occupied.push(best);
  return {text:chars.join(''),x:best.x,y:best.y+font,font};
}
// A page is scored in source coordinates. Overlap between cuts must never
// duplicate a note or a deduction, even when a question has several marks.
export const wholeRect={x:0,y:0,w:1,h:1,rotation:0};
export function viewRects(rects){
  return Array.isArray(rects)&&rects.length&&rects.length<=3&&rects.every(r=>
    validAnchor(r)&&[0,90,180,270].includes(r.rotation))?rects:[wholeRect];
}
// Enlarge only cuts clipping a verified printed answer space, staying
// within five percent of the original boundary. The source never changes.
export function answerRects(rects,zones){
  if(!zones||rects.length!==3)return rects;
  return rects.map((r,index)=>{
    let x=r.x,y=r.y,right=x+r.w,bottom=y+r.h;
    for(const a of Object.values(zones).flat()){
      if(a?.panel!==index||!validAnchor(a)||Math.max(r.x-a.x,r.y-a.y,
        a.x+a.w-r.x-r.w,a.y+a.h-r.y-r.h)>.05)continue;
      x=Math.max(0,Math.min(x,a.x-.005));
      y=Math.max(0,Math.min(y,a.y-.005));
      right=Math.min(1,Math.max(right,a.x+a.w+.005));
      bottom=Math.min(1,Math.max(bottom,a.y+a.h+.005));
    }
    return x===r.x&&y===r.y&&right===r.x+r.w&&bottom===r.y+r.h?r:
      {...r,x,y,w:right-x,h:bottom-y};
  });
}
export function ownerColumn(rects,a){
  if(!validAnchor(a))return -1;
  const x=a.x+a.w/2,y=a.y+a.h/2;
  let index=-1,best=Infinity;
  rects.forEach((r,i)=>{
    if(x<r.x||y<r.y||x>r.x+r.w||y>r.y+r.h)return;
    if(a.panel===i){index=i;best=-1;return;}
    const dist=Math.abs((x-r.x)/r.w-.5)+Math.abs((y-r.y)/r.h-.5);
    if(dist<best){best=dist;index=i;}
  });
  return index;
}
// Only render individual verdicts for a one-to-one, ordered word list.
// Never infer point weights, move a teacher's mark, or modify the saved total.
export function fillMarks(row,boxes){
  const status=scoreStatus(row);
  if(!status||row.manualPlacement||row.needs_review||row.is_composition||boxes.length<2||
    boxes.some((b,i)=>b.slot!==i+1||!validAnchor(b)))return null;
  const words=s=>String(s??'').trim().split(/[、；;,，\n]/u).map(t=>t.trim());
  const answers=words(row.student_answer),refs=words(row.reference_answer);
  if([answers,refs].some(a=>a.length!==boxes.length||a.some(x=>!/^\p{Script=Han}{1,12}$/u.test(x))))return null;
  if(refs.some(x=>/或|答案|示例|不限|未填写|无法|不清|存疑/.test(x)))return null;
  const correct=answers.map((a,i)=>a===refs[i]);
  for(const [i,b] of boxes.entries()){
    if(!b.inkPixels&&answers[i]!=='未填写'||b.inkPixels&&answers[i]==='未填写')return null;
    if(boxes.some((c,j)=>j!==i&&Math.abs(c.x+c.w/2-b.x-b.w/2)<Math.min(b.w,c.w)*.5&&
      Math.abs(c.y+c.h/2-b.y-b.h/2)<Math.min(b.h,c.h)*.5))return null;
  }
  const count=correct.filter(Boolean).length;
  if(status==='correct'&&count!==boxes.length)return null;
  if(status!=='correct'){
    const points=/每(?:个)?(?:词语|词|空|处)\s*(?:答对|正确)?\s*(?:计|得|给)?\s*(\d+(?:\.\d+)?)\s*分/.exec(row.slot_rule||'');
    if(!points||Number(points[1])*boxes.length!==Number(row.max_score)||
       Number(points[1])*count!==Number(row.awarded_score))return null;
  }
  const firstWrong=correct.indexOf(false);
  return boxes.map((a,i)=>({...a,slotStatus:correct[i]?'correct':'wrong',
    correctAnswer:correct[i]?'':refs[i],deductHere:firstWrong===i}));
}
// Resolve once in original photo coordinates, before either display transform.
// A template zone is a question-level fallback. Never turn it into an OCR
// correction or feed it into the grading/approval gates.
export function sourceRows(rows,rects,zones){
  const visible=a=>validAnchor(a)&&ownerColumn(rects,a)>=0;
  return rows.map(row=>{
    const key=timedQuestionKey(row.question_number);
    const locations=zones?.[key]??zones?.[String(row.question_number||'').normalize('NFKC')];
    const boxes=Array.isArray(locations)?locations.filter(visible):[];
    const manual=row.manualPlacement===true;
    const matching=a=>boxes.filter(b=>
      Math.abs(a.x+a.w/2-b.x-b.w/2)<=b.w/2+.012&&
      Math.abs(a.y+a.h/2-b.y-b.h/2)<=b.h/2+.012&&
      a.w<=b.w*2+.025&&a.h<=b.h*2+.025);
    const compatible=a=>visible(a)&&(manual||!boxes.length||matching(a).length===1);
    const preferPanel=a=>{
      if(manual||!boxes.length||rects.length!==3)return a;
      const panel=matching(a)[0]?.panel,r=rects[panel];
      if(!r||a.x+a.w/2<r.x||a.x+a.w/2>r.x+r.w||a.y+a.h/2<r.y||a.y+a.h/2>r.y+r.h)return null;
      return {...a,panel};
    };
    const anchors=[].concat(row.answer_anchor||[]).filter(compatible).map(preferPanel).filter(Boolean);
    const slots=!manual&&fillMarks(row,boxes);
    if(slots)return {...row,slotMarks:true,answer_anchor:slots,answer_region:null};
    const labelOnly=!manual&&row.is_composition&&key==='五1'&&boxes.length>0;
    const occupied=boxes.filter(b=>b.inkPixels>0).sort((a,b)=>b.inkPixels-a.inkPixels);
    const fallback=manual?null:boxes.length===1?boxes[0]:occupied[0];
    const useModel=!labelOnly&&compatible(row.answer_region)&&preferPanel(row.answer_region);
    return {...row,answer_anchor:labelOnly?[]:anchors,
      answer_region:useModel||fallback,
      labelOnly,printedLocation:!!fallback&&!useModel&&(labelOnly||!anchors.length)};
  });
}
export function columnRows(rows,rects,index){
  const r=rects[index];
  if(!r)return [];
  return rows.flatMap(row=>{
    const anchors=answerAnchors(row),owners=anchors.map(a=>ownerColumn(rects,a));
    const first=owners.find(i=>i>=0);
    const local=anchors.filter((_,i)=>owners[i]===index).map(a=>{
      const x=Math.max(a.x,r.x),y=Math.max(a.y,r.y);
      return {...a,x:(x-r.x)/r.w,y:(y-r.y)/r.h,
        w:(Math.min(a.x+a.w,r.x+r.w)-x)/r.w,h:(Math.min(a.y+a.h,r.y+r.h)-y)/r.h};
    });
    if(!local.length&&rects.length>1)return [];
    return [{...row,secondary:first!==undefined&&first!==index,answer_anchor:local,answer_region:null}];
  });
}
// Reproject only the whole-sheet display. Retain any manually placed edge marks.
export function sheetRows(rows,bounds,rotation=0){
  const crop={...wholeRect,rotation};
  if(!validAnchor(bounds)||bounds.w===1&&bounds.h===1)return {rows,crop};
  let {x,y}=bounds,right=x+bounds.w,bottom=y+bounds.h;
  for(const row of rows)for(const a of answerAnchors(row)){
    x=Math.min(x,a.x);y=Math.min(y,a.y);
    right=Math.max(right,a.x+a.w);bottom=Math.max(bottom,a.y+a.h);
  }
  Object.assign(crop,{x,y,w:Math.min(1,right)-x,h:Math.min(1,bottom)-y});
  return {rows:columnRows(rows,[crop],0),crop};
}
export function layoutInk(rows,width,height,{deductionOnly=false}={}){
  const marks=[],occupied=[];
  for(const row of rows){
    const overall=scoreStatus(row);
    if(!overall||row.open_response)continue;
    for(const [index,anchor] of answerAnchors(row).entries()){
      const status=row.slotMarks?anchor.slotStatus:overall;
      const center=inkCenter(anchor,width,height);
      const baseSize=Math.min(46,Math.max(26,Math.min(width,height)*.041),
        Math.max(16,anchor.w*width),Math.max(20,anchor.h*height*1.25),width*.9,height*.9);
      // Include path overhang, round end caps and anti-aliasing in the safe area.
      const size=Math.min(row.slotMarks?Math.min(3*baseSize,Math.max(10,anchor.w*width*.82),Math.max(10,anchor.h*height*1.4)):3*baseSize,Math.max(0,Math.min(width,height)-2)/1.12);
      const r=.56*size+1,cx=clamp(center.x,r,width-r),cy=clamp(center.y,r,height-r);
      let x=cx,y=cy;
      // Preserve clicked points. Only nudge automatic glyphs around the answer.
      if(!row.slotMarks&&!row.manualPlacement&&!row.labelOnly&&occupied.length){
        let least=Infinity;
        for(const dx of [0,-.25,.25,-.48,.48])for(const dy of [0,-.25,.25,-.48,.48]){
          const a=clamp(cx+dx*size,r,width-r),b=clamp(cy+dy*size,r,height-r);
          const cost=occupied.reduce((sum,box)=>sum+
            Math.max(0,Math.min(a+r,box.x+box.w)-Math.max(a-r,box.x))*
            Math.max(0,Math.min(b+r,box.y+box.h)-Math.max(b-r,box.y)),0)+
            Math.hypot(a-cx,b-cy)*size*.08;
          if(cost<least){x=a;y=b;least=cost;}
        }
      }
      const omit=row.slotMarks?!anchor.deductHere:index||row.secondary;
      const note=status==='correct'?'':[(omit?'':deduction({row,status})),deductionOnly?'':localNote(row,anchor)].filter(Boolean).join('  ');
      if(row.labelOnly&&!note)continue;
      marks.push({glyph:row.labelOnly?null:markGlyph(status,x,y,size),x,y,size,note});
      occupied.push({x:x-r,y:y-r,w:r*2,h:r*2});
    }
  }
  for(const item of marks)if(item.note){
    const gap=Math.max(item.size*1.12,Math.min(width,height)*.082);
    item.label=noteLayout(item.x,item.y,gap,item.note,width,height,occupied,3);
  }
  return marks;
}
export function glyphSvg(glyph){
  const {x,y,scale,path,stroke}=glyph;
  return '<path transform="translate('+x+' '+y+') scale('+scale+')" d="'+path+'" fill="none" stroke="'+inkRed+'" stroke-width="'+stroke+'" stroke-linecap="round" stroke-linejoin="round"/>';
}
export function labelSvg({x,y,font,text}){
  const safe=text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  return '<text x="'+x+'" y="'+y+'" font-family="Noto Sans CJK SC,WenQuanYi Zen Hei Mono,sans-serif" font-size="'+font+'" fill="'+inkRed+'" stroke="#fff" stroke-width="1.5" paint-order="stroke fill">'+safe+'</text>';
}

export function manualGlyph(kind,left,top,width,height){
  const status={check:'correct',partial:'partial',cross:'wrong'}[kind];
  if(!status)return null;
  return markGlyph(status,left+width/2,top+height/2,Math.max(5,Math.max(width,height)*.78));
}
export function noteSvg(anchor,note,width,height,occupied){
  const center=inkCenter(anchor,width,height);
  if(!center||!note)return '';
  const label=noteLayout(center.x,center.y,42,String(note),width,height,occupied);
  return labelSvg(label);
}

// Keep the full evidence in storage. Strip only the generated image-set reference in views.
export function visibleBasis(value){
  const raw=String(value??'');
  if(!raw.includes('评分标准图片合集'))return raw;
  // A source can be identified by the upload digest, the printed title or both.
  // Never consume a following score, answer letter or feedback as a question id.
  return raw.replace(/(?:(?:依据|根据|参照|来源(?:文件)?|标准文件|评分标准来源|来自)\s*[:：]?\s*)?[“《【]?评分标准图片合集\s*(?:[a-f0-9]{20}(?![a-f0-9]))?[”》】]?\s*(?:中(?:的)?|的|[·,，])?\s*(?:[《“]?第[一二三四五六七八九十\d]+单元(?:测试|检测|练习)卷[》”]?)?(?:(?:第|题)?\s*(?:[一二三四五六七八九十]+(?:[（(][一二三四五六七八九十\d]+[）)])?[\s\-－—]*\d+|\d+[-－—]\d+)\s*题?(?:的)?(?:答案及评分细则|评分细则|评分标准)?)?\s*[：:，,。·]?\s*/gi,'').trim();
}
export function coverTotal(value,width,height){
  if(value==null||String(value).trim()===''||!Number.isFinite(+value)||+value<0||+value>100)return null;
  const text='总分 '+Number(Number(value).toFixed(2));
  const font=Math.min(width*.056,height*.053);
  return {text,font,x:width-font*.4,y:font*1.35};
}

// Canonical display/lookup key. Preserve subsection delimiters, digit groups and
// unknown text. Never turn a range such as 1-2 into the number 12.
export function timedQuestionKey(value){
  const raw=String(value??'').normalize('NFKC').trim().replace(/[‐‑‒–—−]/gu,'-');
  const major='一二三四五六七八九十';
  // Keep the three levels distinct. 4.1.12 is neither 4.112 nor 4.1.1(2).
  const levels=/^(10|[1-9])\s*\.\s*(10|[1-9])\s*\.\s*([1-9]\d*)(?:\s*\(\s*([1-9]\d*)\s*\))?[.、]?$/.exec(raw);
  if(levels)return major[+levels[1]-1]+'('+major[+levels[2]-1]+')'+levels[3]+(levels[4]?'('+levels[4]+')':'');
  const pair=/^(10|[1-9])\s*\.\s*([1-9]\d*)(?:\s*\(\s*([1-9]\d*)\s*\))?[.、]?$/.exec(raw);
  if(pair)return major[+pair[1]-1]+pair[2]+(pair[3]?'('+pair[3]+')':'');
  // Require explicit scope. A bare range, e.g. 1-2, is never a section.
  const nested=/^([一二三四五六七八九十]|10|[1-9])\s*[.、:]?\s*\(\s*([一二三四五六七八九十]+)\s*\)\s*[.、:_-]?\s*(?:第\s*)?([1-9]\d*)\s*题?\s*(?:\(\s*([1-9]\d*)\s*\))?[.、]?$/.exec(raw);
  if(nested)return (major[Number(nested[1])-1]||nested[1])+'('+nested[2]+')'+nested[3]+(nested[4]?'('+nested[4]+')':'');
  return raw
    .replace(/\s*([()])\s*/gu,'$1')
    .replace(/([一二三四五六七八九十百)])\s*[、.·:_-]?\s*(?=\d)/gu,'$1')
    .replace(/(\d)[.、]$/u,'$1');
}
export function sameTimedQuestion(a,b){
  const key=timedQuestionKey(a);
  return !!key&&key===timedQuestionKey(b);
}
