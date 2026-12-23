const categories=new Set(['亮点','建议','错字','病句','书写','结构','内容','其他']);
const suggestionCategories=new Set(['建议','结构','内容','书写','其他']);

// Log only rule codes and indices. Student text and model output remain private.
export function diagnoseCompositionNotes(notes,pageCount){
  const reasons=[];
  if(!Array.isArray(notes))return [{code:'annotations_not_array'}];
  if(notes.length<2||notes.length>5)reasons.push({code:'note_count'});
  const positions=new Set();let praise=0,suggestion=0;
  for(let index=0;index<notes.length;index++){
    const note=notes[index],anchor=note?.anchor;
    if(!Number.isInteger(note?.page)||note.page<1||note.page>pageCount)reasons.push({code:'page',index});
    if(!categories.has(note?.category))reasons.push({code:'category',index});
    if(!String(note?.note??'').trim()||String(note.note).length>200)reasons.push({code:'note_text',index});
    if(String(note?.quote??'').length>120)reasons.push({code:'quote_length',index});
    if(!anchor||typeof anchor!=='object'||Array.isArray(anchor)||
      !['x','y','w','h'].every(key=>Number.isFinite(anchor[key])&&anchor[key]>=0&&anchor[key]<=1)){
      reasons.push({code:'anchor_coordinate',index});
    }else{
      if(anchor.x+anchor.w>1.000001||anchor.y+anchor.h>1.000001)reasons.push({code:'anchor_bounds',index});
      if(anchor.w<=0||anchor.h<=0||anchor.w>.16||anchor.h>.10)reasons.push({code:'anchor_size',index});
      const key=`${note.page}:${Math.round((anchor.x+anchor.w/2)*1000)}:${Math.round((anchor.y+anchor.h/2)*1000)}`;
      if(positions.has(key))reasons.push({code:'anchor_duplicate',index});
      positions.add(key);
    }
    if(note?.category==='亮点')praise++;
    if(suggestionCategories.has(note?.category))suggestion++;
  }
  if(!praise)reasons.push({code:'missing_praise'});
  if(!suggestion)reasons.push({code:'missing_suggestion'});
  return reasons;
}
