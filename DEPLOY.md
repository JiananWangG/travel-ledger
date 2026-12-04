# 部署多人同步

GitHub Pages 托管 `index.html` 和 `sync.js`。Cloudflare Worker 使用 SQLite Durable Object 保存各行程，并通过 WebSocket 推送更新。

1. 在仓库的 `sync-backend` 目录授权 Cloudflare Wrangler，然后运行 `npx wrangler deploy`。
2. 如需用 Pages 网关，在 `sync-backend/gateway` 下创建配置中指定的 Pages 项目，然后运行 `npx wrangler pages deploy --branch main`。将实际可访问的 HTTPS 地址填入 `sync.js` 的 `origin`。
3. 将 `index.html` 和 `sync.js` 一起发布到 GitHub Pages 使用的 `gh-pages` 分支根目录。保留 `.nojekyll`。
4. 用普通窗口创建测试行程并共享，在隐身窗口打开链接。验证两边新增不同账目、编辑和删除都会立即同步。确认第二个行程链接不会读到第一个行程。

邀请链接中的随机凭证授予查看和编辑共享副本的权限。发布时只写入 Worker 的公开地址，勿将部署凭据写入仓库。
