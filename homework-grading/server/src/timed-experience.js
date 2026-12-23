// 经验。The only material the worker can consume is the reviewed, versioned
// catalogue below. No queries, archived answers or free text from teachers.
import {createHash} from 'node:crypto';
export const catalogue=Object.freeze([
  ['print','read','active','以空白底稿区分印刷示例与新增手写，内容相同仍须检查是否有手写照抄。'],
  ['continuation','read','active','栏线不代表作答结束。结合答题线、笔迹及相邻题起点核对栏外折行和下一栏，不能并入邻题。'],
  ['continuation_location','read','active','多处作答时按原题的答题线逐处取证，跨栏确认续答属于本题后标实际笔迹，不默认选首框。'],
  ['fill_slots','read','active','多空填词按印刷空位顺序逐个识别，保留空缺位置，明确未作答写未填写，各空用分号隔开。'],
  ['fill_points','score','active','多空填词逐空对照标准，各空作答和参考词均按原顺序用分号分隔。按本卷细则逐空计分并核对总和，权重不明不得假设等分。'],
  ['revision','read','active','只采纳未划销的最终答案。原选项划销后查括号外和题号旁的改选，冲突不猜。'],
  ['imitation','score','active','仿写分别检查题干指定的对象、句式和表达，单项满足不能代替其余要求。按本卷细则给分。'],
  ['rhetoric','score','active','反问改写核对原意、语气和实际标点，未看清结尾不等于没有标点。'],
  ['editing','score','candidate','修改符号与修改内容分开核对，具体符号定义等教师确认。'],
  ['choice_shape','read','candidate','形似非选项字母时检查是否为改写，不能仅凭排除法确定最终选项。']
].map(Object.freeze));
export const version='cn1-'+createHash('sha256').update(JSON.stringify(catalogue)).digest('hex').slice(0,16);
export const hint=stage=>catalogue.filter(([,s,status])=>s===stage&&status==='active').map(r=>r[3]).join('');
export const categories=['editing','essay','choice','continuation','imitation','rhetoric','revision','other','identity','location','print','coverage'];
export const outcomes=['match','raised','lowered','missing','confirmed','observed'];
export function topic(row={}){
  const prompt=String(row.prompt||'');
  if(row.isComposition)return 'essay';
  if(/修改符号|修改病句|修改下面|修改下列|语病/.test(prompt))return 'editing';
  if(/仿写|仿照|仿造/.test(prompt))return 'imitation';
  if(/反问|增强语气/.test(prompt))return 'rhetoric';
  if(/选出|一项|选项|选择/.test(prompt))return 'choice';
  if(row.crossPageNeedsReview||/下一栏|跨栏|折行|续答/.test(row.studentAnswer||''))return 'continuation';
  if(/划销|涂改|改写/.test(row.studentAnswer||''))return 'revision';
  return 'other';
}
export function verdict(machine,score){
  if(!Number.isFinite(score))return 'observed';
  return !Number.isFinite(machine)?'missing':score===machine?'match':score>machine?'raised':'lowered';
}
export function signal({topic:category,version:release,outcome}){
  if(!categories.includes(category)||!outcomes.includes(outcome)||!(/^(?:archive-v1|legacy|cn1-[0-9a-f]{16})$/.test(release)))
    throw Error('经验分类无效');
  return [release,category,outcome];
}
export async function accumulate(client,report,row,score){
  const release=/^cn1-[0-9a-f]{16}$/.test(report?.experienceVersion)?report.experienceVersion:'legacy';
  const args=signal({version:release,topic:topic(row),outcome:verdict(row.awardedScore,score)});
  await client.query(`INSERT INTO chinese_grading_experience (edition, topic, outcome, samples)
    VALUES ($1,$2,$3,1) ON CONFLICT (${client.workspace?'workspace_id,':''}edition,topic,outcome)
    DO UPDATE SET samples=chinese_grading_experience.samples+1`,args);
}
// Watch reviewed cases only. No automatic promotion or change of scores.
export function reviewSignals(rows){
  const groups=new Map();
  for(const r of rows){
    const [release,category,outcome]=signal({version:r.edition,topic:r.topic,outcome:r.outcome});
    const key=release+'/'+category;
    const g=groups.get(key)||{version:release,topic:category,reviews:0,changed:0,missing:0,observed:0};
    const n=Number(r.samples);
    if(!Number.isSafeInteger(n)||n<1)throw Error('经验统计无效');
    if(outcome==='observed'||outcome==='confirmed')g.observed+=n;
    else if(outcome==='missing')g.missing+=n;
    else{g.reviews+=n;if(outcome!=='match')g.changed+=n;}
    groups.set(key,g);
  }
  return [...groups.values()].map(g=>({...g,status:g.missing>0||g.changed>=3?'待复核':'积累中'}));
}
export async function observe(client,report,rows){
  if(report.experienceVersion!==version)return;
  const counts=[['location',report.locationGaps?.length],['coverage',rows.filter(r=>r.awardedScore==null).length],
    ['print',report.answerEvidenceSummary?.printed],['continuation',report.answerEvidenceSummary?.conflict]];
  for(const [category,n] of counts){
    if(!Number.isSafeInteger(n)||n<=0||n>rows.length)continue;
    await client.query(`INSERT INTO chinese_grading_experience (edition,topic,outcome,samples)
      VALUES ($1,$2,'observed',$3) ON CONFLICT (${client.workspace?'workspace_id,':''}edition,topic,outcome)
      DO UPDATE SET samples=chinese_grading_experience.samples+EXCLUDED.samples`,[version,category,n]);
  }
}
