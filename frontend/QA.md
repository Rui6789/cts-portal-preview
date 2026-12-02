# CTS 前端验收记录

## 已执行

- `npm test`：8 个文件、21 个用例通过，退出码 0。
- API 单元验证：same-origin/no-store、GET 不带 CSRF、会话轮换后的新 CSRF、multipart boundary、HTTP 错误、网络错误与 AbortError、刷新失败清空旧 CSRF。
- 本地状态验证：损坏 JSON 回退、收藏切换、最近记录去重及八条上限、存储不可用时不抛错。
- 本轮新增测试验证既有行为，全部首次通过，未修改生产逻辑。
- `npm run build`：TypeScript 检查和 Vite 生产构建通过，退出码 0。
- `npm audit --omit=dev`：生产依赖 0 个已知漏洞。此结论不覆盖开发依赖。
- 新增边界回归：弹窗被拦截时不消耗新票据且保留现有 iframe；取票失败时关闭预开的空白窗口并恢复按钮。
- 已有回归覆盖：新标签同步预开窗口并断开 opener、使用新票据；对话框输入过程中保持焦点。

## 本轮浏览器验收阻塞

真实 browser harness 连接失败，日志原文：

```text
fatal: chrome-not-running: no supported Chromium-family browser is running -- start Chrome, then retry
```

PATH 中未发现 chromium、google-chrome、firefox。未安装系统软件，未修改后端或系统配置。

**因此桌面/移动端截图、真实浏览器布局、弹窗策略与跨域 iframe 的端到端行为尚未验收，不能以 jsdom 通过代替。**

## 待真实浏览器可用后执行

使用本地 mock 时，仅验证前端，不能证明生产安全边界或真实后端接口正确：

1. `python3 dev/preview_server.py`，访问 `http://127.0.0.1:8099/`。
2. 桌面 1440×900 与手机 390×844 检查布局、横向溢出、导航和搜索。
3. 首页搜索/分类/收藏/最近；刷新验证本地状态。
4. `/admin` 登录，测试上传、编辑、版本/删除确认及审计界面。
5. 受保护工具输入错误和正确密码，检查 iframe 和错误提示。
6. 新标签打开检查新票据、无 opener；模拟弹窗被拦截。
7. 检查控制台错误、键盘 Tab/Escape、对话框焦点。
8. 真实 Flask 与独立工具域部署后，另验精确 Origin、CSRF、票据一次性消费与隔离，不以 mock 结果替代。

## 构建产物

- `dist/index.html`：0.88 kB
- `dist/assets/index-NxLoiqWN.css`：34.60 kB，gzip 8.09 kB
- `dist/assets/index-DX34Fz10.js`：302.76 kB，gzip 91.95 kB
