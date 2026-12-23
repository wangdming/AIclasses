# 《可信文化问答助手》教学参考实现

版本：2026-11-25 技术复核。用途：供**程序员教师**检查第 6、11—18、21—24 次课的真实代码链。数据全部为虚构课堂资料，不对应真实苏州场所，不是可上线服务，也不是给学生照抄的结课作品。

## 运行与检查

在本目录建立隔离的 Python 3.11 环境。`requirements.txt` 固定了 scikit-learn 1.9.1 与 Streamlit 1.67.0 两个直接依赖的版本，**尚未锁定全部传递依赖**。离线课堂须由教师针对目标操作系统和 Python 版本制作完整的依赖锁与轮包目录，登记哈希，并在每台授课设备断网安装、实测；不要课堂临时联网安装。

macOS／Linux 课前验证命令：

~~~bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m unittest -v test_engine.py
.venv/bin/python evaluate.py
.venv/bin/python preflight.py
.venv/bin/streamlit run app.py --server.address 127.0.0.1 --browser.gatherUsageStats false
~~~

先运行 Python 标准库 unittest 测试脚本 `test_engine.py`，再运行 `evaluate.py` 看真实分类、领域内错例和范围外问题的强制分组。`preflight.py` 只检查**未修改的教师虚构参考包**，核对依赖版本、本机绑定配置、六条核准问法、七条验证题、拒答、冲突资料和互动课件样章是否一致；学生改过的数据不应拿它的固定数字判分。运行 `app.py` 时使用 Streamlit 的启动命令；目录内 `.streamlit/config.toml` 将服务绑定到 127.0.0.1 并关闭使用统计。停课时退出整个 Streamlit 进程。不要把服务绑定到所有网卡或部署到公网。

本目录经隔离 Python 3.11 环境实测：10 项边界测试通过；7 条**虚构验证题**中 6 条主题标签一致，`传统非遗展介绍什么？` 从人工预期的“非遗”错分成“城市历史”。它未获核准问法，最终回答门仍拒答。另两条范围外问题被分类器强制分入已知主题，但回答门拒答；六条核准别名均进入对应固定卡片回答；动态开放时间与游客住址问法拒答。Streamlit 在 127.0.0.1:8767 返回 HTTP 200；AppTest 核对了核准题、未知题、损坏资料／训练文件时停止回答，以及修改资料卡后下一次点击读到新结果。上述数字只证明这份演示数据和软件路径，不能估计真实场景准确率或学生学习成效。

## 程序怎样可控

1. `cards.json` 中每张卡有编号、主题、固定回答、核准问法、来源、核对日期、使用状态和教师审核标记。加载时拒绝未审核卡、状态未知卡、重复编号、归一化后跨卡重复问法或缺字段；这属于程序校验，**不能自动判定事实和版权真实有效**。学生能编辑副本中的 `approved` 字段，所以正式课堂须另有教师只读原卡与允许问法清单，教师人工比对后才认可“已审核”。
2. 输入只做空值、长度和窄范围字符归一化；**只有精确命中核准别名**才能取得卡。未知问法即使被模型预测成已知主题也拒答。不要把关键词黑名单、模糊相似度或模型概率当放行门槛。
3. TfidfVectorizer（中文字符 2—3 元组）和 MultinomialNB 在 train.json 上训练，只输出主题建议；如果主题与卡片不一致或模型报错，程序拒答。模型不能改卡片事实，不能提出新卡片编号，也不能扩大允许的问法。
4. 训练与验证问题按问法族分开。evaluate.py 会拒绝训练／验证共享问法族或完全相同的问题；教师封存的最终题另存，不随学生包分发，不用于调参。
5. `app.py` 使用 Streamlit 原生文本控件输出，不把用户文字拼进不安全 HTML。每次点击重新读取很小的卡片包并训练示例模型，以便课堂修改后立即看到新结果；资料或模型加载失败时页面停止回答。这个做法只适合小规模本机教学原型，不是生产系统的性能方案。本例代码不主动写入输入日志或文件，仍需教师在目标设备核对运行框架、浏览器与操作系统的实际数据行为。学生不得输入真实人名、地址、成绩、照片等资料。
6. 课程第 19—20 次的大模型比较只用教师预存、去标识化的离线样本；此程序不调用任何大模型 API。

**代价：** 这是一门“闭集问答＋小型分类器”的编程课。它会拒绝许多合理但未收录的问法，正好让学生观察覆盖范围、误拒与人工审核成本。它不能声称“懂苏州文化”“回答任意问题”或“可靠识别个人信息”。学生的关键学习是自己解释并修改这些边界。

## 各文件的课内用途

| 文件 | 主要用途 |
| --- | --- |
| engine.py | 第 6 次的别名索引、第 15—16 次的回答放行与拒答、第 21 次的故障分析。 |
| model.py、train.json | 第 9—11 次人工标签、数据与真实分类训练。 |
| validation.json、evaluate.py | 第 10—14 次分组、验证、错例与范围外强制分类。 |
| cards.json | 第 5—6 次资料结构、第 15 次固定事实与出处；实际文化卡须另行核查来源和授权。 |
| app.py、.streamlit/config.toml | 第 17—18 次本机页面与运行控制。 |
| test_engine.py | 第 7—8、16、21—22 次边界测试、调试和回归。 |
| preflight.py | 教师在未修改参考包上核对版本、配置、真实模型输出、回答门、故障资料和互动样章的一致性。 |

教师应先自己运行完整参照版，再制作逐课骨架和故障版，课堂上逐步撤架。不要直接把完整参照版发给学生作为待完成作业。学生个人文件、测试记录与答辩仍须独立留存。

## 核验依据

- [scikit-learn：数据泄漏与 Pipeline](https://scikit-learn.org/stable/common_pitfalls.html)
- [scikit-learn：TfidfVectorizer 字符特征](https://scikit-learn.org/stable/modules/generated/sklearn.feature_extraction.text.TfidfVectorizer.html)
- [scikit-learn：多项式朴素贝叶斯与概率局限](https://scikit-learn.org/stable/modules/naive_bayes.html)
- [Streamlit：本机启动与配置](https://docs.streamlit.io/develop/concepts/architecture/run-your-app)
- [OWASP：提示注入与模型输出边界](https://genai.owasp.org/llm2026/llm012026-prompt-injection/)
