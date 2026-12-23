/* 教师端原型：纸面练习 → 错误标签 → 汇总 → 教师确认 → 下一课 → 新题
 * 纯本地运行，无任何网络请求。
 */
(function () {
  'use strict';

  const M = window.WBMock;
  const E = window.WBEngine;
  const storageSlot = 'wb-teacher-proto-v1';

  const DEFAULT_STATE = {
    confirms: {},   // recordId -> {decision, note}
    plan: {},       // planKey -> {status, teacherEdit}
    probes: {},     // `${ex}|${student}` -> {result, note}
    timing: { baseline: '', collect: '', upload: '', recognize: '', check: '', revise: '' },
    versions: []
  };

  let state = load();

  function load() {
    try {
      const raw = localStorage.getItem(storageSlot);
      if (!raw) return JSON.parse(JSON.stringify(DEFAULT_STATE));
      const s = JSON.parse(raw);
      return Object.assign(JSON.parse(JSON.stringify(DEFAULT_STATE)), s);
    } catch (e) {
      return JSON.parse(JSON.stringify(DEFAULT_STATE));
    }
  }
  function save() {
    try { localStorage.setItem(storageSlot, JSON.stringify(state)); } catch (e) {}
  }
  function log(action, detail) {
    state.versions.unshift({
      at: new Date().toLocaleString('zh-CN', { hour12: false }),
      action: action, detail: detail || ''
    });
    if (state.versions.length > 200) state.versions.length = 200;
  }
  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function label(code) {
    const l = M.LABELS.find(function (x) { return x.code === code; });
    return l || { code: code, name: code, hint: '' };
  }
  function exById(id) { return M.EXERCISES.find(function (e) { return e.id === id; }); }
  function studentsOf(ex) {
    return Array.from(new Set(M.RECORDS.filter(function (r) { return r.ex === ex; })
      .map(function (r) { return r.student; }))).sort();
  }
  function badge(level) {
    const cls = level === '共性' ? 'b-red' : level === '需关注' ? 'b-orange' : level === '待核对' ? 'b-gray' : 'b-blue';
    return '<span class="badge ' + cls + '">' + esc(level) + '</span>';
  }

  /* ---------------- 步骤导航 ---------------- */
  const STEPS = [
    { id: 'step1', nav: '① 原始作答', render: renderStep1 },
    { id: 'step2', nav: '② 汇总与共性', render: renderStep2 },
    { id: 'step3', nav: '③ 教师确认', render: renderStep3 },
    { id: 'step4', nav: '④ 下一课调整', render: renderStep4 },
    { id: 'step5', nav: '⑤ 新题表现', render: renderStep5 },
    { id: 'step6', nav: '⑥ 耗时 · 版本 · 导出', render: renderStep6 }
  ];
  let current = 'step1';

  function showStep(id) {
    current = id;
    STEPS.forEach(function (s) {
      document.getElementById(s.id).classList.toggle('active', s.id === id);
    });
    document.querySelectorAll('#nav button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.step === id);
    });
    const s = STEPS.find(function (x) { return x.id === id; });
    s.render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------------- ① 原始作答 ---------------- */
  let filterEx = 'ALL';
  function renderStep1() {
    const rows = M.RECORDS.filter(function (r) { return filterEx === 'ALL' || r.ex === filterEx; });
    const html = [];
    html.push('<p class="lead">这是教师从纸面练习上录入的 <b>' + M.RECORDS.length + '</b> 条记录。' +
      '每条的“教师标签”是<b>批改时在纸上画的记号</b>，不是 AI 判的。' +
      '标 <b>U0</b> 的是<b>字迹看不清</b>，不是答错——它们不会进入错误统计。</p>');
    html.push('<div class="toolbar"><label>筛练习：</label><select id="filterEx">' +
      ['ALL'].concat(M.EXERCISES.map(function (e) { return e.id; })).map(function (v) {
        return '<option value="' + v + '"' + (filterEx === v ? ' selected' : '') + '>' + (v === 'ALL' ? '全部' : '练习' + v) + '</option>';
      }).join('') + '</select>' +
      '<span class="hint">共 ' + rows.length + ' 条</span></div>');
    html.push('<table class="grid"><thead><tr>' +
      '<th>记录编号</th><th>学生</th><th>题</th><th>教师录入的转写</th><th>转写置信</th><th>教师标签</th><th>性质</th></tr></thead><tbody>');
    rows.forEach(function (r) {
      const l = label(r.label);
      const isU = r.label === 'U0';
      html.push('<tr class="' + (isU ? 'row-u' : '') + '">' +
        '<td class="mono">' + esc(r.id) + '</td>' +
        '<td>' + esc(r.student) + '</td>' +
        '<td>' + esc(r.q) + ' ' + esc((exById(r.ex).questions.find(function (q) { return q.id === r.q; }) || {}).short || '') + '</td>' +
        '<td>' + esc(r.raw) + '</td>' +
        '<td><span class="conf conf-' + (r.conf === '高' ? 'h' : r.conf === '中' ? 'm' : 'l') + '">' + esc(r.conf) + '</span></td>' +
        '<td><b>' + esc(r.label) + '</b> ' + esc(l.name) + '</td>' +
        '<td>' + (isU ? '<b class="warn">转写不确定</b>' : '答案/表现判定') + '</td>' +
        '</tr>');
    });
    html.push('</tbody></table>');
    html.push('<div class="note"><b>为什么把 U0 单列？</b>如果把“看不清”当成“写错了”，' +
      '汇总出来的“共性问题”就是假的，教师下一课会去补一个根本不存在的漏洞。' +
      '本原型的规则是：<b>U0 只进“待核对原件”清单，不进入错误统计</b>。</div>');
    document.getElementById('step1').innerHTML = html.join('');
    document.getElementById('filterEx').addEventListener('change', function (e) {
      filterEx = e.target.value; renderStep1();
    });
  }

  /* ---------------- ② 汇总 ---------------- */
  function renderStep2() {
    const sum = E.summarize(M.RECORDS, M.EXERCISES, state.confirms, M.META.rules);
    window.__lastSummary = sum;
    const html = [];
    html.push('<p class="lead">规则：同一标签涉及的学生数 ÷ 有记录学生数 ≥ <b>30%</b> 且 ≥ <b>3 人</b> → ' +
      '<b>共性</b>；≥20% 且 ≥3 人 → <b>需关注</b>；其余为<b>个案</b>。阈值可调，调了结论会变——这正是要教师判断、而不是让 AI 定性的原因。</p>');

    sum.byExercise.forEach(function (x) {
      html.push('<div class="card">');
      html.push('<div class="card-h"><h3>练习' + x.ex.id + '　' + esc(x.ex.title) + '</h3>' +
        '<span class="hint">' + esc(x.ex.grade) + ' · ' + esc(x.ex.kind) + ' · 有记录学生 ' + x.studentCount + ' 人 · 记录 ' + x.recordCount + ' 条</span></div>');
      html.push('<table class="grid compact"><thead><tr><th>标签</th><th>含义</th><th>涉及学生</th><th>学生数</th><th>占比</th><th>已确认 / 否定 / 待确认</th><th>判定</th></tr></thead><tbody>');
      x.labelRows.forEach(function (r) {
        const pct = x.studentCount ? Math.round(r.count / x.studentCount * 100) : 0;
        html.push('<tr><td class="mono"><b>' + esc(r.code) + '</b></td>' +
          '<td>' + esc(label(r.code).name) + '</td>' +
          '<td class="mono">' + esc(r.students.join(' ')) + '</td>' +
          '<td>' + r.count + '</td><td>' + pct + '%</td>' +
          '<td>' + r.confirmed + ' / ' + r.rejected + ' / ' + r.pending + '</td>' +
          '<td>' + badge(r.level) + '</td></tr>');
      });
      html.push('</tbody></table>');
      html.push('<details><summary>按题看（' + x.ex.questions.length + ' 题）</summary><table class="grid compact"><thead><tr><th>题</th><th>考点</th><th>记录数</th><th>标签分布</th></tr></thead><tbody>');
      x.qRows.forEach(function (q) {
        html.push('<tr><td class="mono">' + esc(q.q) + '</td><td>' + esc(q.short) + '<br><span class="hint">' + esc(q.target) + '</span></td>' +
          '<td>' + q.records + '</td><td class="mono">' + esc(q.tags) + '</td></tr>');
      });
      html.push('</tbody></table></details>');
      if (x.ex.note) html.push('<p class="hint">说明：' + esc(x.ex.note) + '</p>');
      html.push('</div>');
    });

    html.push('<div class="card"><div class="card-h"><h3>待核对原件 / 待追问（' + sum.followups.length + ' 条）</h3>' +
      '<span class="hint">这些<b>不能</b>直接生成教学建议</span></div>');
    if (!sum.followups.length) html.push('<p class="hint">暂无。</p>');
    else {
      html.push('<table class="grid compact"><thead><tr><th>记录</th><th>转写</th><th>原标签</th><th>为什么要追问</th></tr></thead><tbody>');
      sum.followups.forEach(function (f) {
        html.push('<tr><td class="mono">' + esc(f.id) + '</td><td>' + esc(f.raw) + '</td>' +
          '<td class="mono">' + esc(f.label) + '</td><td>' + esc(f.reasons.join('；')) + '</td></tr>');
      });
      html.push('</tbody></table>');
    }
    html.push('</div>');
    document.getElementById('step2').innerHTML = html.join('');
  }

  /* ---------------- ③ 教师确认 ---------------- */
  function renderStep3() {
    const html = [];
    html.push('<p class="lead">逐条处置 AI 之前的纸面标签。<b>这一步不能省</b>：只有“确认”的标签才进入下一课的依据；“否定”的会被退回重新判因。</p>');
    const pending = M.RECORDS.filter(function (r) { return !(state.confirms[r.id] || {}).decision; }).length;
    html.push('<div class="toolbar"><span class="hint">尚未处置 ' + pending + ' / ' + M.RECORDS.length + ' 条</span>' +
      '<button class="btn ghost" id="confirmAllUncertain">把全部 U0 标为“待追问”（仅登记，不代表答错）</button></div>');

    M.EXERCISES.forEach(function (ex) {
      const rs = M.RECORDS.filter(function (r) { return r.ex === ex.id; });
      html.push('<div class="card"><div class="card-h"><h3>练习' + ex.id + '　' + esc(ex.title) + '</h3></div>');
      rs.forEach(function (r) {
        const c = state.confirms[r.id] || {};
        const l = label(r.label);
        html.push('<div class="conf-row" data-id="' + esc(r.id) + '">');
        html.push('<div class="conf-main"><span class="mono">' + esc(r.id) + '</span> · ' + esc(r.student) + ' · ' + esc(r.q) + '　' +
          '<b>' + esc(r.label) + '</b> ' + esc(l.name) + (r.label === 'U0' ? ' <span class="warn">（转写不确定）</span>' : '') + '</div>');
        html.push('<div class="conf-raw">' + esc(r.raw) + ' <span class="hint">' + esc(r.note || '') + '</span></div>');
        html.push('<div class="conf-ctl">');
        ['确认', '否定', '待追问'].forEach(function (d) {
          html.push('<label class="radio"><input type="radio" name="d-' + esc(r.id) + '" value="' + d + '"' +
            (c.decision === d ? ' checked' : '') + '> ' + d + '</label>');
        });
        html.push('<input class="note-in" type="text" placeholder="备注（必填：凭什么这样判断）" value="' + esc(c.note || '') + '">');
        html.push('</div></div>');
      });
      html.push('</div>');
    });
    document.getElementById('step3').innerHTML = html.join('');
  }

  /* ---------------- ④ 下一课调整 ---------------- */
  function renderStep4() {
    const sum = window.__lastSummary || E.summarize(M.RECORDS, M.EXERCISES, state.confirms, M.META.rules);
    const plan = E.buildNextLesson(sum);
    const html = [];
    html.push('<p class="lead">下面是<b>规则生成的候选</b>（不是模型输出，也不是最终教案）。每条必须由教师选“采用 / 修改后采用 / 不采用”，' +
      '“修改后采用”必须写出改动。<b>未处置的条目不得直接进课堂。</b></p>');
    if (!plan.length) html.push('<div class="note">没有达到“共性/需关注”阈值的条目。可回到步骤②调阈值，或按个案处理。</div>');
    plan.forEach(function (p, i) {
      const st = state.plan[p.key] || { status: '待处置', teacherEdit: '' };
      html.push('<div class="card plan" data-key="' + esc(p.key) + '">');
      html.push('<div class="card-h"><h3>' + (i + 1) + '. 练习' + p.ex + ' · ' + esc(p.code) + ' ' + esc(label(p.code).name) + '</h3>' +
        badge(p.level) + '<span class="hint">' + p.count + ' 人：' + esc(p.students.join(' ')) + '</span></div>');
      html.push('<table class="kv">');
      html.push('<tr><th>改哪句提问</th><td>' + esc(p.ask) + '</td></tr>');
      html.push('<tr><th>换哪个例题</th><td>' + esc(p.example) + '</td></tr>');
      html.push('<tr><th>课堂练习</th><td>' + esc(p.practice) + '</td></tr>');
      html.push('<tr><th>课件修改</th><td>' + esc(p.slide) + '</td></tr>');
      html.push('<tr class="probe"><th>同难度新题</th><td>' + esc(p.probe) + '　<span class="hint">用于检验是否真的改变</span></td></tr>');
      html.push('</table>');
      html.push('<div class="conf-ctl">');
      ['待处置', '采用', '修改后采用', '不采用'].forEach(function (s) {
        html.push('<label class="radio"><input type="radio" name="p-' + esc(p.key) + '" value="' + s + '"' +
          (st.status === s ? ' checked' : '') + '> ' + s + '</label>');
      });
      html.push('</div>');
      html.push('<textarea class="edit" rows="2" placeholder="修改后采用时必填：我实际会怎么改？为什么？">' + esc(st.teacherEdit) + '</textarea>');
      html.push('</div>');
    });
    document.getElementById('step4').innerHTML = html.join('');
  }

  /* ---------------- ⑤ 新题表现 ---------------- */
  function renderStep5() {
    const html = [];
    html.push('<p class="lead">下一课用<b>同难度新题</b>检验。这里只记“这名学生这次做到了什么”，不记分数、不做排名。</p>');
    M.EXERCISES.forEach(function (ex) {
      html.push('<div class="card"><div class="card-h"><h3>练习' + ex.id + ' 的跟进</h3><span class="hint">' + esc(ex.title) + '</span></div>');
      html.push('<table class="grid compact"><thead><tr><th>学生</th><th>原记录中的标签</th><th>新题表现</th><th>备注（他是怎么解释的）</th></tr></thead><tbody>');
      studentsOf(ex.id).forEach(function (st) {
        const key = ex.id + '|' + st;
        const v = state.probes[key] || { result: '未测', note: '' };
        const tags = Array.from(new Set(M.RECORDS.filter(function (r) { return r.ex === ex.id && r.student === st; })
          .map(function (r) { return r.label; }))).join(' ');
        html.push('<tr data-key="' + esc(key) + '"><td class="mono">' + esc(st) + '</td><td class="mono">' + esc(tags) + '</td><td>');
        ['未测', '独立正确', '提示后正确', '仍错'].forEach(function (o) {
          html.push('<label class="radio"><input type="radio" name="pr-' + esc(key) + '" value="' + o + '"' +
            (v.result === o ? ' checked' : '') + '> ' + o + '</label>');
        });
        html.push('</td><td><input class="note-in" type="text" value="' + esc(v.note || '') + '" placeholder="例如：能说出“这句管着后面两句”"></td></tr>');
      });
      html.push('</tbody></table></div>');
    });
    document.getElementById('step5').innerHTML = html.join('');
  }

  /* ---------------- ⑥ 耗时 / 版本 / 导出 ---------------- */
  function renderStep6() {
    const t = state.timing || {};
    const r = E.timing(t);
    const html = [];
    html.push('<p class="lead">只算<b>净耗时</b>：把“准备 + 采集 + 上传 + 识别 + 核对 + 返工”全部加起来，再与原来的纯手工流程比。' +
      '生成很快但核对很久，就是不省时。</p>');
    html.push('<div class="card"><div class="card-h"><h3>本次一条龙耗时（分钟）</h3></div><table class="kv form">');
    [['baseline', '原手工流程（批改 + 汇总）'], ['collect', 'T1 采集（拍照/整理）'], ['upload', 'T2 上传'],
     ['recognize', 'T3 识别/生成'], ['check', 'T4 教师核对'], ['revise', 'T5 返工']].forEach(function (p) {
      html.push('<tr><th>' + p[1] + '</th><td><input type="number" min="0" step="1" data-t="' + p[0] + '" value="' + esc(t[p[0]] || '') + '"> 分钟</td></tr>');
    });
    html.push('</table>');
    html.push('<div class="result">AI 路径合计 <b>' + r.aiPath + '</b> 分钟；手工基线 <b>' + (r.baseline || '—') + '</b> 分钟；' +
      (r.delta === null ? '<span class="hint">请填基线才能比较</span>' :
        (r.delta <= 0 ? '<b class="good">净省 ' + Math.abs(r.delta) + ' 分钟</b>' : '<b class="warn">净多 ' + r.delta + ' 分钟</b>')) + '</div>');
    html.push('</div>');

    html.push('<div class="card"><div class="card-h"><h3>版本与操作记录（' + state.versions.length + ' 条）</h3><span class="hint">最新在上</span></div>');
    if (!state.versions.length) html.push('<p class="hint">还没有操作记录。</p>');
    else {
      html.push('<table class="grid compact"><thead><tr><th>时间</th><th>动作</th><th>内容</th></tr></thead><tbody>');
      state.versions.slice(0, 40).forEach(function (v) {
        html.push('<tr><td class="mono">' + esc(v.at) + '</td><td>' + esc(v.action) + '</td><td class="mono">' + esc(v.detail) + '</td></tr>');
      });
      html.push('</tbody></table>');
    }
    html.push('</div>');

    html.push('<div class="card"><div class="card-h"><h3>导出</h3><span class="hint">导出内容含模拟数据与你的处置，可用于教研复盘</span></div>' +
      '<div class="toolbar">' +
      '<button class="btn" id="expJson">导出完整 JSON</button>' +
      '<button class="btn" id="expCsv">导出汇总 CSV</button>' +
      '<button class="btn" id="expMd">导出下一课方案（Markdown）</button>' +
      '<button class="btn ghost" id="doPrint">打印本页</button>' +
      '<button class="btn danger" id="doReset">清空我的处置</button>' +
      '</div><p class="hint">清空只删本机浏览器里保存的处置记录，不会改动 data.js 里的模拟数据。</p></div>');

    document.getElementById('step6').innerHTML = html.join('');

    document.querySelectorAll('#step6 input[data-t]').forEach(function (inp) {
      inp.addEventListener('change', function () {
        state.timing[inp.dataset.t] = inp.value;
        save(); renderStep6();
      });
    });
    document.getElementById('expJson').addEventListener('click', exportJson);
    document.getElementById('expCsv').addEventListener('click', exportCsv);
    document.getElementById('expMd').addEventListener('click', exportMd);
    document.getElementById('doPrint').addEventListener('click', function () { window.print(); });
    document.getElementById('doReset').addEventListener('click', function () {
      if (!confirm('确认清空本机的处置记录？此操作不可撤销。')) return;
      state = JSON.parse(JSON.stringify(DEFAULT_STATE));
      save(); showStep('step1');
    });
  }

  /* ---------------- 导出 ---------------- */
  function download(name, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function exportJson() {
    const sum = E.summarize(M.RECORDS, M.EXERCISES, state.confirms, M.META.rules);
    const payload = {
      meta: M.META, exportedAt: new Date().toISOString(),
      state: state, summary: sum,
      plan: E.buildNextLesson(sum), timing: E.timing(state.timing)
    };
    download('教师试训原型-处置记录.json', JSON.stringify(payload, null, 2), 'application/json');
    log('导出', 'JSON'); save();
  }
  function exportCsv() {
    const sum = E.summarize(M.RECORDS, M.EXERCISES, state.confirms, M.META.rules);
    const lines = ['练习,标签,含义,涉及学生数,学生,占比,已确认,否定,待确认,判定'];
    sum.byExercise.forEach(function (x) {
      x.labelRows.forEach(function (r) {
        const pct = x.studentCount ? Math.round(r.count / x.studentCount * 100) : 0;
        lines.push([x.ex.id, r.code, label(r.code).name, r.count, r.students.join(' '), pct + '%',
          r.confirmed, r.rejected, r.pending, r.level].map(function (v) {
          return '"' + String(v).replace(/"/g, '""') + '"';
        }).join(','));
      });
    });
    download('汇总-模拟数据.csv', '\ufeff' + lines.join('\n'), 'text/csv;charset=utf-8');
    log('导出', 'CSV'); save();
  }
  function exportMd() {
    const sum = E.summarize(M.RECORDS, M.EXERCISES, state.confirms, M.META.rules);
    const plan = E.buildNextLesson(sum);
    const L = [];
    L.push('# 下一课调整方案（原型导出）');
    L.push('');
    L.push('> 数据来源：**模拟数据**（' + M.META.version + '，' + M.META.builtAt + '）。不含真实学生信息。');
    L.push('> 班级：' + M.META.klass + '　导出时间：' + new Date().toLocaleString('zh-CN'));
    L.push('');
    L.push('## 一、证据（教师已确认的标签）');
    sum.byExercise.forEach(function (x) {
      L.push('');
      L.push('### 练习' + x.ex.id + '：' + x.ex.title);
      L.push('');
      L.push('| 标签 | 含义 | 学生数 | 判定 | 已确认 |');
      L.push('| --- | --- | --- | --- | --- |');
      x.labelRows.forEach(function (r) {
        L.push('| ' + r.code + ' | ' + label(r.code).name + ' | ' + r.count + '（' + r.students.join(' ') + '） | ' + r.level + ' | ' + r.confirmed + ' |');
      });
    });
    L.push('');
    L.push('## 二、下一课的具体改动');
    plan.forEach(function (p, i) {
      const st = state.plan[p.key] || { status: '待处置', teacherEdit: '' };
      L.push('');
      L.push('### ' + (i + 1) + '. ' + p.ex + ' · ' + p.code + ' ' + label(p.code).name + '（' + p.level + '，' + p.count + ' 人）');
      L.push('- 处置：**' + st.status + '**' + (st.teacherEdit ? '　改动：' + st.teacherEdit : ''));
      L.push('- 提问：' + p.ask);
      L.push('- 例题：' + p.example);
      L.push('- 练习：' + p.practice);
      L.push('- 课件：' + p.slide);
      L.push('- 同难度新题：' + p.probe);
    });
    L.push('');
    L.push('## 三、待核对 / 待追问');
    if (!sum.followups.length) L.push('无。');
    sum.followups.forEach(function (f) { L.push('- ' + f.id + '（' + f.raw + '）：' + f.reasons.join('；')); });
    L.push('');
    L.push('## 四、净耗时');
    const t = E.timing(state.timing);
    L.push('AI 路径 ' + t.aiPath + ' 分钟；手工基线 ' + (t.baseline || '未填') + ' 分钟；差 ' + (t.delta === null ? '—' : t.delta) + ' 分钟。');
    download('下一课调整方案-原型导出.md', L.join('\n'), 'text/markdown;charset=utf-8');
    log('导出', 'Markdown 方案'); save();
  }

  /* ---------------- 初始化 ---------------- */
  document.addEventListener('DOMContentLoaded', function () {
    const nav = document.getElementById('nav');
    nav.innerHTML = STEPS.map(function (s) {
      return '<button data-step="' + s.id + '">' + s.nav + '</button>';
    }).join('');
    nav.addEventListener('click', function (e) {
      const b = e.target.closest('button[data-step]');
      if (b) showStep(b.dataset.step);
    });
    document.getElementById('meta').innerHTML =
      '<span class="badge b-warn">模拟数据 · 非真实学生</span> ' +
      '<span class="hint">' + M.META.klass + ' · ' + M.META.version + ' · 规则汇总（不调用模型）</span>';

    /* 事件委托：只绑一次，避免每次重渲染重复注册 */
    document.getElementById('step3').addEventListener('change', function (e) {
      const row = e.target.closest('.conf-row');
      if (!row) return;
      const id = row.dataset.id;
      state.confirms[id] = state.confirms[id] || { decision: '', note: '' };
      if (e.target.type === 'radio') {
        state.confirms[id].decision = e.target.value;
        log('教师确认', id + ' → ' + e.target.value);
      } else if (e.target.classList.contains('note-in')) {
        state.confirms[id].note = e.target.value;
      }
      save();
      const left = M.RECORDS.filter(function (r) { return !(state.confirms[r.id] || {}).decision; }).length;
      const hint = document.querySelector('#step3 .toolbar .hint');
      if (hint) hint.textContent = '尚未处置 ' + left + ' / ' + M.RECORDS.length + ' 条';
    });
    document.getElementById('step3').addEventListener('click', function (e) {
      if (!e.target || e.target.id !== 'confirmAllUncertain') return;
      M.RECORDS.filter(function (r) { return r.label === 'U0'; }).forEach(function (r) {
        if (!(state.confirms[r.id] || {}).decision) {
          state.confirms[r.id] = { decision: '待追问', note: '字迹不清，待核对原件' };
          log('教师确认', r.id + ' → 待追问（批量：转写不确定）');
        }
      });
      save(); renderStep3();
    });
    document.getElementById('step4').addEventListener('change', function (e) {
      const card = e.target.closest('.plan');
      if (!card) return;
      const key = card.dataset.key;
      state.plan[key] = state.plan[key] || { status: '待处置', teacherEdit: '' };
      if (e.target.type === 'radio') {
        state.plan[key].status = e.target.value;
        log('下一课调整', key + ' → ' + e.target.value);
      } else if (e.target.classList.contains('edit')) {
        state.plan[key].teacherEdit = e.target.value;
      }
      save();
    });
    document.getElementById('step5').addEventListener('change', function (e) {
      const tr = e.target.closest('tr[data-key]');
      if (!tr) return;
      const key = tr.dataset.key;
      state.probes[key] = state.probes[key] || { result: '未测', note: '' };
      if (e.target.type === 'radio') {
        state.probes[key].result = e.target.value;
        log('新题记录', key + ' → ' + e.target.value);
      } else {
        state.probes[key].note = e.target.value;
      }
      save();
    });

    showStep('step1');
  });
})();
