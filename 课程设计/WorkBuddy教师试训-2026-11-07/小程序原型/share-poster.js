const WIDTH = 720;
const PADDING = 48;
const TEXT_WIDTH = WIDTH - PADDING * 2;
const COLORS = {ink: '#193a45', muted: '#42616c', teal: '#176f85', line: '#dce9ed'};
const FONT = {heading: '600 46px sans-serif', date: '400 27px sans-serif',
  className: '400 27px sans-serif', subject: '600 28px sans-serif',
  title: '600 34px sans-serif', body: '400 28px sans-serif'};
const SUBJECTS = {chinese: '语文', math: '数学', mathematics: '数学', english: '英语',
  science: '科学', moral: '道德与法治', history: '历史', geography: '地理',
  physics: '物理', chemistry: '化学', biology: '生物', art: '美术', music: '音乐',
  pe: '体育'};

const clean = value => String(value == null ? '' : value).replace(/\r\n?/g, '\n').trim();
const dayLabel = day => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return match ? `${match[1]}年${Number(match[2])}月${Number(match[3])}日` : day;
};
const subjectLabel = value => {
  const code = clean(value);
  return SUBJECTS[code.toLowerCase()] || code || '未标注科目';
};

function buildDailyShare({day, gradeName, className, homeworks}) {
  const content = {
    heading: '每日作业',
    dateLine: '日期：' + dayLabel(clean(day)),
    classLine: '班级：' + [clean(gradeName), clean(className)].filter(Boolean).join(' · '),
    items: (homeworks || []).map((homework, index) => {
      const details = clean(homework.instructions);
      return {id: homework.id, subjectLine: '科目：' + subjectLabel(homework.subject_code || homework.subject),
        titleLine: `${index + 1}. ${clean(homework.title)}`,
        requirements: details ? '要求：' + details : ''};
    })
  };
  content.emptyLine = content.items.length ? '' : '暂无作业';
  const lines = [content.heading, content.dateLine, content.classLine];
  for (const item of content.items) {
    lines.push('', item.subjectLine, item.titleLine);
    if (item.requirements) lines.push(item.requirements);
  }
  if (content.emptyLine) lines.push('', content.emptyLine);
  content.text = lines.join('\n');
  return content;
}

function wrapText(text, maxWidth, measure) {
  const lines = [];
  for (const paragraph of String(text).split('\n')) {
    if (!paragraph) { lines.push(''); continue; }
    let current = '';
    for (const char of Array.from(paragraph)) {
      const next = current + char;
      if (current && measure(next) > maxWidth) { lines.push(current); current = char; }
      else current = next;
    }
    lines.push(current);
  }
  return lines;
}

function layoutPoster(content, measure) {
  const commands = [{kind: 'rect', x: 0, y: 0, width: WIDTH, height: 12, color: COLORS.teal}];
  let y = 46;
  const add = (value, font, lineHeight, color, x = PADDING, width = TEXT_WIDTH) => {
    for (const line of wrapText(value, width, text => measure(font, text))) {
      if (line) commands.push({kind: 'text', text: line, font, color, x, y});
      y += lineHeight;
    }
  };
  add(content.heading, FONT.heading, 62, COLORS.ink);
  y += 14;
  add(content.dateLine, FONT.date, 42, COLORS.muted);
  add(content.classLine, FONT.className, 42, COLORS.muted);
  y += 20;
  commands.push({kind: 'rect', x: PADDING, y, width: TEXT_WIDTH, height: 2, color: COLORS.line});
  y += 34;
  if (content.emptyLine) add(content.emptyLine, FONT.body, 43, COLORS.muted);
  for (const [index, item] of content.items.entries()) {
    commands.push({kind: 'rect', x: PADDING, y: y + 2, width: 6, height: 29, color: COLORS.teal});
    add(item.subjectLine, FONT.subject, 43, COLORS.teal, PADDING + 20, TEXT_WIDTH - 20);
    y += 7;
    add(item.titleLine, FONT.title, 49, COLORS.ink);
    if (item.requirements) {
      y += 7;
      add(item.requirements, FONT.body, 43, COLORS.muted);
    }
    y += 28;
    if (index < content.items.length - 1) {
      commands.push({kind: 'rect', x: PADDING, y, width: TEXT_WIDTH, height: 2, color: COLORS.line});
      y += 34;
    }
  }
  return {width: WIDTH, height: Math.ceil(y + 28), commands};
}

function drawPoster(ctx, layout) {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, layout.width, layout.height);
  ctx.textBaseline = 'top';
  for (const command of layout.commands) {
    ctx.fillStyle = command.color;
    if (command.kind === 'rect') ctx.fillRect(command.x, command.y, command.width, command.height);
    else { ctx.font = command.font; ctx.fillText(command.text, command.x, command.y); }
  }
}

module.exports = {buildDailyShare, layoutPoster, drawPoster, wrapText};
