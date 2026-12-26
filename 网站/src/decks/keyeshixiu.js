// 公开版只展示程序绘制的功能示意。
const screenshotAssets = {};

const raw = `
序章|A LEARNING WORKFLOW, MADE VISIBLE|课业时修|从班级与学生信息出发，连接作业收集、批改、学情与个性化练习。|cover|现有功能与未来规划|班级与学生管理;作业发布与收集;作业批改;学习记录与学情生成;个性化作业;学校与平台管理|面向教师、学校与家庭
序章|02 / THE FULL PICTURE|五类角色，围绕同一位学生|教师核对结果，家长提交作业，学校管理权限，学生查看已开放的信息。|roles|现有角色与权限框架|教师;家长;学生;学校管理;平台管理|各角色只见授权内容
序章|03 / FUNCTION MAP|六项功能，串起教学闭环|六个功能章节依次说明服务对象、作业流程、教学反馈和管理保障。|flow|产品主流程|班级与学生管理;作业发布与收集;作业批改;学习记录与学情生成;个性化作业;学校与平台管理|现有功能与规划功能均按页标注
班级与学生管理|CHAPTER 01 / CLASS & STUDENTS|班级与学生管理|教师从班级进入工作，核对学生名册和信息开放范围。|chapter|现有网页功能；学生端为应用方案|班级入口;学生名册;权限范围;学生端|先明确服务对象
班级与学生管理|05 / DASHBOARD|工作台：从班级进入任务|班级入口、待办任务与主要操作集中展示。|screen:teacher|现有网页功能 · 界面示意|我的班级;收作业;作文旁批;限时作业|班级与待办概览
班级与学生管理|06 / CLASS CONTEXT|班级与名册：明确作业归属|先确认班级和学生，再处理对应任务与结果。|screen:roster|现有网页功能 · 界面示意|班级筛选;学生名单;身份核对;权限范围|班级、学生与权限
班级与学生管理|07 / STUDENT VIEW|学生端：只看已开放的信息|学生工作台拟按权限显示基础信息；成长性内容须经授权和教师解释。|phone:student|学生端应用方案 · 界面示意|我的班级;基础信息;学习入口;权限边界|开放范围以学校授权为准
作业发布与收集|CHAPTER 02 / ASSIGN & COLLECT|作业发布与收集|发布任务、接收作业、查看提交统计，并处理上传中断。|chapter|网页功能已上线；小程序待验收|创建任务;家长提交;收件统计;上传续传|收件进度与批改进度分开
作业发布与收集|09 / ASSIGNMENT|创建任务：明确对象与收件方式|选择目标学生、作业内容、收件方式和截止时间。|screen:assignment|网页功能；家长通道受学校开关约束|任务内容;目标名册;收件方式;截止时间|家长通道由学校控制
作业发布与收集|10 / FAMILY SUBMISSION|家长提交：逐页核对后上传|小程序拟支持家长经学校资料匹配并绑定设备后，选图、核对页数并提交作业。|phone:parent|小程序应用方案 · 流程示意|绑定学生;拍照选图;逐页核对;确认提交|学生绑定不等于监护关系核验
作业发布与收集|11 / COLLECTION|收件与批改，分别看进度|区分已提交、待收件、冲突待处理和批改进度。|screen:collection|现有网页功能|待收件;已提交;冲突待处理;批改进度|收件状态不代表批改完成
作业发布与收集|12 / MINI PROGRAM|小程序：提交与收件统计|家长提交作业后，教师可以查看收件情况。|phone:mini|小程序应用方案 · 参考界面|家长提交;作业登记;提交统计;教师核对|界面参考图 · 非运行截图
作业发布与收集|13 / RESILIENCE|上传中断后，可以继续|逐张保存上传状态；恢复时只补缺失照片。|steps|作文草稿批量上传已实现|登记照片;逐张上传;中断后对账;补齐后处理|已有上传不必重来
作业批改|CHAPTER 03 / REVIEW HOMEWORK|作业批改|普通作业、作文和限时作业生成可核对的批改结果，教师结合原图与标准确认。|chapter|现有网页辅助批改功能|普通作业;作文批改;作文润色;限时作业|结果始终保留核对依据
作业批改|15 / HOMEWORK|普通作业：从照片到批改建议|识别作业内容，标出错处并提出旁批建议，供教师对照原图核查。|screen:grading|现有网页功能|照片识别;题目分析;位置标注;教师核对|功能布局示意
作业批改|16 / ANNOTATION|旁批定位：指出问题所在|在批改图上对应错处位置，并在旁侧写出说明，方便教师核对。|paper|现有批改产物形式|原图保留;错处定位;答案说明;独立产物|无学生内容的示意图
作业批改|17 / COMPOSITION|作文旁批：逐处给出建议|目前按四、六年级作文标准评分并对应原文位置给出建议；教师核对分数和评语。|screen:composition|四、六年级评分 · 教师核对|评分标准;原文定位;亮点建议;教师调整|真实界面 · 姓名学号已遮盖
作业批改|18 / DRAFTS|作文草稿：识别、润色、导出|批量分篇后，教师可校正原文、编辑润色稿并导出 Word。|screen:drafts|现有网页功能|批量分篇;原文校正;修改说明;Word 导出|真实界面 · 姓名学号已遮盖
作业批改|19 / TIMED WORK|限时作业：逐题查看依据|按学生、页码和题号整理照片与评分标准，给出逐题建议供教师核对。|screen:timed|现有网页功能 · 教师核对|试卷分组;题号对应;逐题建议;结果查询|真实界面 · 姓名学号已遮盖
作业批改|20 / RUBRIC|评分标准是批改依据|新限时作业批次须上传评分标准；保留原始分值和换算说明，缺题号或分值时提醒教师核对。|rubric|新批次必传评分标准|上传原始标准;核对总分;逐题匹配;保留换算依据|历史无标准结果按原状态回看
作业批改|21 / UNCERTAINTY|不确定处，明确留待核对|缺页、身份冲突或作答模糊时标出疑点，等待教师处理。|steps|批改与身份核对原则|保留原始材料;指出具体疑点;等待人工核对;再确认结果|疑点由教师确认
作业批改|22 / PROVENANCE|审定来源清楚可见|系统完整性检查与教师主动确认分别记录，来源可回看。|screen:review|现有状态规则|待核对;系统审定;教师确认;可回看|来源标签不代表语义正确
学习记录与学情生成|CHAPTER 04 / LEARNING PROFILE|学习记录与学情生成|谈话记录可供教师回看；未来关联作业和考试历史，形成有来源的学情草案。|chapter|谈话记录已实现；自动学情尚未上线|谈话记录;作业历史;考试记录;学情草案|学情草案须经教师核对
学习记录与学情生成|24 / CONVERSATIONS|谈话随记：按时间回看变化|教师记录谈话重点与评价项，并按时间回看。|screen:talk|现有网页功能|多选学生;评价项;备注;时间线|现有网页功能 · 界面示意
学习记录与学情生成|25 / EVALUATION|评价项可调整，结论仍来自教师|教师可调整评价项，并结合记录作出判断。|matrix|现有默认评价项与设计边界|学习成绩;学习态度;遵守纪律;身心健康|单次建议不等于学生画像
学习记录与学情生成|26 / EVIDENCE BY DEFAULT|日常记录，形成长期依据|经授权的作业、考试和谈话记录按同一学生关联；学情草案使用作业与考试，谈话供教师单独回看。|evidence|未来规划 · 尚未实现|作业记录;考试结果;谈话随记;同一学生|数据归属与授权是前提
学习记录与学情生成|27 / DIFFERENTIATION|从单次批改走向长期学情|单次作业反映当次表现；长期学情结合已有记录，帮助教师发现变化。|compare|未来规划 · 尚未实现|本次作答;历史证据;跨时间变化;教师核对|从单次反馈走向持续了解
学习记录与学情生成|28 / LEARNING PROFILE|学情草案，回答三个问题|哪些表现稳定？哪些问题反复出现？近期有什么变化？每条判断都要能追溯来源。|profile|核心规划 · 尚未实现|持续表现;反复问题;近期变化;教学下一步|概念示意 · 非真实分析结果
个性化作业|CHAPTER 05 / PERSONALIZED PRACTICE|个性化作业|依据每位学生的学情，提出内容、难度和弱项练习建议，由教师决定是否发放。|chapter|核心规划 · 尚未上线|弱项定位;内容调整;难度分层;新题复核|因材施教是设计目标
个性化作业|30 / PERSONALIZED PRACTICE|按学情调整作业|未来由 AI 提出内容、难度和弱项练习建议，教师修改后决定是否发放。|adaptive|核心规划 · 尚未实现|学习目标;内容匹配;难度调整;弱项巩固|规划示意 · 教师最终决定
个性化作业|31 / TEACHING LOOP|练习、复核、再调整|学生完成后，用新题检查薄弱点是否改善，再决定下一轮练习。|cycle|未来规划 · 效果待验证|学情证据;AI 作业草案;教师审核;学生作答;新题复核|因材施教是设计目标
学校与平台管理|CHAPTER 06 / SCHOOL & PLATFORM|学校与平台管理|学校和平台管理组织、账号、权限及运行情况，明确数据使用边界。|chapter|现有网页管理功能|学校管理;平台监控;账号权限;操作审计|管理为教学功能提供保障
学校与平台管理|33 / SCHOOL|学校管理：组织、名册与开放范围|新学校家长拍照渠道默认开放，学校可关闭；关闭后重新开放由管理员确认。|screen:school|现有网页功能|年级班级;成员账号;学生名册;渠道开关|现有网页功能 · 界面示意
学校与平台管理|34 / PLATFORM|平台管理：查看用量与质量|平台查看账号权限、Agent 用量、性能趋势和质量复核入口。|screen:platform|现有网页功能 · 界面示意|学校与角色;Agent 用量;性能监控;质量复核|运行指标与教学质量分别评估
学校与平台管理|35 / ACCESS|一个账号，多种角色|按角色与学校范围开放入口，敏感操作由服务端校验。|layers|现有账号与权限框架|身份验证;角色选择;学校范围;操作审计|操作范围以当前权限为准
尾声|36 / THE VISION|让每一步学习反馈都有据可查|以作业收集、辅助批改和教师核对为基础，逐步连接长期学情与分层练习。|closing|课业时修 · 产品愿景|减轻重复整理;让反馈可核查;连接长期学情;支持因材施教|让教师更了解每位学生`;
const slides = raw.trim().split('\n').map(line => {
  const [section, eyebrow, title, lead, kind, status, items, note] = line.split('|');
  const [type, screen] = kind.split(':');
  return {section, eyebrow, title, lead, type, screen, status, items:items.split(';'), note};
});
const chapters = {
  '序章': {key:'intro', label:'序章'},
  '班级与学生管理': {key:'classes', label:'01 · 班级与学生管理'},
  '作业发布与收集': {key:'collection', label:'02 · 作业发布与收集'},
  '作业批改': {key:'grading', label:'03 · 作业批改'},
  '学习记录与学情生成': {key:'records', label:'04 · 学习记录与学情生成'},
  '个性化作业': {key:'personalized', label:'05 · 个性化作业'},
  '学校与平台管理': {key:'administration', label:'06 · 学校与平台管理'},
  '尾声': {key:'closing', label:'尾声'}
};
const featureChapters = Object.entries(chapters).filter(([name]) => name !== '序章' && name !== '尾声');
slides[0].items = featureChapters.map(([name]) => name);
slides[2].items = featureChapters.map(([name]) => name);
if (slides.filter(slide => slide.type === 'chapter').map(slide => slide.section).join('|') !== featureChapters.map(([name]) => name).join('|')) {
  throw new Error('功能目录与章节页不一致');
}
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const tag = (text, index) => `<span class="pd-tag"><i>${String(index + 1).padStart(2,'0')}</i>${esc(text)}</span>`;
const row = (text, index) => `<div class="pd-ui-row"><span class="pd-ui-icon">${String(index + 1).padStart(2,'0')}</span><b>${esc(text)}</b><span class="pd-ui-lines" aria-hidden="true"></span></div>`;
const imageCacheVersion = '?v=product-deck-readable-20261208-01';
function gallery(slide) {
  const key = slide.screen || slide.type;
  const shots = screenshotAssets[key];
  if (!shots) return '';
  const mini = key === 'mini';
  if (mini) {
    const cards = shots.map((shot, i) =>
      '<button type="button" class="pd-mini-shot" data-shot-index="' + i +
      '" aria-label="放大查看：' + esc(shot.label) + '"><img src="' + esc(shot.src + imageCacheVersion) +
      '" alt="' + esc(shot.label) + '，无真实数据的界面参考图" decoding="async"><span>' +
      esc(shot.label.replace('小程序', '').replace('参考图', '')) + '</span></button>'
    ).join('');
    return '<div class="pd-gallery pd-gallery-mini" data-gallery data-gallery-title="' + esc(slide.title) +
      '"><div class="pd-mini-pair">' + cards + '</div><div class="pd-gallery-meta">' +
      '<span>小程序界面参考 · 非运行截图</span><span>点击图片放大</span></div></div>';
  }
  const choices = shots.map((shot, i) =>
    '<button type="button" data-gallery-select data-shot-index="' + i +
    '" data-shot-src="' + esc(shot.src + imageCacheVersion) + '" data-shot-alt="' +
    esc(shot.label + '，已核对身份信息的公开截图') + '" aria-label="查看第 ' + (i + 1) +
    ' 张：' + esc(shot.label) + '" aria-pressed="' + (i === 0) + '">' +
    String(i + 1).padStart(2, '0') + '</button>'
  ).join('');
  return '<div class="pd-gallery pd-gallery-focus" data-gallery data-gallery-title="' + esc(slide.title) +
    '" data-active-index="0"><button type="button" class="pd-gallery-image" data-gallery-open ' +
    'aria-label="放大查看：' + esc(shots[0].label) + '"><img data-gallery-main-image src="' +
    esc(shots[0].src + imageCacheVersion) + '" alt="' + esc(shots[0].label) +
    '，已核对身份信息的公开截图" decoding="async"></button><div class="pd-gallery-controls"><strong ' +
    'data-gallery-caption>' + esc(shots[0].label) + '</strong>' +
    (shots.length > 1 ? '<div class="pd-gallery-switch" role="group" aria-label="选择截图">' + choices + '</div>' : '') +
    '</div><div class="pd-gallery-meta"><span>完整画面 · 仅遮盖姓名学号</span><span>点击放大，查看原尺寸</span></div></div>';
}
function screenshot(slide) {
  const galleryMarkup = gallery(slide);
  if (galleryMarkup) return galleryMarkup;
  return `<div class="pd-ui-shell"><div class="pd-ui-sidebar"><img class="pd-ui-logo" alt="" src="/logo.png" style="padding:0;background:none;transform:none"><span class="pd-ui-side-line active"></span><span class="pd-ui-side-line"></span><span class="pd-ui-side-line"></span><span class="pd-ui-side-line short"></span></div><div class="pd-ui-main"><div class="pd-ui-header"><span>课业时修 / 工作空间</span><span class="pd-ui-avatar">示</span></div><div class="pd-ui-summary"><span class="pd-ui-summary-label">WORKSPACE</span><strong>${esc(slide.note.split(' · ').at(-1))}</strong><small>清晰的流程与可核对的状态</small></div><div class="pd-ui-rows">${slide.items.map(row).join('')}</div></div><span class="pd-shot-label">功能布局示意</span></div>`;
}
function phone(slide) {
  const galleryMarkup = gallery(slide);
  if (galleryMarkup) return galleryMarkup;
  const body = `<div class="pd-phone-status">9:41 <span>•••</span></div><div class="pd-phone-title"><img src="/logo.png" width="19" height="19" style="vertical-align:middle;margin-right:5px" alt="">课业时修</div><div class="pd-phone-hero"><span>WORKSPACE</span><strong>${esc(slide.items[0])}</strong></div>${slide.items.slice(1).map((x,i)=>`<div class="pd-phone-row"><span class="pd-phone-dot">${i+1}</span>${esc(x)}<span class="pd-phone-chevron">›</span></div>`).join('')}<div class="pd-phone-bottom">功能布局示意</div>`;
  return `<div class="pd-phone-frame"><div class="pd-phone-notch"></div>${body}</div><div class="pd-phone-orbit" aria-hidden="true"></div>`;
}
function visual(slide) {
  switch (slide.type) {
    case 'cover': return `<div class="pd-cover-art"><div class="pd-orbit orbit-a"></div><div class="pd-orbit orbit-b"></div><div class="pd-core"><span>课业时修</span><strong>有据<br>可查</strong></div>${featureChapters.map(([name],i)=>`<span class="pd-node node-${i+1}"><i>${String(i+1).padStart(2,'0')}</i>${esc(name)}</span>`).join('')}</div>`;
    case 'statement': return `<div class="pd-statement-art"><span>01</span><strong>纸面<br>→ 数据<br>→ 反馈</strong><div class="pd-statement-line"></div></div>`;
    case 'chapter': return `<div class="pd-chapter-art"><span>课业时修 / PRODUCT SYSTEM</span><div>${slide.items.map((x,i)=>`<p><i>${String(i+1).padStart(2,'0')}</i>${esc(x)}</p>`).join('')}</div></div>`;
    case 'roles': return `<div class="pd-roles-art"><div class="pd-roles-center">学生的<br>学习过程</div>${slide.items.map((x,i)=>`<span class="pd-role role-${i}">${esc(x)}</span>`).join('')}</div>`;
    case 'flow': return `<div class="pd-flow-art">${slide.items.map((x,i)=>`<div class="pd-flow-step"><span>${String(i+1).padStart(2,'0')}</span><strong>${esc(x)}</strong></div>`).join('')}</div>`;
    case 'screen': return screenshot(slide);
    case 'phone': return phone(slide);
    case 'paper': return `<div class="pd-paper-art"><div class="pd-paper-sheet"><span>示意作业 / 不含真实内容</span><p>题目 01　请写出你的解题过程。</p><div class="pd-paper-lines"></div><p>题目 02　请说明你的判断依据。</p><div class="pd-paper-lines short"></div><i class="pd-paper-mark">01</i></div><div class="pd-paper-comment"><span>01 · 位置对应</span><b>请核对这一处作答</b><p>旁批与原图分开保存，教师可以逐项查看。</p></div></div>`;
    case 'steps': return `<div class="pd-steps-art">${slide.items.map((x,i)=>`<div class="pd-step"><span>${String(i+1).padStart(2,'0')}</span><strong>${esc(x)}</strong><i></i></div>`).join('')}</div>`;
    case 'rubric': return gallery(slide) || `<div class="pd-rubric-art"><div class="pd-rubric-top"><span>评分标准 / 示例结构</span><b>原始分值 → 百分制</b></div>${slide.items.map((x,i)=>`<div class="pd-rubric-row"><span>${String(i+1).padStart(2,'0')}</span><strong>${esc(x)}</strong><em>${i<2?'已记录':'待核对'}</em></div>`).join('')}<div class="pd-rubric-bottom">题号、答案与分值保持可追溯</div></div>`;
    case 'evidence': return `<div class="pd-evidence-art"><div class="pd-evidence-source">${slide.items.slice(0,3).map((x,i)=>`<div><span>0${i+1} / RECORD</span><strong>${esc(x)}</strong><small>在日常流程中产生</small></div>`).join('')}</div><div class="pd-evidence-link" aria-hidden="true"></div><div class="pd-evidence-destination"><span>LONGITUDINAL VIEW</span><strong>${esc(slide.items[3])}</strong><small>同一身份 · 授权范围 · 教师核对</small></div></div>`;
    case 'profile': return `<div class="pd-profile-art"><div class="pd-profile-top"><span>学情草案 / 概念界面</span><b>待教师核对</b></div><div class="pd-profile-main"><strong>跨时间的学习线索</strong><p>仅依据可追溯记录，区分观察事实、推论与证据不足。</p></div><div class="pd-profile-list">${slide.items.map((x,i)=>`<div><span>0${i+1}</span><b>${esc(x)}</b><small>${i===3?'教师决定是否采用':'关联来源记录'}</small></div>`).join('')}</div><div class="pd-profile-foot">作业、考试判断可追溯；教师结合谈话记录核对</div></div>`;
    case 'compare': return `<div class="pd-compare-art"><div class="pd-compare-col"><span>单次批改流程</span><strong>看见这一份</strong><p>输入本次作答</p><p>输出本次反馈</p><p>长期分析需另行整理历史</p></div><div class="pd-compare-col future"><span>课业时修 · 未来核心</span><strong>看见一段时间</strong><p>日常流程持续积累</p><p>关联作业、考试历史</p><p>教师结合谈话记录核对</p></div></div>`;
    case 'adaptive': return `<div class="pd-adaptive-art"><div class="pd-adaptive-head"><span>PERSONALIZED PRACTICE / 概念示意</span><strong>同一学习目标 · 不同练习路径</strong></div><div class="pd-adaptive-rows"><div><span>学生 A / 需要巩固</span><b>基础理解练习</b><small>围绕反复出现的错处</small></div><div><span>学生 B / 正在迁移</span><b>情境应用练习</b><small>提高任务中的应用难度</small></div><div><span>学生 C / 表达提升</span><b>解释与表达练习</b><small>练习说明判断依据</small></div></div><div class="pd-adaptive-foot">AI 提出草案 → 教师调整与确认</div></div>`;
    case 'cycle': return `<div class="pd-cycle-art">${slide.items.map((x,i)=>`<div class="pd-cycle-step"><span>${String(i+1).padStart(2,'0')}</span><strong>${esc(x)}</strong><small>${['核对来源','提供可编辑建议','决定是否发放','产生新的作答','验证是否改进'][i]}</small></div>`).join('')}<div class="pd-cycle-loop">新证据回到下一轮学情判断</div></div>`;
    case 'matrix': return `<div class="pd-matrix-art">${slide.items.map((x,i)=>`<div><span>0${i+1} / 评价维度</span><strong>${esc(x)}</strong><small>由教师结合记录填写</small></div>`).join('')}</div>`;
    case 'layers': return `<div class="pd-layers-art">${slide.items.map((x,i)=>`<div style="--layer:${i}"><span>0${i+1}</span><strong>${esc(x)}</strong></div>`).join('')}</div>`;
    case 'principles': return `<div class="pd-principles-art">${slide.items.map((x,i)=>`<div><span>0${i+1}</span><strong>${esc(x)}</strong></div>`).join('')}</div>`;
    case 'closing': return `<div class="pd-closing-art"><span>FROM EVIDENCE TO ACTION</span><strong>让证据成为<br>教学行动</strong><div class="pd-closing-grid">${slide.items.map(x=>`<i>${esc(x)}</i>`).join('')}</div></div>`;
  }
}
function renderSlide(slide, i) {
  const chapter = chapters[slide.section];
  return `<section class="pd-slide pd-type-${esc(slide.type)} pd-chapter-${chapter.key}" id="slide-${i+1}" role="group" aria-roledescription="演示页" aria-label="第 ${i+1} 页：${esc(slide.title)}" hidden><div class="pd-slide-glow"></div><div class="pd-slide-top"><span class="pd-eyebrow">${esc(slide.eyebrow)}</span><span class="pd-section">${esc(chapter.label)}</span></div><div class="pd-slide-grid"><div class="pd-copy"><h1>${esc(slide.title)}</h1><p class="pd-lead">${esc(slide.lead)}</p><div class="pd-tags">${slide.items.map(tag).join('')}</div></div><div class="pd-visual pd-visual-${esc(slide.type)}">${visual(slide)}</div></div><div class="pd-slide-bottom"><span class="pd-status">${esc(slide.status)}</span><span class="pd-note">${esc(slide.note)}</span></div></section>`;
}
document.querySelector('#presentation').innerHTML = slides.map(renderSlide).join('');
const slideNodes = [...document.querySelectorAll('.pd-slide')];
const counter = document.querySelector('[data-counter]');
const progress = document.querySelector('[data-progress]');
const prev = document.querySelector('[data-prev]');
const next = document.querySelector('[data-next]');
const overview = document.querySelector('[data-overview]');
const overviewButton = document.querySelector('[data-overview-button]');
const overviewGrid = document.querySelector('[data-overview-grid]');

const shotDialog = document.querySelector('[data-shot-dialog]');
const shotImage = document.querySelector('[data-shot-image]');
const shotTitle = document.querySelector('[data-shot-title]');
const shotCounter = document.querySelector('[data-shot-counter]');
const shotPrev = document.querySelector('[data-shot-prev]');
const shotNext = document.querySelector('[data-shot-next]');
const shotOriginal = document.querySelector('[data-shot-original]');
let currentShots = [];
let currentShotIndex = 0;
function showShot(n) {
  currentShotIndex = Math.max(0, Math.min(currentShots.length - 1, n));
  const shot = currentShots[currentShotIndex];
  shotImage.src = shot.src;
  shotImage.alt = shot.alt;
  shotOriginal.href = shot.src;
  shotCounter.textContent = String(currentShotIndex + 1).padStart(2, '0') + ' / ' + String(currentShots.length).padStart(2, '0');
  shotPrev.disabled = currentShotIndex === 0;
  shotNext.disabled = currentShotIndex === currentShots.length - 1;
}
document.querySelector('#presentation').addEventListener('click', e => {
  const selectedGallery = e.target.closest('[data-gallery]');
  if (!selectedGallery) return;
  const choice = e.target.closest('[data-gallery-select]');
  if (choice) {
    const image = selectedGallery.querySelector('[data-gallery-main-image]');
    image.src = choice.dataset.shotSrc;
    image.alt = choice.dataset.shotAlt;
    selectedGallery.querySelector('[data-gallery-open]').setAttribute('aria-label', '放大查看：' + choice.getAttribute('aria-label').split('：').at(-1));
    selectedGallery.querySelector('[data-gallery-caption]').textContent = choice.getAttribute('aria-label').split('：').at(-1);
    selectedGallery.dataset.activeIndex = choice.dataset.shotIndex;
    selectedGallery.querySelectorAll('[data-gallery-select]').forEach(button => button.setAttribute('aria-pressed', String(button === choice)));
    return;
  }
  const button = e.target.closest('[data-gallery-open], .pd-mini-shot');
  if (!button) return;
  currentShots = selectedGallery.classList.contains('pd-gallery-mini')
    ? [...selectedGallery.querySelectorAll('.pd-mini-shot img')].map(img => ({src:img.getAttribute('src'), alt:img.alt}))
    : [...selectedGallery.querySelectorAll('[data-gallery-select]')].map(item => ({src:item.dataset.shotSrc, alt:item.dataset.shotAlt}));
  if (!currentShots.length) {
    const image = selectedGallery.querySelector('[data-gallery-main-image]');
    currentShots = [{src:image.getAttribute('src'), alt:image.alt}];
  }
  shotTitle.textContent = selectedGallery.dataset.galleryTitle;
  showShot(Number(selectedGallery.dataset.activeIndex || button.dataset.shotIndex || 0));
  shotDialog.showModal();
});
shotPrev.addEventListener('click', () => showShot(currentShotIndex - 1));
shotNext.addEventListener('click', () => showShot(currentShotIndex + 1));
document.querySelector('[data-shot-close]').addEventListener('click', () => shotDialog.close());
shotDialog.addEventListener('keydown', e => {
  if (e.key === 'ArrowRight') { e.preventDefault(); showShot(currentShotIndex + 1); }
  if (e.key === 'ArrowLeft') { e.preventDefault(); showShot(currentShotIndex - 1); }
});

overviewGrid.innerHTML = slides.map((s,i)=>`${i === 0 || slides[i-1].section !== s.section ? `<div class="pd-overview-section pd-chapter-${chapters[s.section].key}"><span>${esc(chapters[s.section].label)}</span></div>` : ''}<button type="button" data-slide="${i}"><span>${String(i+1).padStart(2,'0')} / ${esc(chapters[s.section].label)}</span><strong>${esc(s.title)}</strong></button>`).join('');
let index = 0;
function show(n, replace=false) {
  index = Math.max(0,Math.min(slides.length-1,n));
  slideNodes.forEach((node,i)=>{node.hidden=i!==index;node.setAttribute('aria-hidden',String(i!==index));});
  counter.textContent=`${String(index+1).padStart(2,'0')} / ${String(slides.length).padStart(2,'0')}`;
  progress.style.width=`${(index+1)/slides.length*100}%`;
  prev.disabled=index===0; next.disabled=index===slides.length-1;
  const hash=`#slide-${index+1}`;
  if (replace) history.replaceState(null,'',hash); else history.pushState(null,'',hash);
  slideNodes[index].scrollTo(0,0);
}
function closeOverview(){overview.close();overviewButton.setAttribute('aria-expanded','false');}
prev.addEventListener('click',()=>show(index-1));
next.addEventListener('click',()=>show(index+1));
overviewButton.addEventListener('click',()=>{overview.showModal();overviewButton.setAttribute('aria-expanded','true');});
document.querySelector('[data-close-overview]').addEventListener('click',closeOverview);
overview.addEventListener('close',()=>overviewButton.setAttribute('aria-expanded','false'));
overviewGrid.addEventListener('click',e=>{const b=e.target.closest('[data-slide]');if(b){show(Number(b.dataset.slide));closeOverview();}});
document.addEventListener('keydown',e=>{
  if(overview.open || shotDialog.open || ['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)) return;
  if(['ArrowRight','PageDown',' '].includes(e.key)){e.preventDefault();show(index+1);}
  if(['ArrowLeft','PageUp'].includes(e.key)){e.preventDefault();show(index-1);}
  if(e.key==='Home'){e.preventDefault();show(0);}
  if(e.key==='End'){e.preventDefault();show(slides.length-1);}
});
window.addEventListener('hashchange',()=>{const n=Number(location.hash.match(/^#slide-(\d+)$/)?.[1]);if(n&&n!==index+1)show(n-1,true);});
let touchX=null;
document.querySelector('.pd-stage').addEventListener('touchstart',e=>touchX=e.touches[0]?.clientX??null,{passive:true});
document.querySelector('.pd-stage').addEventListener('touchend',e=>{if(touchX===null)return;const distance=(e.changedTouches[0]?.clientX??touchX)-touchX;if(Math.abs(distance)>70)show(index+(distance<0?1:-1));touchX=null;},{passive:true});
show(Math.max(0,Math.min(slides.length-1,Number(location.hash.match(/^#slide-(\d+)$/)?.[1]||1)-1)),true);
