# 开发与验证

## 离线演示与测试

网页构建从仓库根目录读取课程文稿、互动课件与服务端共用的标注代码，请保留各目录相对位置。各 Node.js 模块有独立的依赖锁。测试需要 Poppler 的 `pdfinfo` 和 `pdftoppm`，Python 3.11，以及 Node.js 22.22 或更高版本的 22.x。

```bash
for dir in 网站 homework-grading/server homework-grading/worker; do
  npm ci --prefix "$dir"
done
bash scripts/check.sh
```

脚本运行本地构建、静态引用检查、Node.js 回归、对象存储模拟测试和试训原型自检。服务端测试使用临时数据库或模拟依赖。编程课程另有[专用虚拟环境及课前检查](../课程设计/初中AI编程-教学参考实现/README.md)。处理扫描件时，按需在独立的 Python 环境安装 [OpenCV 依赖](../homework-grading/worker/requirements-timed-template.txt)。

## 在空白开发数据库启动 API

1. 准备一个仅供本地实验的空 PostgreSQL 数据库，账号应能创建表和 schema。请勿连接学校数据库。
2. 在 `homework-grading/server` 下将 `.env.example` 复制为 `.env`，限制为当前用户读取。填写数据库连接、本地可写的数据目录、管理员口令、工作进程口令和会话密钥。三个秘密值应各自独立随机生成，建议每项至少 32 字符。
3. 在该目录执行下列命令。初始化仅用于空库，后续启动只执行第二行。

```sh
node --env-file=.env src/migrate-schema.js --new-database
node --env-file=.env src/index.js
```

另开终端执行 `curl -fsS http://127.0.0.1:8788/health`。健康检查只表明服务有响应。指标端口默认为 8789。网站需要同源代理把 `/grading-api/` 转发给 `http://127.0.0.1:8788/`，转发时去掉该前缀并保留请求头。将 `PUBLIC_ORIGIN` 设为浏览器实际访问的来源。静态预览命令本身没有反向代理功能。

## 工作进程与小程序

- API 保存待处理任务。工作进程领取任务，依据任务绑定的提示词、结构协议和模型配置生成候选结果。服务端再次校验并保存，教师可复核和更正。仓库保留提示词与注册脚本，未提供线上绑定、模型账号和真实评测数据。
- 配置模型前请检查 [Agent 适配器](../homework-grading/worker/agent-provider.mjs) 和 [提示词注册代码](../homework-grading/server/scripts/seed-ai-prompts.mjs)。按选择的提供方配置密钥文件，工作进程通过 `GRADING_WORKER_CREDENTIAL_FILE` 读取 API 对应口令，`GRADING_BASE_URL` 可指向 `http://127.0.0.1:8788/api/v1`。完成独立测试环境配置后，可在 worker 目录以 `node domestic-worker.mjs --once` 处理单次任务。真实模型调用可能产生费用，离线检查不依赖该步骤。
- 使用微信开发者工具导入[小程序目录](../课程设计/WorkBuddy教师试训-2026-11-07/小程序原型/)。公开版使用游客 AppID，`native-api.js` 和 `parent-api.js` 使用示例域名。连接自有测试系统时请在独立副本中配置对应的 AppID、HTTPS 域名和请求白名单。分享仅用通用封面。上传草稿与明确提交为两个步骤。
- 对象存储传输默认关闭。仓库中的网关代码使用示例存储桶和角色名，依赖独立部署的代理与 OSS SDK。不要将示例配置直接用于真实文件。

## 开源版与部署环境

这里保留了校验清单、空闲检查和迁移代码。公开版打包脚本仅生成选定文件、计划与哈希，不包含生产切换脚本。启动空库不同于迁移已有业务数据。真实上线前还需要独立审查访问控制、备份恢复、并发任务与各班级数据隔离。合成测试不能证明评分质量、设备兼容性或生产环境可用性。
