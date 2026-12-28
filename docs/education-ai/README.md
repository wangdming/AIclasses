# 教育 AI 技术研究 · 可复现实验

课业时修研发团队整理。这里给出三组可以离线检查的反例。网页文章面向中小学教师，这里保留输入、断言和修改建议。

在仓库根目录用 Node.js 22.24.0 运行。脚本仅使用虚构数据，无需登录、模型密钥或数据库。

```sh
node docs/education-ai/replay.mjs
node --test homework-grading/server/test/collection-status.test.js homework-grading/worker/test/timed-score-conflict.test.mjs homework-grading/worker/test/timed-general-review.test.mjs
```

若本地缺少模块，按[开发说明](../development.md)安装锁定依赖。2026-12-28 在公开代码基线 `cb94183` 上运行[复现脚本](replay.mjs)通过，上述三份原有测试共 13 项通过。仅验证函数行为，不衡量教学效果或模型准确率。

## 收件状态

[教师版 · 上传、提交与补交](https://www.wswy.top/guides/receipt-states.html) · [收件实现](../../homework-grading/server/src/collection-status.js)

输入假设是同一作业每名学生一行。试着把乙的有效提交时刻从 16:35 改成 16:30，观察原断言在哪一步失败。实现使用严格大于来识别迟交。再看 overlap 用例，冲突标记与有效提交可以同时计入汇总，不能把每个计数相加当人数。

## 单题复评

[教师版 · 评语与分值矛盾](https://www.wswy.top/guides/score-conflict.html) · [复评实现](../../homework-grading/worker/timed-score-conflict.mjs)

候选结果每次只改一个字段。最后一例故意让扣分理由与原句矛盾，返回 null 表示该函数没有拒绝。若把它当成评分正确的证明，这条用例就能暴露问题。对照[原有测试](../../homework-grading/worker/test/timed-score-conflict.test.mjs)检查题号、原答与满分。

## 转写比对

[教师版 · 哪些差异要看原图](https://www.wswy.top/guides/transcript-check.html) · [比对实现](../../homework-grading/worker/timed-answer-evidence.mjs)

最后一组对比「1 2」和「12」。若它们来自两个答题框，先给每个框保留独立题号和位置，再在框内比较。可用[文字与图形任务测试](../../homework-grading/worker/test/timed-general-review.test.mjs)继续查验。

欢迎以合成反例参与讨论。请勿上传真实学生作业、账号信息或含身份信息的截图。
