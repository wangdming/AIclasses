/* =====================================================================
 * 模拟数据 —— 全部为自行编造，不对应任何真实学生、班级或学校。
 * 文件名、姓名一律用 S01…S12 编号；作答内容为虚构。
 * 用途：演示"纸面作答 → 教师标签 → 汇总 → 教师确认 → 下一课"的流程。
 * ===================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  else { root.WBMock = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const META = {
    version: 'v0.1-demo',
    builtAt: '2026-11-07',
    warning: '本文件全部内容为模拟数据，不含任何真实学生信息。不得用于正式评价。',
    klass: '三(2)班（模拟）',
    teacher: '示例教师（模拟使用）',
    rules: {
      classThreshold: 0.30,   // 某标签涉及学生数 / 有记录学生数 ≥ 30% 且有 ≥3 人 → 共性
      minCount: 3,
      watchThreshold: 0.20    // 20%—30% → 需关注
    }
  };

  const EXERCISES = [
    {
      id: 'A', grade: '三年级', minutes: 15,
      title: '练习A·字词与句子（模拟）',
      kind: '课堂纸面练习（课内完成，不带回家）',
      note: '教材版本、单元位置未核；本题组为自编，仅用于演示流程。',
      questions: [
        { id: 'A1', short: '看拼音写词语', target: '字词书写（颜料/枫叶/凉爽）' },
        { id: 'A2', short: '找出比喻句', target: '修辞辨识' },
        { id: 'A3', short: '用“因为……所以……”写句子', target: '因果句式' },
        { id: 'A4', short: '多音字“扇”标音', target: '多音字' }
      ]
    },
    {
      id: 'B', grade: '四年级', minutes: 20,
      title: '练习B·段落阅读（模拟）',
      kind: '课堂纸面练习（课内完成）',
      note: '选文为自编段落（以“爬山虎”为题材），不是教材原文，不代表任何版本课文。',
      questions: [
        { id: 'B1', short: '画出关键句', target: '关键句定位' },
        { id: 'B2', short: '一句话概括段意', target: '概括' },
        { id: 'B3', short: '判断观察顺序', target: '写作顺序' },
        { id: 'B4', short: '抄一句“看得仔细”的证据', target: '证据提取' }
      ]
    },
    {
      id: 'C', grade: '三年级', minutes: 25,
      title: '练习C·习作片段（模拟）',
      kind: '课堂写话（课内完成，5 句话写一处景物）',
      note: '分档量规尚未收到。本题组字段为临时字段（结构/内容/语句），量规到手后须整体替换。',
      questions: [
        { id: 'C1', short: '是否围绕一个意思写', target: '结构（临时）' },
        { id: 'C2', short: '是否有两处以上具体描写', target: '内容（临时）' },
        { id: 'C3', short: '语句是否通顺、标点是否恰当', target: '语句（临时）' }
      ]
    }
  ];

  const LABELS = [
    { code: 'E1', name: '字词书写错误（形近/同音）', applies: ['A', 'B'], hint: '写错字、少笔画、同音替代' },
    { code: 'E2', name: '多音字/读音错误', applies: ['A'], hint: '声调、多音字选音' },
    { code: 'E3', name: '关键句/证据定位错误', applies: ['A', 'B'], hint: '找错句、未画、画了描写句' },
    { code: 'E4', name: '概括不完整或过宽', applies: ['B'], hint: '抄原句、只说对象、漏要点' },
    { code: 'E5', name: '关联词/句式使用不当', applies: ['A'], hint: '因果倒置、因果空转、关联词搭配错' },
    { code: 'P1', name: '未围绕一个意思写（结构，临时）', applies: ['C'], hint: '写了两件事、中心漂移' },
    { code: 'P2', name: '缺少具体描写（内容，临时）', applies: ['C'], hint: '只有评价性词语，无颜色/形状/动作' },
    { code: 'P3', name: '语句不通顺或标点问题（临时）', applies: ['C'], hint: '缺主语、一逗到底' },
    { code: 'U0', name: '转写不确定（不计为错误）', applies: ['A', 'B', 'C'], hint: '字迹不清/被遮挡，须核对原件' }
  ];

  /* 每条记录 = 一道题 + 一名学生的一次作答。
   * raw      教师录入的转写文本，〔不清〕表示无法确认的字
   * conf     转写置信度：高/中/低
   * label    教师批改时在纸上打的标签（先于 AI）
   * note     教师现场备注
   */
  const RECORDS = [
    // —— 练习A ——
    { id: 'A-S02-A1', ex: 'A', student: 'S02', q: 'A1', raw: '颜科', conf: '高', label: 'E1', note: '“料”写成“科”' },
    { id: 'A-S03-A1', ex: 'A', student: 'S03', q: 'A1', raw: '〔不清〕料', conf: '低', label: 'U0', note: '首字被橡皮擦糊，无法辨认' },
    { id: 'A-S05-A1', ex: 'A', student: 'S05', q: 'A1', raw: '风叶', conf: '高', label: 'E1', note: '“枫”写成“风”' },
    { id: 'A-S07-A1', ex: 'A', student: 'S07', q: 'A1', raw: '〔不清〕叶', conf: '低', label: 'U0', note: '整格涂改' },
    { id: 'A-S01-A2', ex: 'A', student: 'S01', q: 'A2', raw: '第3句', conf: '中', label: 'E3', note: '第3句是拟人句' },
    { id: 'A-S09-A2', ex: 'A', student: 'S09', q: 'A2', raw: '第2句', conf: '高', label: 'E3', note: '第2句为一般陈述' },
    { id: 'A-S11-A2', ex: 'A', student: 'S11', q: 'A2', raw: '（未作答）', conf: '高', label: 'E3', note: '空白，未画' },
    { id: 'A-S04-A3', ex: 'A', student: 'S04', q: 'A3', raw: '因为秋天到了，所以树叶变色了。', conf: '高', label: 'E5', note: '因果空转，未说明原因' },
    { id: 'A-S06-A3', ex: 'A', student: 'S06', q: 'A3', raw: '虽然树叶变黄了，但是秋天到了。', conf: '高', label: 'E5', note: '句式与要求不符' },
    { id: 'A-S08-A3', ex: 'A', student: 'S08', q: 'A3', raw: '因为树叶黄了，所以秋天到了。', conf: '高', label: 'E5', note: '因果倒置' },
    { id: 'A-S10-A4', ex: 'A', student: 'S10', q: 'A4', raw: '扇子 shān', conf: '高', label: 'E2', note: '声调错' },
    { id: 'A-S12-A4', ex: 'A', student: 'S12', q: 'A4', raw: '扇动 shàn', conf: '高', label: 'E2', note: '多音字选音错' },

    // —— 练习B ——
    { id: 'B-S02-B1', ex: 'B', student: 'S02', q: 'B1', raw: '第2句', conf: '高', label: 'E3', note: '画的是描写叶子的句子' },
    { id: 'B-S04-B1', ex: 'B', student: 'S04', q: 'B1', raw: '最后一句', conf: '高', label: 'E3', note: '画的是总结性感受句' },
    { id: 'B-S06-B1', ex: 'B', student: 'S06', q: 'B1', raw: '（划线位置不清）', conf: '低', label: 'U0', note: '划在行间，无法判断指哪句' },
    { id: 'B-S01-B2', ex: 'B', student: 'S01', q: 'B2', raw: '爬山虎的脚。', conf: '高', label: 'E4', note: '只说对象，未概括' },
    { id: 'B-S03-B2', ex: 'B', student: 'S03', q: 'B2', raw: '爬山虎的脚长在茎上，茎上长叶柄的地方，反面伸出枝状的六七根细丝。（照抄原句）', conf: '高', label: 'E4', note: '抄原句，未概括' },
    { id: 'B-S08-B2', ex: 'B', student: 'S08', q: 'B2', raw: '写了爬山虎。', conf: '高', label: 'E4', note: '过宽' },
    { id: 'B-S10-B2', ex: 'B', student: 'S10', q: 'B2', raw: '写了爬山虎的脚很好玩。', conf: '中', label: 'E4', note: '带主观评价，无概括' },
    { id: 'B-S05-B3', ex: 'B', student: 'S05', q: 'B3', raw: '从远到近', conf: '高', label: 'E3', note: '选错' },
    { id: 'B-S07-B3', ex: 'B', student: 'S07', q: 'B3', raw: '时间顺序', conf: '中', label: 'E3', note: '选错' },
    { id: 'B-S09-B4', ex: 'B', student: 'S09', q: 'B4', raw: '细司', conf: '中', label: 'E1', note: '“丝”写成“司”' },
    { id: 'B-S11-B4', ex: 'B', student: 'S11', q: 'B4', raw: '〔不清〕〔不清〕〔不清〕', conf: '低', label: 'U0', note: '抄写潦草，三处无法辨认' },
    { id: 'B-S12-B4', ex: 'B', student: 'S12', q: 'B4', raw: '叶子很好看', conf: '高', label: 'E3', note: '抄的句子不能证明“看得仔细”' },

    // —— 练习C（临时字段） ——
    { id: 'C-S02-C1', ex: 'C', student: 'S02', q: 'C1', raw: '先写桂花，后面写操场上的同学', conf: '高', label: 'P1', note: '两件事' },
    { id: 'C-S04-C1', ex: 'C', student: 'S04', q: 'C1', raw: '开头写校园很美，后面写和同学玩', conf: '高', label: 'P1', note: '中心漂移' },
    { id: 'C-S06-C2', ex: 'C', student: 'S06', q: 'C2', raw: '校园很美，我很喜欢。', conf: '高', label: 'P2', note: '只有评价词' },
    { id: 'C-S08-C2', ex: 'C', student: 'S08', q: 'C2', raw: '树很高。', conf: '中', label: 'P2', note: '一句带过' },
    { id: 'C-S09-C2', ex: 'C', student: 'S09', q: 'C2', raw: '红的黄的紫的绿的，很多颜色。', conf: '中', label: 'P2', note: '颜色词堆砌，无形状动作' },
    { id: 'C-S03-C3', ex: 'C', student: 'S03', q: 'C3', raw: '很好看。', conf: '高', label: 'P3', note: '缺主语' },
    { id: 'C-S07-C3', ex: 'C', student: 'S07', q: 'C3', raw: '（整段只有逗号，末尾句号）', conf: '高', label: 'P3', note: '一逗到底' },
    { id: 'C-S05-C1', ex: 'C', student: 'S05', q: 'C1', raw: '〔不清〕……〔不清〕', conf: '低', label: 'U0', note: '半页字迹被水渍晕开' }
  ];

  return { META, EXERCISES, LABELS, RECORDS };
});
