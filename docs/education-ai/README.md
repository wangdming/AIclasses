# 教育 AI 技术研究 · 可复现实验

课业时修研发团队整理。各组实验均可离线复现。网页文章面向中小学教师，这里保留输入、断言和修改建议。

在仓库根目录用 Node.js 22.24.0 运行。以下首批脚本仅使用虚构数据，无需登录、模型密钥或数据库。

```sh
node docs/education-ai/replay.mjs
node --test homework-grading/server/test/collection-status.test.js homework-grading/worker/test/timed-score-conflict.test.mjs homework-grading/worker/test/timed-general-review.test.mjs
```

若本地缺少模块，按[开发说明](../development.md)安装锁定依赖。2026-12-28 在公开代码基线 `cb94183` 上运行[复现脚本](replay.mjs)通过，上述三份原有测试共 13 项通过。仅验证函数行为，不衡量教学效果或模型准确率。

## 批改和统计工具的选型实验

[为什么两次 8 分要核对不同的题？四条未交记录该提醒几人？](teacher-lab.md) 可在官网切换情境，也可离线复现。

[补充实验与教师核对步骤](field.md)包括逐题复核和真实 PostgreSQL 收件查询，数据库实验另需本地 PostgreSQL 命令行工具。

[下载同题对照记录表](selection.csv) · [实验代码](selection.mjs) · [教师操作说明](../teacher-guide.md)

在仓库根目录运行 `node --test docs/education-ai/selection.mjs`。2026-12-28 在公开基线 `e9206fa` 上使用 Node.js 22.24.0 运行，三组断言全部通过。另运行 `node --test homework-grading/server/test/collection-status.test.js homework-grading/server/test/timed-working-score.test.js`，八项通过。

|教师问题|实际执行的代码|观察与反例|
|---|---|---|
|[批改作业工具怎样处理改分](https://www.wswy.top/guides/grading-check.html)|[工作分数](../../homework-grading/server/src/timed-working-score.js)|十分卷从 7 分暂改到 9 分，原始第二题仍为 0 分。独立测试中的缺分和重复题号都不产生合计。|
|[统计作业工具怎样查漏交和补交](https://www.wswy.top/guides/submission-check.html)|[收件规则](../../homework-grading/server/src/collection-status.js)|按每人一行输入，电子已交从 2 到 3，未交从 2 到 1。故意多传同一人一行，应交从 5 变 6，暴露汇总函数的输入前提。|
|[四款工具按任务怎么选](https://www.wswy.top/guides/tool-fit.html)|[批改进度](../../homework-grading/server/src/collection-result.js)|固定收件 2/2，替换模拟查询返回的两页状态，核对队列、处理中、失败和就绪四种分支。|

本次只调用课业时修公开函数，第三组用模拟查询代替数据库。没有测量模型识别率、设备端体验、数据库写入或教师耗时。其他产品只核对[蜜蜂家校](https://www.mifengjiaoyu.com/)、[班小二](https://www.banxe.cn/pc/html/products.html)与[班级小管家](https://www.banjixiaoguanjia.com/)公开说明。未逐一登录或评分，未说明的能力留给试用确认。

把记录表复制两份，用同一批虚构材料试两款工具。先写下自己的判断，再记下屏幕实际显示的状态、核对步骤、耗时和异常。无法观察的项目填“未核实”，不要上传班级名单或真实作业。

## 首批实验

### 收件状态

[教师版 · 上传、提交与补交](https://www.wswy.top/guides/receipt-states.html) · [收件实现](../../homework-grading/server/src/collection-status.js)

输入假设是同一作业每名学生一行。试着把乙的有效提交时刻从 16:35 改成 16:30，观察原断言在哪一步失败。实现使用严格大于来识别迟交。再看 overlap 用例，冲突标记与有效提交可以同时计入汇总，不能把每个计数相加当人数。

### 单题复评

[教师版 · 评语与分值矛盾](https://www.wswy.top/guides/score-conflict.html) · [复评实现](../../homework-grading/worker/timed-score-conflict.mjs)

候选结果每次只改一个字段。最后一例故意让扣分理由与原句矛盾，返回 null 表示该函数没有拒绝。若把它当成评分正确的证明，这条用例就能暴露问题。对照[原有测试](../../homework-grading/worker/test/timed-score-conflict.test.mjs)检查题号、原答与满分。

### 转写比对

[教师版 · 哪些差异要看原图](https://www.wswy.top/guides/transcript-check.html) · [比对实现](../../homework-grading/worker/timed-answer-evidence.mjs)

最后一组对比「1 2」和「12」。若它们来自两个答题框，先给每个框保留独立题号和位置，再在框内比较。可用[文字与图形任务测试](../../homework-grading/worker/test/timed-general-review.test.mjs)继续查验。

欢迎以合成反例参与讨论。请勿上传真实学生作业、账号信息或含身份信息的截图。
