export function buildCollectionMatrix(roster,homeworks,details){
  const rows=new Map((roster||[]).map(student=>[student.id,{
    id:student.id,number:student.student_number,name:student.display_name,
    total:0,received:0,missing:0,conflict:0,cells:new Map()
  }]));
  for(let i=0;i<homeworks.length;i++){
    const homework=homeworks[i],detail=details[i];
    for(const student of detail?.students||[]){
      let row=rows.get(student.student_id);
      if(!row){row={id:student.student_id,number:student.student_number,name:student.display_name,
        total:0,received:0,missing:0,conflict:0,cells:new Map()};rows.set(row.id,row);}
      row.cells.set(homework.id,{status:student.status,conflict:!!student.conflict,gradingStatus:student.grading_status||null});
      if(student.status==='exempt')continue;
      row.total++;
      if(['submitted','late','paper_received'].includes(student.status))row.received++;
      if(student.status==='missing')row.missing++;
      if(student.conflict)row.conflict++;
    }
  }
  return [...rows.values()].sort((a,b)=>String(a.number||'').localeCompare(String(b.number||''),'zh-CN',{numeric:true})||
    String(a.name||'').localeCompare(String(b.name||''),'zh-CN'));
}

export function collectionMatrixCsv(homeworks,rows,formatCell){
  const cell=value=>{
    let text=String(value??'');
    if(/^\s*[=+\-@]/.test(text)||/^[\t\r\n]/.test(text))text="'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  };
  const lines=[['学号','姓名',...homeworks.map(item=>`${String(item.assigned_on).slice(0,10)} ${item.title}`)]];
  for(const row of rows)lines.push([row.number||'',row.name||'',...homeworks.map(item=>{
    const entry=row.cells.get(item.id);
    return entry?formatCell(entry):'非目标';
  })]);
  return lines.map(line=>line.map(cell).join(',')).join('\r\n')+'\r\n';
}
