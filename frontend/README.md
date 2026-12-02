# CTS 工作台 · ENGINEERING WORKSPACE — 前端

React 19 + TypeScript + Vite 6。构建产物 `dist/` 由 Flask 后端作为静态站点托管（Docker 内复制到 `/app/static`）。

## 快速开始

```bash
# 本机 Node 不在 PATH 时（飞牛 NAS）：
export PATH="/var/apps/trim.hermes/target/runtime/python/node/bin:$PATH"

npm ci
npm test          # vitest + jsdom，21 个用例（详见 QA.md）
npm run build     # tsc -b && vite build → dist/
npm run dev       # 仅 UI 调试；后端会校验 Origin/CSRF，请配合 dev/preview_server.py
```

本地完整预览（含 mock API，不进入生产镜像）：

```bash
npm run build
python3 dev/preview_server.py     # http://127.0.0.1:8099
# 管理员密码 admin12345；受保护工具密码 demo12345
```

## 路由

| 路径 | 视图 |
| --- | --- |
| `/` | 工具库首页（搜索 / 分类 / 收藏 / 最近） |
| `/tool/<slug>` | 工具运行页（与后端 `GET /tool/<slug>` 对齐，分享链接使用此形式） |
| `/tools/<id>` | 同一运行页的客户端别名（用于站内跳转，见「集成说明」） |
| `/admin` | 管理控制台（登录 / 工具管理 / 审计 / 账户安全） |

## 设计系统

近黑石墨底 `#07080a`，以**克制的青色 `#22d3ee` + 靛蓝 `#6366f1`** 作双强调色；无外部字体与 CDN，全部使用系统字体栈与打包进 bundle 的 lucide 图标。三张能力卡片的电路/桁架/流线图由内联 SVG + CSS 绘制，不使用图片资源、不展示虚构统计数据（首页数字均为接口返回的真实计数）。

均满足后端 CSP：`script-src 'self'`（无内联脚本）、`style-src 'unsafe-inline'`（少量 React 内联样式）、无外部连接。

## API 契约（已对接 `../app.py`）

| 用途 | 请求 |
| --- | --- |
| 会话/CSRF | `GET /api/session` → `{admin, csrf}` |
| 公开工具 | `GET /api/tools` → `{tools:[…]}` |
| 打开工具 | `POST /api/tools/<id>/open` → `{url}`（403 需解锁） |
| 工具解锁 | `POST /api/tools/<id>/unlock` `{password}` |
| 管理员登录/登出 | `POST /api/admin/login` `{password}` / `POST /api/admin/logout` |
| 改密 | `POST /api/admin/password` `{current_password,new_password}` |
| 工具列表（含草稿） | `GET /api/admin/tools` |
| 上传 | `POST /api/admin/tools` multipart：`file,title,description,category,tags(JSON 数组),icon,sort_order,published,public,password?` |
| 更新 | `PATCH /api/admin/tools/<id>` multipart（同上可选；密码留空=不变） |
| 删除 | `DELETE /api/admin/tools/<id>` |
| 版本 | `GET /api/admin/tools/<id>/versions`、`POST …/rollback` `{version:int}` |
| 审计 | `GET /api/admin/audit` |

所有请求：`credentials: 'same-origin'`、`cache: 'no-store'`，写请求自动携带 `X-CSRF-Token`（值来自最近一次 `/api/session`）。错误统一按 `{error}` 提取文案。

## 关键交互

- **打开工具**：先换一次性票据再挂载 iframe；`sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-modals"`、`allow="fullscreen"`、`referrerpolicy="no-referrer"`。403 弹出可访问的密码对话框，解锁后重新申请票据。
- **新标签打开**：每次都重新申请票据，绝不复用 iframe 的 URL。
- **上传/编辑**：拖拽或选择 `.html`，前端限制 10MB；草稿/发布为显式二选一；替换文件生成新版本；排序权重可编辑并有上/下移；版本回滚与删除均有二次确认。
- **密码保护**：独立开关；关闭既有密码保护时展示醒目警告并再次确认，同时发送 `public=true` 由后端清除密码；开启保护时新建必须设置 ≥8 位密码，编辑留空表示保持原密码。
- **会话**：登录、登出、上传、更新、删除、回滚、改密后都会重新拉取 `/api/session`，避免 CSRF 轮换导致后续写请求失败。
- **本地状态**：`cts.favorites.v1`、`cts.recent.v1`（仅工具 id，不含任何机密）。
- **无后端依赖的兜底**：接口失败时展示可重试的错误态；空库/无收藏/无最近/无匹配均有真实空状态。

## 与后端的集成说明（重要）

1. **分享链接域名路径**：后端仅注册 `/`, `/admin`, `/admin/<path>`, `/tool/<slug>`，未注册 `/tools/<id>`。因此前端链接生成使用 `/tool/<slug>`（可直接硬刷新打开），同时浏览器路由兼容 `/tools/<id>` 以支持站内按 id 跳转。若希望严格使用 `/tools/<id>`，请后端追加 `@app.get('/tools/<path:route>')` 返回同一 `index.html`。
2. **管理员密码长度**：后端要求改密 ≥12 位（工具访问密码仍为 ≥8 位），UI 已按 12 位校验。
3. **Origin / CSRF**：后端对所有非 GET 请求校验 `Origin == PORTAL_ORIGIN`、会话存在、`X-CSRF-Token` 匹配——包括 `/api/admin/login`。因此必须先 `GET /api/session` 再登录；Vite dev server 的代理 Origin 不匹配，联调请用 `dev/preview_server.py` 或直接构建后由 Flask 托管。
4. **解锁失败状态码**：后端返回 `401`（不是 403）；UI 对 401/403 都提示密码错误，429 提示稍后再试。
5. **版本列表字段**：后端返回 `{version, created_at, tool}`；界面兼容可选的 `size/note/is_current`。
6. **审计字段**：后端返回 `{id, action, tool_id, created_at}`；`action` 已映射为中文标签。

## 测试覆盖

- 首页渲染、真实搜索过滤、空状态
- 403 → 密码对话框 → 解锁 → 带票据 iframe（sandbox/referrerpolicy 断言）
- 新标签获取**新**票据、不复用 iframe URL
- slug 深链解析为 id 打开接口
- 管理员登录携带 CSRF、刷新会话、渲染工具表
- 新建工具开启密码保护时的密码校验
- 上传 multipart 字段逐项断言（tags JSON、published/public 字符串、无 Content-Type、CSRF）

## 目录

```
src/
  App.tsx                 路由（history API）+ 会话 + 工具加载
  pages/Home.tsx          首页（hero/能力卡/筛选/收藏/最近/空状态）
  pages/ToolView.tsx      工具运行页（票据、密码、全屏、新标签、复制链接）
  pages/Admin.tsx         控制台（登录、工具表、上传/编辑、版本、审计、改密）
  components/             Sidebar / ToolCard / ToolMotif / Dialog / Toaster
  lib/api.ts              fetch 封装（CSRF、no-store、错误规范化）
  lib/storage.ts          收藏与最近（localStorage）
  lib/links.ts            工具 URL 生成
  styles.css              设计系统与响应式布局
dev/preview_server.py     本地 mock（不参与生产构建）
```
