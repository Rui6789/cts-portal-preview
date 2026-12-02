# CTS 工作台源码包

来源：rn.suweihong.xyz:/opt/cts-portal 当前源码快照。
包含 Python 后端、React/TypeScript 前端、测试源码、依赖锁文件、Dockerfile 和 public-vendor 静态库。
不包含线上 SQLite 数据库、上传工具业务文件、账号/密码、环境变量、历史构建目录和构建产物。
因此本包是平台源码，不是线上全量数据恢复包。

构建参考：docker build -t cts-portal:local .
部署前请自行配置域名、环境变量和 /data 持久化挂载；现有 Dockerfile 默认域名是 cts.aesc.ai。
本次仅打包与归档校验，未安装依赖或重新运行项目测试。
