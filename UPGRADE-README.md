# CTS Portal 多用户升级说明（开发版）

本版本在原 CTS Portal 源码上增加账号、工具审核和多 PDF 关联能力。原有首页、工具卡片、工具沙箱、分享、版本历史和 PDF 阅读器的主要结构保持不变。

## 已增加的能力

- 管理员仍使用原有管理员密码登录。
- 管理员控制台增加「用户与审核」页签：创建用户、停用/启用用户、查看待审核工具、审核发布或退回。
- 新增 `/account` 用户入口：普通用户使用管理员分配的用户名和密码登录。
- 普通用户可以提交 HTML/ZIP 工具；提交后默认为待审核，不会出现在公共工具库。
- 每个工具可关联多份 PDF；公开工具详情页会显示「配套文档」链接。
- 用户只能查看和管理自己名下的工具；管理员可以查看所有工具。
- 密码使用 scrypt 哈希存储；用户会话复用现有 HttpOnly、Secure、SameSite Cookie 和 CSRF 边界。
- 原有数据库会通过增量迁移增加 `users`、`tool_documents`、`sessions.user_id`、`tools.owner_id` 和 `tools.review_status`，现有工具默认标记为已审核，尽量保持原站内容不变。

## 管理员首次部署

沿用原有环境变量：

- `ADMIN_PASSWORD`：首次初始化时必须设置，至少 12 个字符。
- `DATA_DIR`：必须指向持久化磁盘目录；当前 Flask 版本仍使用 SQLite 和本地文件存储。
- `PORTAL_ORIGIN`、`CONTENT_SUFFIX`：按现有域名和工具隔离子域配置。

部署后访问 `/admin`，使用现有管理员密码登录，在「用户与审核」创建账号。普通用户访问 `/account` 登录并提交工具。

## Cloudflare 部署边界（重要）

此开发版尚不是可直接部署到 Cloudflare Workers 的原生版本。原项目后端依赖 Flask/WSGI、SQLite、`/data/content` 本地文件系统和动态工具子域；仅把前端上传到 Cloudflare Pages 并不能让这些 API 正常工作。

建议分两步迁移：

1. **先保留现有 Flask 后端**：把域名 DNS、HTTPS、WAF 和入口接入 Cloudflare；后端仍运行在有持久化磁盘的服务器/容器上，可通过 Cloudflare Tunnel 暴露服务。这样可以先上线多用户功能，避免丢失现有工具文件和数据库。
2. **再做 Cloudflare 原生化**：把业务数据迁移到 D1，把 HTML/ZIP/PDF 迁移到 R2，把 Flask API 逐项移植到 Workers（或 Workers Python 运行时），重做动态工具子域的安全访问票据和静态资源分发。完成并通过回归测试前，不要删除原服务器的 `/data`。

## 当前未完成 / 验收前必须处理

- 本次环境无法联网安装 Flask 和 npm 依赖，因此未能运行后端集成测试或 React TypeScript 构建；只完成 Python 语法编译检查。
- Cloudflare D1/R2/Workers 迁移尚未实施，不能将本包标记为 Cloudflare 原生部署版。
- 管理员控制台的用户创建和审核界面、普通用户上传界面已加入，但需要在有依赖的环境中执行 `npm ci && npm run build` 和完整 API 回归测试。
- 建议在正式开放前补充：上传文件恶意内容扫描、单用户存储配额、PDF 删除/替换界面、用户修改已发布工具的重新审核流程，以及更细的审计记录。

## 本地构建

```bash
cd frontend
npm ci
npm run build
cd ..
docker build -t cts-portal:upgraded .
```
