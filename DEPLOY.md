# 部署多人同步

GitHub Pages 托管 `index.html` 和 `sync.js`。Cloudflare Worker 使用 SQLite Durable Object 保存各行程，并通过 WebSocket 推送更新。

1. 在仓库的 `sync-backend` 目录授权 Cloudflare Wrangler，然后运行 `npx wrangler deploy`。
2. 将仓库的 `index.html` 和 `sync.js` 复制到 `sync-backend/gateway/public`，然后在 `sync-backend/gateway` 中运行 `npx wrangler pages deploy --branch main`。该网址同时提供网页和同步接口。
3. 将 `index.html` 和 `sync.js` 一起发布到 GitHub Pages 使用的 `gh-pages` 分支根目录。保留 `.nojekyll`。
4. 用普通窗口创建测试行程，在隐身窗口打开邀请链接。验证两边新增不同账目、编辑和删除都会同步。阻断两个域名的 WebSocket 后再测试，确认双方仍可通过普通 HTTPS 打开和编辑同一行程。

邀请链接中的随机凭证授予查看和编辑共享副本的权限。发布时只写入 Worker 的公开地址，勿将部署凭据写入仓库。
