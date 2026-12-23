import {validateTimedWindow} from '../server/src/timed-grouping.js';

export async function groupTimedWindowWithRecovery({count,subjectCode,classify}){
  if(subjectCode&&subjectCode!=='chinese')throw new Error('此科目已暂停');
  return validateTimedWindow(await classify(0,count,null),count);
}
