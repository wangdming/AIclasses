// Compare the version from the editor and the version at the final database write.
export const editConflict=()=>{throw Object.assign(new Error('内容已更新，请保留输入，重新打开核对最新记录后再提交'),{status:409});};
export function checkEdit(row,body){
  if(row.edit_version!=null&&body?.editVersion!==row.edit_version)editConflict();
}
export async function writeEdited(db,row,sql,values){
  const result=await db.query(sql+' AND edit_version=$'+(values.length+1)+' RETURNING edit_version',
    [...values,row.edit_version]);
  if(result.rowCount===0)editConflict();
  return result.rows[0]?.edit_version;
}
