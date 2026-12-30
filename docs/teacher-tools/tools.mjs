// One assignment per run. No network, persistence or external dependencies.
function id(raw) {
  const s = raw.toUpperCase();
  if (!/^[A-Za-z0-9_-]{1,16}$/.test(raw))
    throw Error('请用 1 至 16 位字母、数字、短横线或下划线作代号，不要输入姓名。');
  return s;
}
const split = s => s.split(/[\s,，、;；]+/).filter(Boolean);
const codes = s => new Set(split(s).map(id));
const percent = (n, total) => total ? (100*n/total).toFixed(1)+'%' : '—';

export function reconcile({roster, ontime='', late='', paper='', exempt=''}) {
  const all = codes(roster);
  if (!all.size) throw Error('请先填写班级代号。');
  const [early, after, written, waived] = [ontime,late,paper,exempt].map(codes);
  const received = new Set([...early,...after,...written]);
  const outside = [...new Set([...received,...waived])].filter(k => !all.has(k));
  const conflicts = [...all].filter(k => waived.has(k) && received.has(k));
  if (outside.length || conflicts.length)
    throw Error([outside.length && '名单外代号 '+outside.join('、'),
                 conflicts.length && '同时免交和已交 '+conflicts.join('、')].filter(Boolean).join('。')+'。核对后再统计。');
  const due = all.size - waived.size;
  const missing = [...all].filter(k => !waived.has(k) && !received.has(k));
  const makeup = [...after].filter(k => !early.has(k) && !written.has(k));
  const overlap = [...after].filter(k => written.has(k) && !early.has(k));
  return {due, received:received.size, exempt:waived.size, makeup, overlap, missing,
          completion:percent(received.size,due)};
}

function points(s, min) {
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(s) || Number(s)<min)
    throw Error('请填写有效分数，最多四位整数、两位小数。');
  return Math.round(Number(s)*100);
}
export function summarize({rows, maximum='100'}) {
  const max = points(maximum, 0.01);
  const seen = new Set(), pending = [], counts = new Map();
  let sum = 0;
  rows.split(/\r\n?|\n/).forEach((line,i) => {
    if (!line.trim()) return;
    try {
      const [key, score, ...wrong] = split(line);
      const k = id(key || '');
      if (seen.has(k)) throw Error('代号重复，请合并同一人的记录。');
      seen.add(k);
      if (score === '待核' && !wrong.length) { pending.push(k); return; }
      const n = points(score, 0);
      if (n>max) throw Error('得分超过满分。');
      sum += n;
      for (const q of new Set(wrong.map(v => {
        if (!/^\d{1,4}$/.test(v) || Number(v)===0) throw Error('错题号请用 1 至 9999 的整数。');
        return Number(v);
      }))) counts.set(q, (counts.get(q)||0)+1);
    } catch (e) { throw Error('第 '+(i+1)+' 行，'+e.message); }
  });
  if (!seen.size) throw Error('请先填写代号和分数。');
  const graded = seen.size - pending.length;
  const wrong = [...counts].sort((a,b)=> b[1]-a[1] || a[0]-b[0]);
  return {graded, pending, mean:graded ? (Math.round(sum/graded)/100).toFixed(2) : '—', wrong};
}
