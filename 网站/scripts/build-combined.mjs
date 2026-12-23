import { writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const site = dirname(dirname(fileURLToPath(import.meta.url)));
const out = join(site, 'src/decks/combined.html');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

const policies = JSON.parse(await readFile(new URL('../src/decks/support-policies.json', import.meta.url), 'utf8'));
const localEducationIds = ['15', '04', '48', '88', '52'];
const localEducation = localEducationIds.map(id => policies.find(p => p.id === id));
const localEnterprise = policies.filter(p => !['江苏省', '国家'].includes(p.area) && !localEducationIds.includes(p.id));
const jiangsu = policies.filter(p => p.area === '江苏省');
const national = policies.filter(p => p.area === '国家');
if (localEducation.some(p => !p) || localEducation.length + localEnterprise.length + jiangsu.length + national.length !== policies.length) throw new Error('Policy grouping is incomplete');
const cases = JSON.parse(await readFile(new URL('../src/decks/progress-cases.json', import.meta.url), 'utf8'));
const students = [
  ['初中 AI 编程：可信文化问答助手', 'course-code', '从 Python 基础出发，训练小型文本分类器；只有核准问法与审核卡匹配、模型主题一致才回答，用新题测试拒答。', '初一至初三 · 24 次逐课教案 · 待试教验证', '/docs/programming.html'],
  ['AI 绘画：苏州四季明信片', 'course-art', '先画草图并写自己的故事。比较生成画面，修改细节，说明素材来源。', '小学中高段 · 8 次候选试教 · 插画为设计示意', '/docs/painting.html'],
  ['AI 音乐：苏州四季声景', 'course-music', '设计节奏与音乐动机。试听不同伴奏，完成剪辑并解释自己的选择。', '小学高段 · 10 次候选试教 · 插画为设计示意', '/docs/music.html'],
  ['AI 视频：脚本与分镜', 'course-video', '拟探索短视频项目：构思脚本，绘制分镜，核验素材授权，再完成受控生成与剪辑。', '方向构想 · 尚无正式课次、教案或试教结果 · 插画为设计示意', '/decks/ai-courses.html#slide-6'],
];
const teachers = [
  ['蛾术时修：作业与考试材料处理', 'teacher-paper', '教师输入范围与要求，审核生成草案。上传照片后，系统目标是提取答案，供教师对照原卷修正。', '本机模拟原型 · 真实 OCR 服务尚未接通 · 画面为示意'],
  ['逐题反馈与学情', 'teacher-insights', '批改、评分和错因只提供建议。教师确认后才记入历史，个人与班级学情也需依据多次记录。', 'AI 批改、错因及学情推理未接通 · 匿名模拟画面'],
  ['当前完成度与试点前提', '', '已有本机页面及 JSON 导入接口。下一步需联调真实推理链，并完成学校授权、数据保护和教师复核流程。', '未接真实学生数据或学校系统；当前可确认政府补助为 0 元。'],
];

const slides = [];
const add = (cls, label, body) => slides.push(`<section class="slide ${cls}" id="slide-${slides.length + 1}" ${slides.length ? 'hidden ' : ''}aria-label="${esc(label)}"><div class="slide-content">${body}</div></section>`);
const section = (num, title, body, note) => add('blue combined-section', title, `<div class="slide-kicker">${num} / 合辑演讲稿</div><h1>${esc(title)}</h1><p>${esc(body)}</p><div class="slide-foot"><span>${esc(note)}</span></div>`);
const evidence = (entry, type, i, total) => { const {title, image, support: statement, status, url} = Array.isArray(entry) ? {title:entry[0],image:entry[1],support:entry[2],status:entry[3],url:entry[4]} : entry; return add('paper combined-evidence', title, `<div class="slide-kicker">${type} ${String(i + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}</div><h2>${esc(title)}</h2><div class="evidence-grid"><div class="evidence-copy" style="grid-column:1/-1"><strong>${esc(statement)}</strong><p>${esc(status)}</p><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">打开来源原文 ↗</a></div></div><div class="slide-foot"><span>资料整理：2026-11-12 · 内容与适用条件以来源原文为准</span><span>${String(slides.length + 1).padStart(2, '0')}</span></div>`); };
const feature = ([title, image, body, status, url], type, i, total) => add('blue combined-feature', title, `<div class="slide-kicker">${type} ${String(i + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}</div><div class="slide-grid"><div class="slide-copy"><h2>${esc(title)}</h2><p>${esc(body)}</p><span class="status">${esc(status)}</span>${url ? `<a class="feature-link" href="${esc(url)}">查看详细方案 ↗</a>` : ''}</div>${image ? `<div class="visual"><img src="/decks/assets/${esc(image)}.svg" alt="${esc(title)}设计示意"></div>` : '<div class="feature-empty" aria-hidden="true">教师审核<br>教师确认<br>教师负责</div>'}</div><div class="slide-foot"><span>苏州地区师生 AI 课程与工具研究</span><span>${String(slides.length + 1).padStart(2, '0')}</span></div>`);

section('00', 'AI 教育政策、社会进展与师生课程方案', '政策依据 · 社会与学校进展 · 学生课程 · 教师工具', '2026.11 · 研究与设计展示');
section('01', '政策依据', '先看苏州教育，再看企业支持，最后看江苏与国家', `本次收录${policies.length}份相关文件；综合性文件按本页重点条款归类。`);
section('01A', '苏州市教育相关文件', '课程建设、教师培养与教育应用场景', `${localEducation.length}份文件；其中综合行动方案按教育条款展示。`);
localEducation.forEach((p, i) => evidence(p, '苏州教育相关文件', i, localEducation.length));
section('01B', '苏州市企业相关文件', '企业创新、算力使用与应用场景', `${localEnterprise.length}份市级及区县文件；资格、金额和申报窗口以原文为准。`);
localEnterprise.forEach((p, i) => evidence(p, '苏州企业相关文件', i, localEnterprise.length));
jiangsu.forEach((p, i) => evidence(p, '江苏省支持文件', i, jiangsu.length));
national.forEach((p, i) => evidence(p, '国家支持文件', i, national.length));
add('paper combined-boundaries', '实施边界', `<div class="slide-kicker">规范与限制 / 一页概览</div><h2>实施边界</h2><div class="boundary-lines"><p>小学阶段不安排学生独自使用开放式内容生成功能。</p><p>教师复核AI生成内容与评分建议，保留最终教学判断。</p><p>真实学生信息、作业照片和学校资料须取得授权并保护隐私。</p><p>产业支持需符合主体、支出和申报条件；本项目已确认补助为0元。</p></div><div class="slide-foot"><span>依据：学生使用指南、教师应用指引、个人信息保护法及各政策申报规则。<a href="https://www.cse.edu.cn/index/detail.html?category=31&id=4242" target="_blank" rel="noopener">查看指引 ↗</a></span><span>${String(slides.length + 1).padStart(2, '0')}</span></div>`);
section('02', '社会与学校进展', '公开案例显示课程与赛事活动已在发展', '外部学校案例与本项目的课程设计成果分开陈述。');
cases.forEach((c, i) => evidence(c, '社会进展', i, cases.length));
section('03', '学生课程与教师工具', '当前是课程设计与本机模拟原型', '三门学生课程已有首轮试教方案；视频仍是方向构想。教师工具核心 AI 链尚未接通。');
students.forEach((c, i) => feature(c, '学生课程', i, students.length));
teachers.forEach((c, i) => feature(c, '教师工具', i, teachers.length));
add('blue combined-section', '下一步', `<div class="slide-kicker">下一步 / 验证</div><h1>用试教和教师试训验证</h1><p>学生看个人新题、作品修改和答辩。教师看真实工作耗时、复核负担和反馈质量。</p><div class="slide-foot"><span>所有课程与工具仍须按政策、素材授权和未成年人数据要求实施。</span><span>${String(slides.length + 1).padStart(2, '0')}</span></div>`);

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="政策、社会进展、AI学生课程和蛾术时修教师工具合辑演讲稿"><title>AI教育政策与师生课程 · 合辑演讲稿</title><link rel="stylesheet" href="/decks/deck.css"><link rel="stylesheet" href="/decks/combined.css"><script src="/decks/deck.js" defer></script></head><body><div class="deck-shell"><header class="deck-bar"><div class="deck-bar-left"><a class="deck-home" href="/" aria-label="关闭演讲稿，回到网站首页">← 首页</a></div><div class="deck-bar-right"><a class="deck-switch" href="/decks/ai-courses.html">学生版 ↗</a><a class="deck-switch" href="/decks/eshuxiushi.html">教师版 ↗</a><span class="deck-count" data-counter>01 / ${slides.length}</span></div></header><main class="deck-main" aria-label="AI教育政策与师生课程合辑演讲稿">${slides.join('\n')}</main><nav class="deck-controls" aria-label="幻灯片控制"><button type="button" data-prev aria-label="上一页">← 上一页</button><div class="progress-track" role="presentation"><div class="progress-bar" data-progress></div></div><button type="button" data-next aria-label="下一页">下一页 →</button><span class="hint">方向键翻页 · 可打印为横向 PDF</span></nav></div></body></html>`;
await writeFile(out, html);
console.log(`Generated ${slides.length} combined slides`);
