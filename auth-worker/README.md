# GitHub 原生 OAuth 授权代理（无状态、免填 Token）

因为 GitHub Pages 是纯静态站点，而 GitHub 官方 OAuth 换取 Token 接口（`https://github.com/login/oauth/access_token`）不开放浏览器跨域 CORS 且需要服务端保存 `Client Secret`，本目录提供一个极简无状态代理（支持 **Cloudflare Workers** 或 **Vercel** 免费层）。

完成一次部署后，访问 `https://nemuzzz.github.io/akuukan-denpato/editor/` 即可直接点击 **「使用 GitHub 账号登录」** 完成原生 OAuth 跳转授权，**彻底告别手动复制 Token**。

## 部署步骤（约 2 分钟，全免费）

### 1. 创建 GitHub OAuth App
打开 https://github.com/settings/applications/new 填写：
- **Application name**：`亚空间电波塔`
- **Homepage URL**：`https://nemuzzz.github.io/akuukan-denpato/`
- **Authorization callback URL**：`https://nemuzzz.github.io/akuukan-denpato/editor/`

创建后记下 `Client ID`，并点击 **Generate a new client secret** 记下 `Client Secret`。

### 2. 部署代理（二选一）

#### 方式 A：Cloudflare Workers（推荐）
```powershell
cd auth-worker
npx wrangler login
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler deploy
```
记下输出的 Worker URL（例如 `https://akuukan-denpato-oauth.<你的子域>.workers.dev`）。

#### 方式 B：Vercel（网页点几下即可）
1. 在 Vercel 导入仓库 `nemuzzz/akuukan-denpato`，将 **Root Directory** 设为 `auth-worker`。
2. 在 Environment Variables 填入 `GITHUB_CLIENT_ID` 和 `GITHUB_CLIENT_SECRET`。
3. 部署完成后接口地址为 `https://<你的域名>.vercel.app/api/oauth`。

### 3. 将配置写入仓库 Variables（非敏感）
```powershell
gh variable set OAUTH_CLIENT_ID -R nemuzzz/akuukan-denpato --body "<你的 Client ID>"
gh variable set OAUTH_EXCHANGE_URL -R nemuzzz/akuukan-denpato --body "<你的 Worker 或 Vercel 接口 URL>"
gh workflow run deploy-pages.yml -R nemuzzz/akuukan-denpato
```
重新构建完成后，`/editor/` 会自动切换为**一键 GitHub 原生登录**模式，不再显示手动 Token 输入框。
