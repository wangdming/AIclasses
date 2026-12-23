const categories=new Set(['亮点','建议','错字','病句','书写','结构','内容','其他']);

export function hasTwoLocatedCompositionNotes(notes,pageCount){
  if(!Array.isArray(notes)||notes.length<2||notes.length>5||!Number.isInteger(pageCount)||pageCount<1)return false;
  const targets=new Set(),quotes=new Set(),anchors=new Set(),feedback=new Set();
  for(const note of notes){
    const page=note?.page,text=String(note?.note??'').trim(),quote=String(note?.quote??'').trim();
    const anchor=note?.anchor;
    if(!Number.isInteger(page)||page<1||page>pageCount||!text||text.length>200||quote.length>120||!categories.has(note?.category))return false;
    if(anchor!==null&&anchor!==undefined){
      if(typeof anchor!=='object'||Array.isArray(anchor)||!['x','y','w','h'].every(key=>Number.isFinite(anchor[key])&&anchor[key]>=0&&anchor[key]<=1)||anchor.x+anchor.w>1.000001||anchor.y+anchor.h>1.000001)return false;
    }
    if(!quote&&!anchor)continue;
    const quoteKey=quote?`${page}:${quote.replace(/\s+/g,'')}`:null;
    const anchorKey=anchor?`${page}:${['x','y','w','h'].map(key=>anchor[key].toFixed(3)).join(',')}`:null;
    const feedbackKey=text.replace(/\s+/g,'');
    if(feedback.has(feedbackKey)||quoteKey&&quotes.has(quoteKey)||anchorKey&&anchors.has(anchorKey))continue;
    feedback.add(feedbackKey);
    if(quoteKey)quotes.add(quoteKey);
    if(anchorKey)anchors.add(anchorKey);
    targets.add(quoteKey||anchorKey);
  }
  return targets.size>=2;
}

export function hasRequiredCompositionNotes(notes,pageCount){
  if(!Array.isArray(notes)||notes.length<2||notes.length>5||!Number.isInteger(pageCount)||pageCount<1)return false;
  const positions=new Set();let praise=0,suggestion=0;
  for(const note of notes){
    const anchor=note?.anchor;
    if(!Number.isInteger(note?.page)||note.page<1||note.page>pageCount||
      !categories.has(note.category)||!String(note.note??'').trim()||String(note.note).length>200||
      String(note.quote??'').length>120||!anchor||typeof anchor!=='object'||Array.isArray(anchor)||
      !['x','y','w','h'].every(key=>Number.isFinite(anchor[key])&&anchor[key]>=0&&anchor[key]<=1)||
      anchor.x+anchor.w>1.000001||anchor.y+anchor.h>1.000001||
      anchor.w<=0||anchor.h<=0||anchor.w>.16||anchor.h>.10)return false;
    const key=`${note.page}:${Math.round((anchor.x+anchor.w/2)*1000)}:${Math.round((anchor.y+anchor.h/2)*1000)}`;
    if(positions.has(key))return false;
    positions.add(key);
    if(note.category==='亮点')praise++;
    if(['建议','结构','内容','书写','其他'].includes(note.category))suggestion++;
  }
  return praise>=1&&suggestion>=1;
}
