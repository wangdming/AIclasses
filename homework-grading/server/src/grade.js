const categories = new Set(['错字','漏字','病句','拼音代字','亮点','书写','其他']);
const severities = new Set(['error','warning','praise']);
const round = x => Math.round(x * 10000) / 10000;
export const isCompositionHomework=homework=>String(homework?.subject||'').trim()==='语文'&&
  /作文|习作/.test(String(homework?.task_type||'').trim());
export function cleanAnchor(value) {
  if (!value || typeof value !== 'object') throw new Error('锚点无效');
  const a = Object.fromEntries(['x','y','w','h'].map(k => [k, Number(value[k])]));
  if (Object.values(a).some(v => !Number.isFinite(v)) || a.x < 0 || a.y < 0 || a.w <= 0 || a.h <= 0 || a.x + a.w > 1.0001 || a.y + a.h > 1.0001) throw new Error('锚点须在原图范围内');
  return Object.fromEntries(Object.entries(a).map(([k,v]) => [k,round(Math.min(1,Math.max(0,v)))]));
}
export function cleanNote(value) {
  const note = String(value ?? '').trim();
  if (!note || note.length > 100) throw new Error('批注长度须为 1—100 字');
  return note;
}
export function cleanCategory(value) {
  if (!categories.has(value)) throw new Error('批注类别无效');
  return value;
}
export function cleanSeverity(value) {
  if (!severities.has(value)) throw new Error('批注级别无效');
  return value;
}
export function cleanResult(value) {
  if (!value || typeof value !== 'object') throw new Error('AI 结果无效');
  const ocrLines=(Array.isArray(value.ocrLines)?value.ocrLines:[]).slice(0,120).flatMap(row=>{
    try { return [{text:String(row.text||'').slice(0,300),anchor:cleanAnchor(row.anchor),confidence:Math.min(1,Math.max(0,Number(row.confidence)||0))}]; }
    catch { return []; }
  });
  const annotations=(Array.isArray(value.annotations)?value.annotations:[]).flatMap(row=>{
    try { return [{anchor:cleanAnchor(row.anchor),note:cleanNote(row.note),quote:String(row.quote||'').slice(0,120),suggestion:String(row.suggestion||'').slice(0,120),category:cleanCategory(row.category),severity:cleanSeverity(row.severity),confidence:Math.min(1,Math.max(0,Number(row.confidence)||0))}]; }
    catch { return []; }
  }).sort((a,b)=>a.anchor.y-b.anchor.y);
  return {overallComment:String(value.overallComment||'').slice(0,80),ocrLines,annotations};
}
