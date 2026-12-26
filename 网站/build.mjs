import { readFile, writeFile, mkdir, copyFile, cp, readdir, rm } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { marked } from 'marked';
import './scripts/build-combined.mjs';
import { metadata, intro, product, productPath, company, robots, sitemap } from './scripts/public-pages.mjs';

const siteDir = dirname(fileURLToPath(import.meta.url));
const projectDir = resolve(siteDir, '..');
const outDir = join(siteDir, 'dist');
const docsDir = join(outDir, 'docs');
const materialsDir = join(outDir, 'materials');
const assetVersion = async name => createHash('sha256').update(await readFile(join(siteDir, 'src', name))).digest('hex').slice(0, 10);
const styleVersion = await assetVersion('style.css');
const scriptVersion = await assetVersion('site.js');
const minimalVersion = await assetVersion('minimal.css');
const glassVersion = await assetVersion('glass.css');
const componentsVersion = await assetVersion('ui-components.css');
const microVersion = await assetVersion('micro-interactions.js');
const pageTitleVersion = await assetVersion('grading/page-title.js');
const componentsDemoVersion = await assetVersion('components-demo.js');
const accountsStyleVersion = await assetVersion('grading/accounts.css');
const workspaceStyleVersion = await assetVersion('grading/workspace.css');
const accountsAdminScriptVersion = await assetVersion('grading/accounts-admin.js');
const performanceScriptVersion = await assetVersion('grading/performance-view.js');
const aiUsageScriptVersion = await assetVersion('grading/ai-usage-view.js');
const compositionStyleVersion = await assetVersion('grading/composition.css');
const timedPdfLayoutVersion = await assetVersion('grading/timed-pdf-layout.js');
const compositionPdfVersion = createHash('sha256')
  .update(await readFile(join(siteDir, 'src/grading/composition-pdf.js')))
  .update(timedPdfLayoutVersion).digest('hex').slice(0, 10);
const compositionPreviewVersion = await assetVersion('grading/composition-preview.js');
const compositionScriptVersion = createHash('sha256')
  .update(await readFile(join(siteDir, 'src/grading/composition.js')))
  .update(compositionPdfVersion).update(compositionPreviewVersion).digest('hex').slice(0, 10);
const schoolAdminScriptVersion = await assetVersion('grading/school-admin.js');
const schoolAdminStyleVersion = await assetVersion('grading/school-admin.css');
const gradingStyleVersion = await assetVersion('grading/grading.css');
const adminStyleVersion = await assetVersion('grading/admin.css');
const adminScriptVersion = await assetVersion('grading/admin.js');
const draftsStyleVersion = await assetVersion('grading/drafts.css');
const draftsScriptVersion = await assetVersion('grading/drafts.js');
const teacherFeatureScriptVersion = await assetVersion('grading/teacher-feature.js');
const subjectControlsVersion = await assetVersion('grading/subject-controls.js');
const teacherClassOrderVersion = await assetVersion('grading/teacher-class-order.js');
const teacherScriptVersion = await assetVersion('grading/teacher.js');
const teacherRosterStyleVersion = await assetVersion('grading/teacher-roster.css');
const accountScriptVersion = await assetVersion('grading/account.js');
const teacherFeatureStyleVersion = await assetVersion('grading/teacher-feature.css');
const teacherShellScriptVersion = await assetVersion('grading/teacher-shell.js');
const teacherShellStyleVersion = await assetVersion('grading/teacher-shell.css');
const inkSource = await readFile(join(projectDir, 'homework-grading/server/src/answer-ink.js'), 'utf8');
const inkVersion = createHash('sha256').update(inkSource).digest('hex').slice(0, 10);
const gradingScriptVersion = createHash('sha256').update(inkVersion).update(await assetVersion('grading/grading.js')).digest('hex').slice(0,10);
const timedHomeworkScriptVersion = createHash('sha256')
  .update(await readFile(join(siteDir, 'src/grading/timed-homework.js')))
  .update(inkVersion).update(compositionPdfVersion).digest('hex').slice(0, 10);
const timedHomeworkStyleVersion = await assetVersion('grading/timed-homework.css');
const assignmentsScriptVersion = await assetVersion('grading/assignments.js');
const assignmentsStyleVersion = await assetVersion('grading/assignments.css');
const studentEvidenceScriptVersion = await assetVersion('grading/student-evidence.js');
const studentEvidenceStyleVersion = await assetVersion('grading/student-evidence.css');
const rosterSearchVersion = await assetVersion('grading/roster-search.js');
const talkRecordsScriptVersion = await assetVersion('grading/talk-records.js');
const talkRecordsStyleVersion = await assetVersion('grading/talk-records.css');
const deckStyleVersion = await assetVersion('decks/deck.css');
const productDeckStyleVersion = await assetVersion('decks/keyeshixiu.css');
const productDeckScriptVersion = await assetVersion('decks/keyeshixiu.js');
const combinedStyleVersion = await assetVersion('decks/combined.css');
const deckScriptVersion = await assetVersion('decks/deck.js');
const policies = JSON.parse(await readFile(join(siteDir, 'src/decks/support-policies.json'), 'utf8'));
const progressCases = JSON.parse(await readFile(join(siteDir, 'src/decks/progress-cases.json'), 'utf8'));
const educationPolicyIds = ['15', '04', '48', '88', '52'];
const policyGroups = [
  { id: 'suzhou-education', title: '苏州教育相关文件', items: educationPolicyIds.map(id => policies.find(p => p.id === id)) },
  { id: 'suzhou-enterprise', title: '苏州企业相关文件', items: policies.filter(p => !['江苏省', '国家'].includes(p.area) && !educationPolicyIds.includes(p.id)) },
  { id: 'jiangsu', title: '江苏省支持文件', items: policies.filter(p => p.area === '江苏省') },
  { id: 'national', title: '国家支持文件', items: policies.filter(p => p.area === '国家') },
];
if (policyGroups.flatMap(group => group.items).length !== policies.length || policyGroups.some(group => group.items.some(item => !item))) throw new Error('Policy groups are incomplete');
if (policies.length !== 25 || progressCases.length !== 6) throw new Error('Evidence collection is incomplete');

const docs = [
  { id: 'ai-value-xigua', file: '调研/西瓜创客直播页面学AI价值主张整理-2026-11-04.md', group: '价值', title: '西瓜创客直播页：学 AI 的价值主张', desc: '逐页整理机构宣传中的技术趋势、六项能力、AI 辅学方法与升学话术，并标明证据边界。', date: '2026-11-04' },
  { id: 'thinking', file: '课程设计/课程制定思路.md', group: '思路', title: '课程制定思路', desc: '独立判断、同伴协作和审慎的人机协作如何分别培养与验证。', date: '2026-10-29' },
  { id: 'design-validation', file: '课程设计/苏州师生AI课程专业设计与验证总方案-2026-11-04.md', group: '思路', title: '苏州师生 AI 课程设计与验证总方案', desc: '需求调查、学生与教师试训原型、学习评价和扩展决策。', date: '2026-11-04' },
  { id: 'four-stages', file: '课程设计/四阶段AI项目课程方案-2026-10-29.md', group: '课程', title: '苏州四阶段 AI 项目课程', desc: '从小学低段到高中，每阶段一门项目课；小学高段与初中优先试教。', date: '2026-11-04' },
  { id: 'programming', file: '课程设计/初中AI编程-可信文化问答助手24次首轮试教方案-2026-11-25.md', group: '课程', title: '初中 AI 编程：可信文化问答助手', desc: '24 次逐课教案：程序员教师带学生编程、训练小模型，搭建核准问法和审核卡的本机闭集问答；每两次留学习证据。', date: '2026-11-25' },
  { id: 'programming-offline', file: '课程设计/初中AI编程-可信文化问答助手线下24次实施教案-2026-11-25.md', group: '课程', title: '初中 AI 编程：线下 24 次实施教案', desc: '同目标同证据的教室实施版：纸卡预测、现场代码、个人练习与同伴互测。', date: '2026-11-25' },
  { id: 'programming-evidence', file: '调研/初中AI编程课程设计证据补查-2026-11-25.md', group: '资料', type: '学习依据', title: '初中 AI 编程课程设计证据补查', desc: '政策、学习科学、技术试验和课次数判断的依据与边界。', date: '2026-11-25' },
  { id: 'programming-audit', file: '课程设计/初中AI编程-程序员教师与可控AI技术复核-2026-11-25.md', group: '资料', type: '学习依据', title: '初中 AI 编程：程序员教师与可控 AI 技术复核', desc: '逐项检查目标、课时、材料、参考程序与上线边界。', date: '2026-11-25' },
  { id: 'programming-readiness', file: '课程设计/初中AI编程-教师材料与开课验收清单-2026-11-25.md', group: '资料', type: '教师教学', title: '初中 AI 编程：教师材料与开课验收清单', desc: '逐节列出应备材料、现有与缺口、实机预检和个人证据；附家长证据卡与封存题设计模板。', date: '2026-11-25' },
  { id: 'programming-reference', file: '课程设计/初中AI编程-教学参考实现/README.md', group: '资料', type: '学习依据', title: '初中 AI 编程教学参考实现说明', desc: '闭集问答与分类器否决的本机参考代码、检查方法和局限。', date: '2026-11-25' },
  { id: 'programming-courseware', file: '课程设计/初中AI编程-课堂课件形态与24节制作蓝图-2026-11-25.md', group: '资料', type: '教师教学', title: '初中 AI 编程：课堂课件形态与 24 次制作蓝图', desc: '互动投屏、真实代码练习和证据卡的逐次设计；附三场景互动样章。', date: '2026-11-25' },
  { id: 'programming-scripts', file: '课件/初中AI编程-线上线下24次讲师演讲稿-2026-11-25.md', group: '资料', type: '教师教学', title: '初中 AI 编程：线上线下 24 次讲师演讲稿', desc: '分别提供线上和线下逐课口播、课堂动作与真实演示边界。', date: '2026-11-25' },
  { id: 'painting', file: '课程设计/AI绘画-苏州四季故事明信片首轮试教方案-2026-11-02.md', group: '课程', title: 'AI 绘画：苏州四季故事明信片', desc: '8 次候选试教：构思、生成、甄别、修改与署名。', date: '2026-11-04' },
  { id: 'music', file: '课程设计/AI音乐-苏州四季声景首轮试教方案-2026-11-02.md', group: '课程', title: 'AI 音乐：苏州四季声景', desc: '10 次候选试教：观察声音、组织声景与解释创作取舍。', date: '2026-11-04' },
  { id: 'suzhou-schools', file: '调研/苏州学校与全国机构AI课程调研-2026-10-27.md', group: '资料', type: '学校与机构', title: '苏州学校与全国机构 AI 课程调研', desc: '学校案例、机构公开课纲与规模口径。', date: '2026-10-27' },
  { id: 'class-counts', file: '调研/机构AI课程课次数核验-2026-10-29.md', group: '资料', type: '机构课程', title: '机构 AI 课程课次数核验', desc: '区分体验课、编程单元、AI 正课与器材课包。', date: '2026-10-29' },
  { id: 'suzhou-operators', file: '调研/苏州课外培训机构影响力与AI课程核验-2026-10-31.md', group: '资料', type: '机构课程', title: '苏州课外机构与 AI 课程核验', desc: '基于公开证据的机构样本与尚待确认的门店课程。', date: '2026-10-31' },
  { id: 'middle-high-schools', file: '调研/全国初高中校内AI课程开设与内容-2026-11-02.md', group: '资料', type: '学校与机构', title: '全国初高中校内 AI 课程核验', desc: '开课校数的统计缺口、教学内容与课堂例子。', date: '2026-11-02' },
  { id: 'market-map', file: '调研/市售中小学AI相关课程内容全景-2026-11-02.md', group: '资料', type: '机构课程', title: '市售中小学 AI 相关课程全景', desc: '按学生实际任务梳理通识、创作、编程、智能体与模型实验。', date: '2026-11-02' },
  { id: 'python', file: '调研/AI-Python编程课程内容核验-2026-11-02.md', group: '资料', type: '机构课程', title: '“AI Python 编程课”内容核验', desc: '课程名称与实际所教的 Python、AI 调用和模型训练之间的区别。', date: '2026-11-02' },
  { id: 'learning', file: '调研/儿童学习过程与三类AI课程设计依据-2026-11-02.md', group: '资料', type: '学习依据', title: '儿童学习过程与课程设计依据', desc: '学习科学、编程和艺术教育框架及其证据边界。', date: '2026-11-02' },
  { id: 'awards', file: '调研/国际AI认证竞赛与国内升学规则-2026-11-02.md', group: '资料', type: '政策与规则', title: 'AI 认证、竞赛与升学规则核验', desc: '区分行业证书、竞赛、材料审核与正式招生资格。', date: '2026-11-02' },
  { id: 'teachers', file: '调研/中小学教师AI教学需求与应用研究-2026-11-03.md', group: '资料', type: '教师教学', title: '中小学教师 AI 教学需求研究', desc: '从备课到教研的工作链；学科需求仍待苏州教师访谈。', date: '2026-11-03' },
  { id: 'knowledge-base', file: '调研/苏州中小学备课知识库与资料来源调查-2026-11-03.md', group: '资料', type: '教师教学', title: '苏州中小学备课资料与知识库调查', desc: '已存在的公共与校本供给，及待学校试点验证的检索缺口。', date: '2026-11-03' },
];

const fileToUrl = new Map(docs.map(d => [resolve(projectDir, d.file), `/docs/${d.id}.html`]));
fileToUrl.set(resolve(projectDir, '课件/可信文化问答助手-互动课件样章.html'), '/courseware/sample.html');
const policyUrlByFolder = new Map([
  ['01-人工智能加教育行动计划-2026', 'https://www.gov.cn/zhengce/zhengceku/202604/content_7065138.htm'],
  ['02-中小学人工智能通识教育指南-2025', 'https://www.cse.edu.cn/index/detail.html?category=31&id=4240'],
  ['03-江苏省人工智能赋能教育高质量发展行动方案-2025', 'https://jyt.jiangsu.gov.cn/art/2025/5/9/art_58320_11561838.html'],
  ['05-中小学生成式人工智能使用指南-2025', 'https://jyj.linxia.gov.cn/jyj/xxgk/fdzdgknr/zcwj/GJZC/art/2025/art_ec21649bfa774fb28ca73d6c6e287e4c.html'],
  ['06-义务教育信息科技课程标准-2022', 'https://www.moe.gov.cn/srcsite/A26/s8001/202204/W020220420582361024968.pdf'],
  ['07-苏州市科技类校外培训机构准入设立指引-2022', 'https://sst.suzhou.gov.cn/ndaservplat/Apps/psp/index.php?s=%2FHome%2FPolicySearch%2Fpolicydetail%2Fid%2F112038%2Fquery_value1%2Fzone%2Forderway%2Ftime%2Fi%2F3'],
  ['14-数字化赋能教师发展行动通知-2025', 'https://www.moe.gov.cn/srcsite/A10/s7034/202507/t20250704_1196586.html'],
  ['15-苏州市教育人工智能工作领导小组通知-2025', 'https://www.suzhou.gov.cn/szsrmzf/bmwj/202503/52d86ff9aad946b1998ef9e0b836eff9.shtml'],
  ['16-江苏名师空中课堂及苏州线上教育中心通知-2024', 'https://www.suzhou.gov.cn/szsrmzf/bmwj/202407/16bcd4242fce4c99b3f90ed7903399bb.shtml'],
]);
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const docUrl = id => `/docs/${id}.html`;
const nav = (current = '') => `<header class="site-header"><div class="shell nav-shell"><a class="brand" href="/" aria-label="课业时修首页"><img src="/logo.png" alt="" width="30" height="30"><span>课业时修</span></a><button class="menu-toggle" type="button" aria-label="展开导航" aria-expanded="false">菜单 <span aria-hidden="true">☰</span></button><nav class="main-nav" aria-label="主导航"><a href="/#presentations">演讲稿</a><a ${current==='courses'?'aria-current="page"':''} href="/#courses">课程</a><a ${current==='thinking'?'aria-current="page"':''} href="/#approach">设计思路</a><a ${current==='value'?'aria-current="page"':''} href="/#value">价值</a><a ${current==='materials'?'aria-current="page"':''} href="/#materials">资料</a><a href="/grading/teacher.html">教师工作台</a></nav></div></header>`;
const footer = `<footer class="site-footer"><div class="shell">课业时修 · ${company} · 试教方案不构成招生或结课承诺</div></footer>`;
const page = (path, title, description, body, current = '') => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#f5f3ec"><meta name="description" content="${escapeHtml(description)}">${metadata(path, path === '/' ? title : title + ' · 课业时修', description, escapeHtml)}<link rel="stylesheet" href="/style.css?v=${styleVersion}"></head><body>${nav(current)}${body}${footer}<button class="back-to-top" type="button" aria-label="返回顶部" hidden><span aria-hidden="true">↑</span>返回顶部</button><script src="/site.js?v=${scriptVersion}" defer></script></body></html>`;

const recentMaterials = [
  { type: '政策与规则', title: 'AI 教育与企业支持政策资料', desc: '25 份苏州、江苏和国家文件：资料来源、支持内容、适用条件与原文。', date: '2026-11-12', url: '/materials/policies.html' },
  { type: '赛事与实践', title: 'AI 教育赛事与学校实践进展', desc: '6 项赛事、校内活动与能力认证：资料来源、数据口径及核验边界。', date: '2026-11-12', url: '/materials/progress.html' },
];
const research = [...recentMaterials, ...docs.filter(d => d.group === '资料')];
const researchCard = d => `<a class="research-card" data-type="${escapeHtml(d.type)}" href="${d.url ?? docUrl(d.id)}"><span>${escapeHtml(d.type)}</span><h3>${escapeHtml(d.title)}</h3><time>${d.date}</time></a>`;
const policySources = [
  ['“人工智能+教育”行动计划', '教育部等五部门 · 2026', 'https://www.gov.cn/zhengce/zhengceku/202604/content_7065138.htm'],
  ['中小学人工智能通识教育指南', '教育部基础教育教学指导委员会 · 2025；本站依据中国教育学会刊载页', 'https://www.cse.edu.cn/index/detail.html?category=31&id=4240'],
  ['人工智能赋能教育高质量发展行动方案', '江苏省教育厅 · 2025—2027', 'https://jyt.jiangsu.gov.cn/art/2025/5/9/art_58320_11561838.html'],
  ['中小学生成式人工智能使用指南', '教育部基础教育教学指导委员会 · 2025；本站依据临夏州教育局刊载页', 'https://jyj.linxia.gov.cn/jyj/xxgk/fdzdgknr/zcwj/GJZC/art/2025/art_ec21649bfa774fb28ca73d6c6e287e4c.html'],
  ['义务教育信息科技课程标准', '教育部 · 2022；原件为扫描 PDF', 'https://www.moe.gov.cn/srcsite/A26/s8001/202204/W020220420582361024968.pdf'],
  ['数字化赋能教师发展行动通知', '教育部办公厅 · 2025', 'https://www.moe.gov.cn/srcsite/A10/s7034/202507/t20250704_1196586.html'],
];

const evidenceEntry = (item, label) => {
  return `<section class="source-entry"><div class="source-copy" style="grid-column:1/-1"><span class="eyebrow">${escapeHtml(label)}</span><h3>${escapeHtml(item.title)}</h3><p class="source-summary">${escapeHtml(item.support)}</p><p class="source-caveat">${escapeHtml(item.status)}</p><div class="source-actions"><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">打开来源原文 ↗</a></div></div></section>`;
};
const materialPage = (path, title, description, lead, groups) => {
  const toc = groups.map(group => `<a href="#${group.id}">${escapeHtml(group.title)} <span>${group.items.length}</span></a>`).join('');
  const sections = groups.map(group => `<section class="source-group" id="${group.id}"><div class="source-group-head"><h2>${escapeHtml(group.title)}</h2><span>${group.items.length} 项</span></div>${group.items.map(item => evidenceEntry(item, item.sourceType ?? item.area)).join('')}</section>`).join('');
  return page(path, title, description, `<main class="article-page material-page"><div class="shell"><a class="back-link" href="/#materials">← 资料</a><div class="material-intro"><span class="eyebrow">2026-11-12</span><h1>${escapeHtml(title)}</h1><p>${escapeHtml(lead)}</p></div><nav class="material-toc" aria-label="本页分组">${toc}</nav><article class="document material-document">${sections}</article></div></main>`, 'materials');
};

const stages = [
  ['小学一至三年级', '苏州自然观察小帮手', '10 次 × 60 分钟', 'four-stages'],
  ['小学四至六年级', '园林植物识别小站', '12 次 × 75 分钟', 'four-stages'],
  ['初中一至三年级', '可信文化问答助手', '24 次 × 90 分钟', 'programming'],
  ['高中一至三年级', '苏州城市绿地图像分类与责任评估', '16 次 × 90 分钟', 'four-stages'],
];
const stageCard = ([grade,title,schedule,target]) => `<a href="${docUrl(target)}"><small>${grade}</small><h3>${title}</h3><small>${schedule}</small></a>`;

const home = `<main id="top" class="catalog shell">
  ${intro}
  <section id="presentations">
    <h2>演讲稿</h2>
    <div class="catalog-links">
      <a href="/decks/combined.html">政策、进展与师生课程 <small>合辑 · 46 页</small></a>
      <a href="/decks/ai-courses.html">学生课程 <small>8 页</small></a>
      <a href="/decks/keyeshixiu.html">课业时修 <small>教师工具 · 36 页</small></a>
    </div>
  </section>
  <section id="courses">
    <div class="catalog-heading"><h2>课程方案</h2><a href="${docUrl('four-stages')}">四阶段总览</a></div>
    <div class="catalog-stages">${stages.map(stageCard).join('')}</div>
    <div class="catalog-links">
      <a href="${docUrl('painting')}">绘画 · 苏州四季故事明信片 <small>8 次</small></a>
      <a href="${docUrl('music')}">音乐 · 苏州四季声景 <small>10 次</small></a>
      <a href="/courseware/sample.html">初中编程 · 互动课件</a>
      <a href="${docUrl('programming-offline')}">初中编程 · 线下教案</a>
      <a href="${docUrl('programming-scripts')}">初中编程 · 讲师稿</a>
    </div>
    <p>课程与课次待试教验证。小学阶段不安排学生独自使用开放式内容生成功能。</p>
  </section>
  <section id="approach">
    <h2>设计思路</h2>
    <div class="catalog-links">
      <a href="${docUrl('thinking')}">个人判断、小组协作与复盘</a>
      <a href="${docUrl('design-validation')}">师生课程设计与验证</a>
      <a href="/grading/">作文旁批工作台</a>
    </div>
  </section>
  <section id="value">
    <h2>学 AI 的价值</h2>
    <a href="${docUrl('ai-value-xigua')}">西瓜创客宣传主张与证据核对 ↗</a>
    <p>宣传材料中的职业预测、升学承诺和课程成效未经本站验证。</p>
  </section>
  <section id="materials">
    <h2>研究资料</h2>
    <div class="filter-row" role="group" aria-label="筛选资料">
      ${['全部','政策与规则','赛事与实践','学校与机构','机构课程','学习依据','教师教学'].map((t,i)=>`<button class="filter-button${i?'':' active'}" data-filter="${t}" aria-pressed="${!i}">${t}</button>`).join('')}
    </div>
    <div class="catalog-list">${research.map(researchCard).join('')}</div>
    <details class="catalog-sources"><summary>政策原文</summary>
      <ul>${policySources.map(([t,m,u])=>`<li><a href="${u}" target="_blank" rel="noopener noreferrer">${escapeHtml(t)}</a> · ${escapeHtml(m)}</li>`).join('')}</ul>
    </details>
  </section>
</main>`;

await mkdir(docsDir, { recursive: true });
await mkdir(materialsDir, { recursive: true });
await mkdir(join(outDir, 'courseware'), { recursive: true });
await copyFile(resolve(projectDir, '课件/可信文化问答助手-互动课件样章.html'), join(outDir, 'courseware/sample.html'));
await writeFile(join(outDir, 'index.html'), page('/', '课业时修｜教师作业管理、学情分析与中小学 AI 课程', `课业时修由${company}运营，提供课业时修微信小程序介绍、教师工作台入口和中小学 AI 课程方案。`, home));
await writeFile(join(outDir, productPath.slice(1)), page(productPath, '课业时修微信小程序｜作业布置、收交与教师复核', '了解课业时修如何帮助中小学教师布置作业、核对家长提交的照片、复核批改建议和跟踪学生学情。', product));
for (const doc of docs) {
  const sourcePath = resolve(projectDir, doc.file);
  const markdown = await readFile(sourcePath, 'utf8');
  const html = marked.parse(markdown, { gfm: true, walkTokens(token) {
    if (token.type !== 'link' || !token.href || /^(?:https?:|mailto:|#)/i.test(token.href)) return;
    const [pathPart, fragment] = token.href.split('#');
    const resolved = resolve(dirname(sourcePath), decodeURIComponent(pathPart));
    const target = fileToUrl.get(resolved);
    if (target) {
      token.href = target + (fragment ? `#${fragment}` : '');
      return;
    }
    // Keep the citation label without linking to an unpublished local document.
    if (/\.md$/i.test(resolved)) {
      token.type = 'text';
      token.tokens = undefined;
      token.text = escapeHtml(token.text);
      return;
    }
    const relative = resolved.startsWith(projectDir + '/') ? resolved.slice(projectDir.length + 1) : '';
    if (relative.startsWith('纲领性文件/')) {
      const folder = relative.split('/')[1];
      const policyUrl = policyUrlByFolder.get(folder);
      if (policyUrl) token.href = policyUrl;
    }
  }});
  const current = doc.group === '价值' ? 'value' : doc.group === '资料' ? 'materials' : doc.group === '思路' ? 'thinking' : 'courses';
  const backTarget = current === 'thinking' ? 'approach' : current;
  const backLabel = doc.group === '价值' ? '学AI的价值' : doc.group === '资料' ? '资料' : doc.group === '思路' ? '课程思路' : '课程方案';
  const docLabel = doc.group === '价值' ? '机构宣传主张整理' : doc.group === '资料' ? '资料核验记录' : doc.group === '思路' ? '项目课程设计原则' : '项目试教方案';
  const article = `<main class="article-page"><div class="shell"><a class="back-link" href="/#${backTarget}">← 返回${backLabel}</a><div class="article-layout"><article class="document"><div class="document-label">${docLabel} · ${doc.date}</div>${html}</article></div></div></main>`;
  await writeFile(join(docsDir, `${doc.id}.html`), page(docUrl(doc.id), doc.title, doc.desc, article, current));
}
await writeFile(join(materialsDir, 'policies.html'), materialPage('/materials/policies.html',
  'AI 教育与企业应用政策资料',
  '25份苏州、江苏与国家的AI教育及企业应用相关政策资料，附资料来源、摘要和原文。',
  '按苏州教育、苏州企业、江苏省和国家四组整理。包含正式政策、场景征集与申报通知；资料整理于2026年11月12日。每条“支持内容”是本站概括，文件效力、资格、金额和申报时限以来源原文为准。本清单不是全国政策全量，也不表示本项目已经获得扶持。',
  policyGroups,
));
await writeFile(join(materialsDir, 'progress.html'), materialPage('/materials/progress.html',
  'AI 教育赛事与学校实践进展',
  '6项苏州及全国AI教育赛事、校内活动与能力认证资料，附资料来源、数据口径和原文。',
  '按苏州本地和全国范围整理六项公开材料，资料整理于2026年11月12日。比赛规模、学校活动和社会化认证是外部进展，不代表本项目的教学成效；报名、入围、获奖和获得评级的人数不能混用。',
  [
    { id: 'suzhou-progress', title: '苏州本地', items: progressCases.slice(0, 4) },
    { id: 'national-progress', title: '全国范围', items: progressCases.slice(4) },
  ],
));
await copyFile(join(siteDir, 'src', 'style.css'), join(outDir, 'style.css'));
await copyFile(join(siteDir, 'src', 'site.js'), join(outDir, 'site.js'));
await copyFile(join(siteDir, 'src', 'minimal.css'), join(outDir, 'minimal.css'));
await copyFile(join(siteDir, 'src', 'glass.css'), join(outDir, 'glass.css'));
await copyFile(join(siteDir, 'src', 'ui-components.css'), join(outDir, 'ui-components.css'));
await copyFile(join(siteDir, 'src', 'micro-interactions.js'), join(outDir, 'micro-interactions.js'));
await copyFile(join(siteDir, 'src', 'components.html'), join(outDir, 'components.html'));
await copyFile(join(siteDir, 'src', 'components-demo.js'), join(outDir, 'components-demo.js'));
await rm(join(outDir, 'decks'), { recursive: true, force: true });
await cp(join(siteDir, 'src', 'decks'), join(outDir, 'decks'), { recursive: true, force: true });
await rm(join(outDir, 'grading'), { recursive: true, force: true });
await cp(join(siteDir, 'src', 'grading'), join(outDir, 'grading'), { recursive: true, force: true });
const compositionPdfOut = join(outDir, 'grading', 'composition-pdf.js');
await writeFile(compositionPdfOut, (await readFile(compositionPdfOut, 'utf8'))
  .replace("'./timed-pdf-layout.js'", `'./timed-pdf-layout.js?v=${timedPdfLayoutVersion}'`));
const compositionOut = join(outDir, 'grading', 'composition.js');
await writeFile(compositionOut, (await readFile(compositionOut, 'utf8'))
  .replace("'./composition-pdf.js'", `'./composition-pdf.js?v=${compositionPdfVersion}'`)
  .replace("'./composition-preview.js'", `'./composition-preview.js?v=${compositionPreviewVersion}'`));
await writeFile(join(outDir, 'grading', 'answer-ink.js'), inkSource);
for (const name of ['timed-homework.js', 'grading.js']) {
  const target = join(outDir, 'grading', name);
  await writeFile(target, (await readFile(target, 'utf8'))
  .replace("import('./answer-ink.js')", `import('./answer-ink.js?v=${inkVersion}')`)
  .replace("import('./composition-pdf.js')", `import('./composition-pdf.js?v=${compositionPdfVersion}')`));
}
await mkdir(join(outDir, 'grading', 'vendor'), { recursive: true });
for (const file of ['pdf.mjs', 'pdf.worker.mjs']) {
  await copyFile(join(siteDir, 'node_modules', 'pdfjs-dist', 'legacy', 'build', file), join(outDir, 'grading', 'vendor', file));
}
await copyFile(join(siteDir,'node_modules','chart.js','dist','chart.umd.js'),join(outDir,'grading','vendor','chart.umd.js'));
for (const entry of await readdir(join(outDir, 'grading'), { withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
  const target = join(outDir, 'grading', entry.name);
  const html = await readFile(target, 'utf8');
  await writeFile(target, html
    .replace(/\/grading\/accounts\.css(?:\?v=[^"']*)?/g, `/grading/accounts.css?v=${accountsStyleVersion}`)
    .replace(/\/grading\/workspace\.css(?:\?v=[^"']*)?/g, `/grading/workspace.css?v=${workspaceStyleVersion}`)
    .replace(/\/grading\/teacher-feature\.css(?:\?v=[^"']*)?/g, `/grading/teacher-feature.css?v=${teacherFeatureStyleVersion}`)
    .replace(/\/grading\/teacher-feature\.js(?:\?v=[^"']*)?/g, `/grading/teacher-feature.js?v=${teacherFeatureScriptVersion}`)
    .replace(/\/grading\/subject-controls\.js(?:\?v=[^"']*)?/g, `/grading/subject-controls.js?v=${subjectControlsVersion}`)
    .replace(/\/grading\/teacher-class-order\.js(?:\?v=[^"']*)?/g, `/grading/teacher-class-order.js?v=${teacherClassOrderVersion}`)
    .replace(/\/grading\/teacher\.js(?:\?v=[^"']*)?/g, `/grading/teacher.js?v=${teacherScriptVersion}`)
    .replace(/\/grading\/teacher-roster\.css(?:\?v=[^"']*)?/g, `/grading/teacher-roster.css?v=${teacherRosterStyleVersion}`)
    .replace(/\/grading\/account\.js(?:\?v=[^"']*)?/g, `/grading/account.js?v=${accountScriptVersion}`)
    .replace(/\/grading\/teacher-shell\.css(?:\?v=[^"']*)?/g, `/grading/teacher-shell.css?v=${teacherShellStyleVersion}`)
    .replace(/\/grading\/teacher-shell\.js(?:\?v=[^"']*)?/g, `/grading/teacher-shell.js?v=${teacherShellScriptVersion}`)
    .replace(/\/grading\/timed-homework\.js(?:\?v=[^"']*)?/g, `/grading/timed-homework.js?v=${timedHomeworkScriptVersion}`)
    .replace(/\/grading\/timed-homework\.css(?:\?v=[^"']*)?/g, `/grading/timed-homework.css?v=${timedHomeworkStyleVersion}`)
    .replace(/\/grading\/assignments\.js(?:\?v=[^"']*)?/g, `/grading/assignments.js?v=${assignmentsScriptVersion}`)
    .replace(/\/grading\/assignments\.css(?:\?v=[^"']*)?/g, `/grading/assignments.css?v=${assignmentsStyleVersion}`)
    .replace(/\/grading\/student-evidence\.js(?:\?v=[^"']*)?/g, `/grading/student-evidence.js?v=${studentEvidenceScriptVersion}`)
    .replace(/\/grading\/student-evidence\.css(?:\?v=[^"']*)?/g, `/grading/student-evidence.css?v=${studentEvidenceStyleVersion}`)
    .replace(/\/grading\/roster-search\.js(?:\?v=[^"']*)?/g, `/grading/roster-search.js?v=${rosterSearchVersion}`)
    .replace(/\/grading\/talk-records\.js(?:\?v=[^"']*)?/g, `/grading/talk-records.js?v=${talkRecordsScriptVersion}`)
    .replace(/\/grading\/talk-records\.css(?:\?v=[^"']*)?/g, `/grading/talk-records.css?v=${talkRecordsStyleVersion}`)
    .replace(/\/grading\/accounts-admin\.js(?:\?v=[^"']*)?/g, `/grading/accounts-admin.js?v=${accountsAdminScriptVersion}`)
    .replace(/\/grading\/performance-view\.js(?:\?v=[^"']*)?/g, `/grading/performance-view.js?v=${performanceScriptVersion}`)
    .replace(/\/grading\/ai-usage-view\.js(?:\?v=[^"']*)?/g, `/grading/ai-usage-view.js?v=${aiUsageScriptVersion}`)
    .replace(/\/grading\/school-admin\.js(?:\?v=[^"']*)?/g, `/grading/school-admin.js?v=${schoolAdminScriptVersion}`)
    .replace(/\/grading\/school-admin\.css(?:\?v=[^"']*)?/g, `/grading/school-admin.css?v=${schoolAdminStyleVersion}`)
    .replace('</head>', `<script src="/grading/page-title.js?v=${pageTitleVersion}" defer></script></head>`));
}
const gradingPage = join(outDir, 'grading', 'index.html');
await writeFile(gradingPage, (await readFile(gradingPage, 'utf8'))
  .replace(/\/grading\/grading\.css(?:\?v=[^"]*)?/, `/grading/grading.css?v=${gradingStyleVersion}`)
  .replace(/\/grading\/grading\.js(?:\?v=[^"]*)?/, `/grading/grading.js?v=${gradingScriptVersion}`)
  .replace('/grading/drafts.css', `/grading/drafts.css?v=${draftsStyleVersion}`)
  .replace('/grading/composition.css', `/grading/composition.css?v=${compositionStyleVersion}`)
  .replace('/grading/composition.js', `/grading/composition.js?v=${compositionScriptVersion}`));
const adminPage = join(outDir, 'grading', 'admin.html');
await writeFile(adminPage, (await readFile(adminPage, 'utf8'))
  .replace(/\/grading\/admin\.css(?:\?v=[^"]*)?/, `/grading/admin.css?v=${adminStyleVersion}`)
  .replace(/\/grading\/admin\.js(?:\?v=[^"]*)?/, `/grading/admin.js?v=${adminScriptVersion}`));
const draftsPage = join(outDir, 'grading', 'drafts.html');
await writeFile(draftsPage, (await readFile(draftsPage, 'utf8'))
  .replace('/grading/drafts.css', `/grading/drafts.css?v=${draftsStyleVersion}`)
  .replace('/grading/drafts.js', `/grading/drafts.js?v=${draftsScriptVersion}`));
for (const name of ['ai-courses.html', 'keyeshixiu.html', 'combined.html']) {
  const target = join(outDir, 'decks', name);
  const html = await readFile(target, 'utf8');
  await writeFile(target, html.replace('/decks/deck.css', `/decks/deck.css?v=${deckStyleVersion}`).replace('/decks/combined.css', `/decks/combined.css?v=${combinedStyleVersion}`).replace('/decks/deck.js', `/decks/deck.js?v=${deckScriptVersion}`).replace('/decks/keyeshixiu.css', `/decks/keyeshixiu.css?v=${productDeckStyleVersion}`).replace('/decks/keyeshixiu.js', `/decks/keyeshixiu.js?v=${productDeckScriptVersion}`));
}
await writeFile(join(outDir, 'robots.txt'), robots);
await writeFile(join(outDir, 'sitemap.xml'), sitemap);
async function addGlassStyles(directory){
  for(const entry of await readdir(directory,{withFileTypes:true})){
    const path=join(directory,entry.name);
    if(entry.isDirectory()){await addGlassStyles(path);continue;}
    if(!entry.isFile()||!entry.name.endsWith('.html'))continue;
    if(path===join(outDir,'decks','keyeshixiu.html')){
      const deck=await readFile(path,'utf8');
      await writeFile(path,deck.replace('</head>',`<link rel="icon" type="image/png" href="/logo.png"><link rel="stylesheet" href="/minimal.css?v=${minimalVersion}"></head>`));
      continue;
    }
    const html=await readFile(path,'utf8');
    if(!html.includes('</head>'))continue;
    await writeFile(path,html.replace('</head>',`<link rel="icon" type="image/png" href="/logo.png"><link rel="stylesheet" href="/glass.css?v=${glassVersion}"><link rel="stylesheet" href="/ui-components.css?v=${componentsVersion}"><link rel="stylesheet" href="/minimal.css?v=${minimalVersion}"><script src="/micro-interactions.js?v=${microVersion}" defer></script></head>`).replace('/components-demo.js"',`/components-demo.js?v=${componentsDemoVersion}"`));
  }
}
await copyFile(join(siteDir,'src/logo.png'),join(outDir,'logo.png'));
await addGlassStyles(outDir);
console.log(`Built ${(await readdir(outDir,{recursive:true})).filter(path=>path.endsWith('.html')).length} pages in ${outDir}`);
