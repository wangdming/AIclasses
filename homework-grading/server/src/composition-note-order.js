// Number annotations in the same order a reader scans the original page.
export function orderCompositionNotes(notes){
  const pages=new Map();
  for(const [index,note] of notes.entries()){
    const page=Number(note.page_order??note.page??1);
    if(!pages.has(page))pages.set(page,[]);
    pages.get(page).push({note,index});
  }
  const ordered=[];
  for(const page of [...pages.keys()].sort((a,b)=>a-b)){
    const items=pages.get(page),located=items.filter(({note})=>Number.isFinite(note.anchor?.x)&&Number.isFinite(note.anchor?.y));
    located.sort((a,b)=>a.note.anchor.y-b.note.anchor.y||a.index-b.index);
    const rows=[];
    for(const item of located){
      // A model may return a wide, multi-line anchor. Its height must not merge
      // the next physical line into this row and reorder the numbering by x.
      const top=item.note.anchor.y;
      const row=rows.find(candidate=>Math.abs(candidate.top-top)<=.028);
      if(row)row.items.push(item);
      else rows.push({top,items:[item]});
    }
    rows.sort((a,b)=>a.top-b.top);
    for(const row of rows){row.items.sort((a,b)=>a.note.anchor.x-b.note.anchor.x||a.index-b.index);ordered.push(...row.items.map(({note})=>note));}
    ordered.push(...items.filter(({note})=>!Number.isFinite(note.anchor?.x)||!Number.isFinite(note.anchor?.y)).map(({note})=>note));
  }
  return ordered;
}
