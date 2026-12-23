/* =====================================================================
 * 汇总引擎 —— 纯函数，无网络请求，不调用任何模型。
 *
 * 重要：本文件里的“AI 建议”由**固定规则表**生成，用于演示交互与留痕，
 * 不代表任何大模型的真实输出质量。真实使用时，规则表应替换为
 * “模型给出候选 + 教师逐条确认”，并保留模型版本与提示词。
 * ===================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  else { root.WBEngine = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LEVELS = { COMMON: '共性', WATCH: '需关注', SINGLE: '个案', UNCERTAIN: '待核对' };

  // 标签 → 下一课的具体动作（提问 / 例题 / 练习 / 课件修改 / 同难度新题）
  const LESSON_MAP = {
    E1: {
      ask: '这个字和你写的那个字，差别在哪一笔？',
      example: '板演“颜/彦”“枫/风”“料/科”三组，让学生指认差别笔画',
      practice: '听写 6 个形近字组词，当堂同桌互查',
      slide: '加 1 页“形近字对比表”，只放 3 组，不放大字量',
      probe: '同难度听写：3 组形近字组词（不提前告知是哪几组）'
    },
    E2: {
      ask: '“扇”在“扇子”和“扇动”里读法一样吗？为什么？',
      example: '两个短句对比：妈妈用扇子扇风。',
      practice: '给 6 个词标音，其中 2 个是多音字',
      slide: '加 1 页多音字“义项—读音”对照',
      probe: '同难度：给 4 个多音字词标音'
    },
    E3: {
      ask: '这段话里哪一句能“管住”其他几句？把其他句子逐句问：它在说这句吗？',
      example: '用 3 句话的短文示范：总起句 + 两个分说句',
      practice: '两段短文各找关键句，并说出“为什么不是旁边那句”',
      slide: '替换原“找中心句”页，加“逐句排除”示范',
      probe: '同难度：另一段 4 句话的短文，找关键句并说明理由'
    },
    E4: {
      ask: '如果只能说一句话告诉没读过的人，你会怎么说？',
      example: '把“写了爬山虎”扩成“写了爬山虎脚的形状和它怎么往上爬”',
      practice: '用“谁 + 做什么 + 怎么样”句式概括两段',
      slide: '加 1 页“概括三问”：写了谁？写了它什么？结果怎样？',
      probe: '同难度：另一段短文，用一句话概括（限 20 字）'
    },
    E5: {
      ask: '“因为”后面放原因还是结果？颠倒过来试试，句子还成立吗？',
      example: '反例：“因为树叶黄了，所以秋天到了。”——谁在先？',
      practice: '3 组因果句改写，其中 1 组故意给反例让学生挑错',
      slide: '加 1 页“因果句两头”箭头图',
      probe: '同难度：2 组因果句改写'
    },
    P1: {
      ask: '这段话里有没有第二件事？它和第一件是同一件事吗？',
      example: '一段“只写桂花”的范文 vs 一段“桂花 + 操场”的对照',
      practice: '先写一句“我这篇只想说________”，再删掉不服务的句子',
      slide: '加 1 页“一个意思”的自检三问',
      probe: '同难度：另写 5 句写一处景物（先给中心句）'
    },
    P2: {
      ask: '你说“很美”，别人能看到吗？加上颜色、形状、动作，试一试。',
      example: '两句对比：“花很美。”/“花瓣边上卷起来，风一吹就抖。”',
      practice: '把 1 句评价句扩成 3 句具体描写',
      slide: '加 1 页“看得见 vs 看不见”两栏对比',
      probe: '同难度：把 1 句评价句扩成 3 句具体描写'
    },
    P3: {
      ask: '这句话是谁在做什么？读一遍，缺了谁？',
      example: '一逗到底的反例，现场断句',
      practice: '给 3 句加标点，其中 1 句必须用句号',
      slide: '加 1 页“一句话只做一件事”',
      probe: '同难度：3 句断句加标点'
    }
  };

  function indexById(list, key) {
    const m = new Map();
    (list || []).forEach(function (x) { m.set(x[key], x); });
    return m;
  }

  function levelOf(count, studentTotal, isUncertain, rules) {
    if (isUncertain) return LEVELS.UNCERTAIN;
    if (!studentTotal) return LEVELS.SINGLE;
    const share = count / studentTotal;
    if (count >= rules.minCount && share >= rules.classThreshold) return LEVELS.COMMON;
    if (count >= rules.minCount && share >= rules.watchThreshold) return LEVELS.WATCH;
    return LEVELS.SINGLE;
  }

  /**
   * 汇总：按练习 → 按标签 / 按题号；并产出待追问清单。
   * @param {Array} records  data.js 的 RECORDS
   * @param {Array} exercises
   * @param {Object} confirms { recordId: {decision:'确认'|'否定'|'待追问', note:''} }
   * @param {Object} rules { classThreshold, minCount, watchThreshold }
   */
  function summarize(records, exercises, confirms, rules) {
    confirms = confirms || {};
    rules = rules || { classThreshold: 0.30, minCount: 3, watchThreshold: 0.20 };

    const byExercise = exercises.map(function (ex) {
      const rs = records.filter(function (r) { return r.ex === ex.id; });
      const students = Array.from(new Set(rs.map(function (r) { return r.student; }))).sort();
      const n = students.length;

      const labelRows = [];
      const seen = {};
      rs.forEach(function (r) {
        const c = confirms[r.id] || {};
        const isU0 = r.label === 'U0';
        if (!seen[r.label]) seen[r.label] = { code: r.label, students: new Set(), records: [], confirmed: 0, rejected: 0, pending: 0 };
        const bucket = seen[r.label];
        bucket.students.add(r.student);
        bucket.records.push(r.id);
        if (c.decision === '确认') bucket.confirmed += 1;
        else if (c.decision === '否定') bucket.rejected += 1;
        else bucket.pending += 1;
        bucket.isUncertain = isU0;
      });

      Object.keys(seen).forEach(function (code) {
        const b = seen[code];
        labelRows.push({
          code: code,
          count: b.students.size,
          recordCount: b.records.length,
          students: Array.from(b.students).sort(),
          confirmed: b.confirmed,
          rejected: b.rejected,
          pending: b.pending,
          level: levelOf(b.students.size, n, !!b.isUncertain, rules)
        });
      });
      labelRows.sort(function (a, b) {
        const rank = { '共性': 0, '需关注': 1, '个案': 2, '待核对': 3 };
        return (rank[a.level] - rank[b.level]) || (b.count - a.count);
      });

      const qRows = ex.questions.map(function (q) {
        const qr = rs.filter(function (r) { return r.q === q.id; });
        const tags = {};
        qr.forEach(function (r) { tags[r.label] = (tags[r.label] || 0) + 1; });
        return {
          q: q.id, short: q.short, target: q.target,
          records: qr.length,
          tags: Object.keys(tags).map(function (k) { return k + '×' + tags[k]; }).join(' ') || '—'
        };
      });

      const lowConf = rs.filter(function (r) { return r.conf === '低'; }).length;

      return {
        ex: ex, studentCount: n, students: students,
        recordCount: rs.length, labelRows: labelRows, qRows: qRows,
        lowConfidence: lowConf,
        uncertain: rs.filter(function (r) { return r.label === 'U0'; }).length,
        issues: labelRows.filter(function (x) { return x.level === LEVELS.COMMON || x.level === LEVELS.WATCH; })
      };
    });

    // 待追问 / 待核对清单
    const followups = [];
    records.forEach(function (r) {
      const c = confirms[r.id] || {};
      const reasons = [];
      if (r.label === 'U0') reasons.push('转写不确定，须核对原件后才能判断是否答错');
      else if (r.conf === '低') reasons.push('转写置信度低，答案判定存疑');
      if (c.decision === '否定') reasons.push('教师已否定原标签，需重新判因');
      if (c.decision === '待追问') reasons.push('教师标记为待课堂追问');
      if (reasons.length) {
        followups.push({
          id: r.id, ex: r.ex, student: r.student, q: r.q,
          raw: r.raw, label: r.label, reasons: reasons
        });
      }
    });

    return { byExercise: byExercise, followups: followups, rules: rules };
  }

  /** 由汇总结果生成"下一课调整"候选（每条都需教师逐条处置） */
  function buildNextLesson(summary) {
    const out = [];
    summary.byExercise.forEach(function (exSum) {
      exSum.issues.forEach(function (row) {
        const m = LESSON_MAP[row.code];
        if (!m) return;
        out.push({
          key: exSum.ex.id + '-' + row.code,
          ex: exSum.ex.id,
          exTitle: exSum.ex.title,
          code: row.code,
          level: row.level,
          count: row.count,
          students: row.students,
          ask: m.ask,
          example: m.example,
          practice: m.practice,
          slide: m.slide,
          probe: m.probe,
          status: '待处置',      // 待处置 / 采用 / 修改后采用 / 不采用
          teacherEdit: ''
        });
      });
    });
    return out;
  }

  /** 新题表现统计 */
  function probeStats(records, probes) {
    const keys = Object.keys(probes || {});
    const tally = { '独立正确': 0, '提示后正确': 0, '仍错': 0, '未测': 0 };
    keys.forEach(function (k) {
      const v = probes[k];
      if (tally[v.result] === undefined) tally[v.result] = 0;
      tally[v.result] += 1;
    });
    return { total: keys.length, tally: tally };
  }

  /** 净耗时：所有环节相加，与原有手工流程对比 */
  function timing(t) {
    t = t || {};
    const sum = ['collect', 'upload', 'recognize', 'check', 'revise']
      .reduce(function (a, k) { return a + (Number(t[k]) || 0); }, 0);
    const baseline = Number(t.baseline) || 0;
    return {
      aiPath: sum,
      baseline: baseline,
      delta: baseline ? sum - baseline : null,
      ratio: baseline ? (sum / baseline) : null
    };
  }

  return {
    LEVELS: LEVELS,
    LESSON_MAP: LESSON_MAP,
    summarize: summarize,
    buildNextLesson: buildNextLesson,
    probeStats: probeStats,
    timing: timing,
    indexById: indexById
  };
});
