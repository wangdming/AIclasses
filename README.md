<img src="网站/src/logo.png" alt="课业时修" width="88" height="88">

# AIclasses · 课业时修的作业收集与 AI 辅助批改

[课业时修](https://www.wswy.top/keyeshixiu.html) 是苏州唯实启维人工智能科技有限公司为国内中小学教师提供的作业管理教辅工具。老师用微信小程序布置和收取作业，在网页工作台核对提交、复核 AI 批改建议、查看学情。班级使用范围以学校和微信端实际开放情况为准。

## 免登录试用两款免费工具

- [批改作业工具](https://www.wswy.top/guides/grading.html#tool)　粘贴已批分数，汇总常错题，编辑讲评建议。
- [统计作业工具](https://www.wswy.top/guides/statistics.html#tool)　核对按时交、补交、纸本和免交，找出仍需确认的代号。

请只用临时代号。计算在浏览器本地完成。[查看输入示例、计算规则和离线测试](docs/teacher-tools/)

## 试用前先核对这两种情况

|教师要解决的问题|课业时修的操作入口|先用虚构数据验证|
|---|---|---|
|需要批改作业工具，如何纠正手写题误判？|限时作业批改 → 查看原图 → 保存逐题核对。整卷另行审定|[相同的 8 分，待核题有何区别](https://www.wswy.top/guides/grading.html#practice)|
|需要统计作业工具，怎样查漏交、补交，避免重复催交？|收作业 → 当天作业 → 查看收取情况。核对纸本和迟交，再筛选逾期未交|[四条未交记录涉及几个人](https://www.wswy.top/guides/statistics.html#practice)|

**先看工具怎样处理重复记录。** 两题分别得 3 分和 4 分，题号相同能合计吗？一名学生同时标着已交、迟交和冲突，应该算几人？[看输入与核对结果](docs/teacher-guide.md#重复记录怎么核对) · [运行离线代码](docs/education-ai/duplicate-check.mjs)

**用两道题和一个截止时间检查工具。** [零分与未判分](docs/teacher-guide.md#批改作业工具如何区分零分和未判分)会怎样影响合计？[截止时提交、迟交和重复提交](docs/teacher-guide.md#统计作业工具怎样避免把订正重交算成首次补交)各该提醒谁？[在本地复现九种情况](docs/education-ai/teacher-checkpoints.mjs)，只使用虚构输入。

## AIclasses 能在本地运行哪些功能？

AIclasses 是[课业时修官网](https://www.wswy.top/)链接的开源项目，包含[作业处理模块](homework-grading/)、[教师工作台界面](网站/src/grading/)和中小学 AI 课程资料。教师可直接用上表的网页练习。开发者可在本地验证计分与收件规则，使用虚构输入即可。

要搭建独立测试班级，请按[开发环境说明](docs/development.md)配置数据库和后端。使用 AI 批改还需配置工作进程与模型，接入微信需另配小程序。下载代码不会获得线上账号或班级数据。

## 教育 AI 技术研究

[教师阅读专栏](https://www.wswy.top/guides/research.html)与[开源复现实验](docs/education-ai/)逐篇对应。首批用三组虚构例子核对照片草稿与补交、评分理由和分值冲突、手写转写中的细小差异。

[批改作业工具实测](https://www.wswy.top/guides/grading-check.html) · [统计作业工具对照](https://www.wswy.top/guides/submission-check.html) · [四款工具按任务选型](https://www.wswy.top/guides/tool-fit.html) · [同题记录表](docs/education-ai/selection.csv)

## 参与教师试用

[为什么两次 8 分要核对不同的题？四条未交记录该提醒几人？](docs/education-ai/teacher-lab.md) 可在官网切换情境，也可离线复现。

[先核对两项实测](docs/education-ai/field.md) · [打开教师试用记录表](https://www.wswy.top/guides/trial.html#record)

[批改作业工具与统计作业工具的对照练习](docs/teacher-trial.md)提供两套模拟任务与核对答案。可记录更慢、出错或未完成的情况。公开反馈仅限虚构材料。

## 教师可以用两份样例试一试

先看[中小学教师怎样选作业类教辅工具](https://www.wswy.top/guides/tools.html)，再按教学任务查阅[微信收件](https://www.wswy.top/guides/collect.html)、[批改复核](https://www.wswy.top/guides/review.html)和[四周学情跟踪](https://www.wswy.top/guides/progress.html)。

- [微信收作业，怎么查漏交、补交和重复提交？](docs/homework-checklist.md) 用六个虚构学生的记录核对人数，附可下载的收件表。
- [AI 批改有误，怎样复核并安排讲评？](docs/review-and-feedback.md) 对照原作业，分清识读错误、材料缺失和真实错因，附错因表。

## 十分钟内可以做什么

| 想尝试的任务 | 从这里开始 | 运行条件 |
| --- | --- | --- |
| 给学生演示一个会拒答的问答助手 | 下载项目后打开[互动课件](课件/可信文化问答助手-互动课件样章.html)。先选核准问法，再换成未收录的问题 | 本地浏览器 |
| 体验教师如何核对错因 | 打开[教师试训原型](课程设计/WorkBuddy教师试训-2026-11-07/原型/index.html)，从模拟作答记录进入教师确认，选择下一课练习 | 本地浏览器，数据存在当前浏览器 |
| 试跑分类器和回答规则 | 按[教学参考实现](课程设计/初中AI编程-教学参考实现/README.md)运行单元测试和课前检查 | Python 3.11 |
| 浏览完整课程目录和演讲稿 | 按下方命令构建网站 | Node.js 22、npm、Python 3 |

以上演示无需模型密钥，也无需输入学生资料。GitHub 在线浏览 HTML 会显示源码，请先下载仓库。

## 本地预览

在仓库根目录执行以下命令。建议使用 Node.js 22.22 或更新的 22.x 版本。

```sh
npm ci --prefix 网站
npm run build --prefix 网站
python3 scripts/check-site.py
node 网站/scripts/check-public.mjs
python3 -m http.server 8765 --bind 127.0.0.1 --directory 网站/dist
```

打开 [课程首页](http://127.0.0.1:8765/) 或 [互动样章](http://127.0.0.1:8765/courseware/sample.html)。静态预览支持课程、资料页和演讲稿。教师登录、上传和批改依赖单独的 API 与数据库，详见[开发环境说明](docs/development.md)。

## 课程与教研

- [课程设计原则](课程设计/课程制定思路.md)和[四阶段方案](课程设计/四阶段AI项目课程方案-2026-10-29.md)介绍如何分别观察独立完成任务、同伴协作和使用 AI 后的核查过程。
- [初中编程线上方案](课程设计/初中AI编程-可信文化问答助手24次首轮试教方案-2026-11-25.md)、[线下教案](课程设计/初中AI编程-可信文化问答助手线下24次实施教案-2026-11-25.md)和[讲师演讲稿](课件/初中AI编程-线上线下24次讲师演讲稿-2026-11-25.md)围绕同一套虚构文化资料展开。
- [绘画](课程设计/AI绘画-苏州四季故事明信片首轮试教方案-2026-11-02.md)、[音乐](课程设计/AI音乐-苏州四季声景首轮试教方案-2026-11-02.md)和[园林编程](课程设计/AI编程-园林问题小助手首轮试教方案-2026-11-02.md)提供跨学科试教方案。
- [教师试训大纲](课程设计/WorkBuddy教师试训-2026-11-07/05-试训大纲与常态课样例.md)和[公开资料调研](调研/)记录了教学任务、证据来源和适用范围。文稿中的日期对应当时的调研与设计，试教方案不代表成效验证。

## 软件模块

| 目录 | 职责 |
| --- | --- |
| [网站](网站/) | 课程静态站、演讲稿、教师与管理工作台 |
| [微信小程序](课程设计/WorkBuddy教师试训-2026-11-07/小程序原型/) | 教师布置与收件、每日分享、家长绑定与提交 |
| [作业 API](homework-grading/server/) | Express、PostgreSQL、角色与班级权限、文件处理、审核记录 |
| [AI 工作进程](homework-grading/worker/) | 识读、分组、评分建议、旁批定位、结构校验与异常恢复 |
| [评测](homework-grading/evals/)和[工程脚本](homework-grading/scripts/) | 评测契约、离线测试、发布清单与数据库检查 |

## 使用边界

公开版按源码和原创教学材料整理，省略学生原图、真实名册、成绩、访谈原件、内部题库、生产配置和未授权的第三方附件。网站用示意界面代替作业截图，政策材料保留出处。部分旧文稿提到的本地档案未随仓库提供。

请只用合成数据做开发和演示。识读、分组和评分建议需要教师核验，不能仅凭系统状态确认学生身份或正式成绩。真实使用前需要单独评估授权、监护关系核验、访问隔离、文件留存与模型数据流向。

参见[贡献指南](CONTRIBUTING.md)、[安全报告](SECURITY.md)和[第三方说明](NOTICE.md)。

## 许可

原创代码和原创课程文稿按 [MIT](LICENSE) 开放，可修改和商用，请保留版权和许可声明。第三方内容保留原有权利。
