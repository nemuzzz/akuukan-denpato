# HANDOFF · 亚空间电波塔（`nemuzzz/akuukan-denpato`）

> 本文档用于交接给下一个对话，聚焦当前已完成基线、架构约束、测试验证命令，以及推进「方案 1 → 最终阶段 B」的下一步路线。

---

## 1. 当前状态总览

- **GitHub 仓库**：`https://github.com/nemuzzz/akuukan-denpato`（分支：`main`，公开仓库）
- **在线公开阅读站（GitHub Pages）**：`https://nemuzzz.github.io/akuukan-denpato/`（HTTP 200 已验证，纯静态只读）
- **在线授权编辑端（GitHub Pages）**：`https://nemuzzz.github.io/akuukan-denpato/editor/`（HTTP 200 已验证，需仓库 Write/Push 权限账号授权）
- **OAuth 无状态代理（Cloudflare Worker）**：`https://akuukan-denpato-oauth.nemuzzz.workers.dev`（已部署并绑定仓库 Variables `OAUTH_CLIENT_ID` 与 `OAUTH_EXCHANGE_URL`，`/editor/` 已启用原生一键 GitHub 登录）
- **本机 `gh` 当前登录账号**：`nemuzzz`（已包含 `repo` + `workflow` 作用域，已配置 `gh auth setup-git`）
- **最新自动化构建**：GitHub Actions `Deploy Subspace Wiki to GitHub Pages`（`.github/workflows/deploy-pages.yml`）已全绿通过

---

## 2. 架构与关键文件地图

遵循 [CONTEXT.md](./CONTEXT.md) 术语约束与 [docs/adr/0001-storage-and-entry-identity.md](./docs/adr/0001-storage-and-entry-identity.md)（固定词条 UUID、`parentId` + `position` 表达层级、不引入文件夹专属类型、统一 v2 数据契约）：

| 路径 | 职责 |
| --- | --- |
| `domain/library.js` | 纯领域逻辑：UUIDv4 生成（含非安全上下文降级）、`assertTree`/`move`/`renameEntry`/`deleteEntry`/`ancestors`/`flattenTree`、v1→v2 迁移与视图投影 `toView`/`fromView` |
| `domain/search.js` | 纯检索引擎 `WikiSearch`：NFKC 规范化、多关键词 AND、相关性排序（标题/章节/标签/资讯卡/正文）、标题子序列模糊兜底、非标题词聚焦摘要、XSS 安全高亮分段 |
| `backend/schema.sql` / `database.py` / `service.py` | 本地正式 SQLite 仓储：分表存储 `worlds`/`entries`/`info_fields` + 外键 + `visibility` 可见性列（含旧库自动迁移）+ `revision` 乐观锁；已修复连接泄漏，使用显式 `_transaction()` + `finally: con.close()` |
| `server.py` | 本机回环 HTTP 服务（`127.0.0.1:8768`），同源 Host/Origin 校验、安全响应头、静态资源、`/api/library` 与图片资产读写（`POST /api/assets`、`GET /assets/<sha256>.<ext>`） |
| `frontend/template.html` / `base.css` / `app.css` / `tree.css` | 编辑器 UI：内联 SVG 图标、全原生 `<dialog>` 弹窗（新建/词条管理/亚空间管理/主题/分享/资讯卡/表格插入/Ctrl+K 搜索/GitHub 授权）、粘性工具栏、草稿徽标与快捷切换、发布上线状态指示器、`[[` 联想/表格操作/图片缩放悬浮控件、移动端抽屉 |
| `frontend/app.js` / `navigation.js` / `storage.js` | 编辑交互、树导航与拖拽、`Ctrl+K` 搜索浮窗、`[[` 双链实时联想与 `]]` 自动转链、代码块/行内代码、表格插入与行列悬浮条、图片拖拽缩放、零 DOM 污染页内定位高亮、HTML 白名单清洗 `cleanHTML`、图片资产透明水合与离线导出内联、版本冲突恢复与 Actions 上线轮询 |
| `frontend/repositories.js` | 三种可替换仓储适配器，共享 `load()` / `save()` 与资产接口：`HttpRepository`（本地 SQLite + `/api/assets`）、`LocalRepository`（离线 IndexedDB）、`GitHubRepository`（GitHub Contents/Git Data Trees 原子多文件提交 + 图片拆分 `content/assets/` + `permissions.push` 强校验 + OAuth + Actions 运行状态查询） |
| `frontend/share.js` / `reader.css` / `reader-runtime.js` | 单文件只读分享 HTML 生成器与离线阅读运行时（默认过滤草稿词条与下级、导出自动内联图片、层级目录、多词搜索高亮摘要、资讯卡悬停预览） |
| `build.py` | 编译 `dist/`（SQLite HTTP 前端）、`拾光百科.html`（离线编辑版）和 `world-wiki.html` |
| `scripts/build_pages.py` | 从 `content/library.json` 构建 `site/`（`site/index.html` 公开只读站，自动过滤草稿词条并仅复制公开引用的 `content/assets/` 图片 + `site/editor/` GitHub 授权编辑端），支持 `--from-db data/wiki.sqlite3` 导出并自动拆分图片资产 |
| `content/library.json` / `content/assets/` | GitHub Pages 发布的数据源（v2 JSON + 内容寻址图片资产）；GitHub 编辑端保存即原子 commit 到仓库并触发 Actions 自动发布 |
| `.github/workflows/deploy-pages.yml` | 监听 `main` 分支推送，自动运行 `scripts/build_pages.py`（v7/v5 Actions）并部署到 GitHub Pages |

---

## 3. 本轮已完成的核心改动

1. **防御性重构**
   - 修复 `backend/database.py` SQLite 连接未关闭导致的 Windows `WinError 32` 与 `ResourceWarning`。
   - 对齐前后端字段长度与空白校验；持久化前剥离 `entry.info` 未知键；`server.py` 补齐安全响应头与请求完整性校验。
   - 修复 `cleanHTML` 误删 `ww-spoiler` 类名、残留空 `<img>`、未拦截 `style` 中 `url(`/`expression(`/`@import`；`saveCurrent()` 与 `paste` 统一清洗。
   - 修复 `visibilitychange` 切标签无条件全量落盘；修复版本冲突后的死锁，提供冲突恢复横幅与「重新加载最新/导出备份」操作。
   - `GitHubRepository` 采用分块 UTF-8 Base64 编码避免大文件爆栈，并在 `contents` 接口 >1MB 时自动降级走 Git Blobs API；GitHub 模式下关闭按键防抖自动 commit，改为显式 `Ctrl+S` /「保存并发布」提交，避免刷屏触发 Actions。
2. **易用性与 UI/UX**
   - 补齐词条重命名（保持 ID 不变并同步站内链接）、改标签、删除（下级上移或级联删除）、亚空间重命名/删除。
   - 替换全部 Unicode 伪图标为离线内联 SVG；全部弹窗统一原生 `<dialog>`；新增可点击层级面包屑、下级词条卡片区、维基红链点击直建、剪贴板贴图、折叠块/引用/有序列表/分割线/清除格式/撤销重做。
3. **搜索引擎重做**
   - 独立可测引擎 `domain/search.js` + 顶部 `Ctrl+K` 快捷搜索浮窗（支持当前/全部亚空间切换、标签筛选、最近访问、全键盘 `↑↓ Enter Tab Esc`、无命中一键建条）+ 侧栏摘要卡片 + 跳页自动展开折叠块并无污染高亮。
   - 同步升级只读分享页与 GitHub Pages 阅读站的搜索体验。
4. **GitHub Pages 双端部署**
   - 已部署公开只读站 `/` 与 GitHub 协作者权限校验编辑端 `/editor/`。

5. **阶段 B 闭环与编辑器内核增强**
   - **原生 GitHub OAuth 登录上线**：已部署无状态代理 `auth-worker/` 至 Cloudflare Workers（`https://akuukan-denpato-oauth.nemuzzz.workers.dev`），并配置仓库 Variables `OAUTH_CLIENT_ID` 与 `OAUTH_EXCHANGE_URL`；`/editor/` 支持一键跳转 GitHub 授权、自动防 CSRF 校验、回调地址清洗与协作者写入权限校验。
   - **公开/草稿隔离（轻方案）**：词条新增 `visibility: 'public' | 'draft'` 字段（含旧 SQLite 库自动 `ALTER TABLE` 迁移）；编辑端提供「草稿/公开」快捷按钮与目录徽标；构建 GitHub Pages 公开站和默认只读分享 HTML 时自动过滤草稿词条及其全部下级。
   - **图片独立资产存储**：新增 `content/assets/<sha256>.<ext>` 内容寻址存储。本地版通过 `POST /api/assets` 与 `GET /assets/...` 读写；GitHub 编辑端在发布时通过 Git Data Trees API 原子多文件提交新图片与 `library.json`；`scripts/build_pages.py` 仅复制公开词条引用的图片到 `site/assets/`；导出 JSON 备份与只读分享 HTML 时自动将外链资产重新内联为 Base64。
   - **编辑器零依赖体验增强**：新增 `[[` 双链实时联想弹窗与 `]]` 自动转链、行内代码与代码块（支持 `Tab` 缩进与 `Ctrl/Shift+Enter` 跳出）、表格插入弹窗与上下文行列增删悬浮条、图片点击选中预设宽度/拖拽边角缩放。
   - **Actions 维护与发布闭环**：升级 `.github/workflows/deploy-pages.yml` 至 `checkout@v7`、`setup-python@v7`、`upload-pages-artifact@v5`、`deploy-pages@v5`；GitHub 编辑端发布后自动轮询 latest workflow run，顶部实时提示「正在构建公开站… → 公开站已上线」。

---

## 4. 常用构建与验证命令（Windows PowerShell）

```powershell
# 1. 构建本地前端与离线单文件版
python build.py

# 2. 构建 GitHub Pages 站点（输出到 site/，已加入 .gitignore）
python scripts/build_pages.py --repo nemuzzz/akuukan-denpato

# 3. 从本地 SQLite 同步导出到 content/library.json（自动拆分图片至 content/assets/）并构建 Pages
python scripts/build_pages.py --from-db data/wiki.sqlite3 --repo nemuzzz/akuukan-denpato

# 4. 语法检查 + 全部单测（当前基线：Node 16/16 PASS，Python 13/13 OK）
node --check dist/domain.js; node --check dist/search.js; node --check dist/repositories.js; node --check dist/app.js
node --test tests/domain.test.cjs tests/search.test.cjs
python -W default -m unittest discover -s tests -v

# 5. 重建并验证分享测试页
python tests/build_share_tests.py
```

---

## 5. 当前已知限制与后续可选演进

当前已完成 **阶段 A + 阶段 B 全部核心闭环**（Cloudflare OAuth 一键登录已上线、图片资产拆分存储、公开/草稿隔离、编辑器增强、Actions 升级与上线状态轮询）。后续按需可继续演进：

### 5.1 按词条目录全拆分（可选进阶）
- **现状**：图片已独立存储为 `content/assets/<sha256>.<ext>`，词条结构与正文仍保留在单个 `content/library.json` 中（支持最大数万字及数千词条流畅提交）。
- **进阶目标**：若未来词条正文极多且需要按单条词条看 Git Diff，可进一步按 `content/worlds/<worldId>/<entryId>.json` 拆分词条文件。

### 5.2 彻底物理隔离的私密草稿（可选进阶）
- **现状**：当前采用轻方案 `visibility: 'public' | 'draft'`，构建公开阅读站时已过滤草稿及草稿专属图片，但若源仓库为公开库，有 Git 经验的访问者仍可在仓库历史/JSON 中查看草稿内容。
- **彻底隔离方案**：将源码与草稿放在**私有仓库**，由私有仓库的 GitHub Actions 过滤掉草稿后，仅把编译好的纯静态 `site/index.html` + 公开图片推送到公开的 `nemuzzz.github.io` 仓库（真物理隔离）。
