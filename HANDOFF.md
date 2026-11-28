# HANDOFF · 亚空间电波塔（`nemuzzz/akuukan-denpato`）

> 本文档用于交接给下一个对话，聚焦当前已完成基线、架构约束、测试验证命令，以及推进「方案 1 → 最终阶段 B」的下一步路线。

---

## 1. 当前状态总览

- **GitHub 仓库**：`https://github.com/nemuzzz/akuukan-denpato`（分支：`main`，公开仓库）
- **在线公开阅读站（GitHub Pages）**：`https://nemuzzz.github.io/akuukan-denpato/`（HTTP 200 已验证，纯静态只读）
- **在线授权编辑端（GitHub Pages）**：`https://nemuzzz.github.io/akuukan-denpato/editor/`（HTTP 200 已验证，需仓库 Write/Push 权限账号授权）
- **本机 `gh` 当前登录账号**：`nemuzzz`（已包含 `repo` + `workflow` 作用域，已配置 `gh auth setup-git`）
- **最新自动化构建**：GitHub Actions `Deploy Subspace Wiki to GitHub Pages`（`.github/workflows/deploy-pages.yml`）已全绿通过（`build` 9s + `deploy` 9s）

---

## 2. 架构与关键文件地图

遵循 [CONTEXT.md](./CONTEXT.md) 术语约束与 [docs/adr/0001-storage-and-entry-identity.md](./docs/adr/0001-storage-and-entry-identity.md)（固定词条 UUID、`parentId` + `position` 表达层级、不引入文件夹专属类型、统一 v2 数据契约）：

| 路径 | 职责 |
| --- | --- |
| `domain/library.js` | 纯领域逻辑：UUIDv4 生成（含非安全上下文降级）、`assertTree`/`move`/`renameEntry`/`deleteEntry`/`ancestors`/`flattenTree`、v1→v2 迁移与视图投影 `toView`/`fromView` |
| `domain/search.js` | 纯检索引擎 `WikiSearch`：NFKC 规范化、多关键词 AND、相关性排序（标题/章节/标签/资讯卡/正文）、标题子序列模糊兜底、非标题词聚焦摘要、XSS 安全高亮分段 |
| `backend/schema.sql` / `database.py` / `service.py` | 本地正式 SQLite 仓储：分表存储 `worlds`/`entries`/`info_fields` + 外键 + `revision` 乐观锁；已修复连接泄漏，使用显式 `_transaction()` + `finally: con.close()` |
| `server.py` | 本机回环 HTTP 服务（`127.0.0.1:8768`），同源 Host/Origin 校验、安全响应头、静态资源与 `/api/library` 分离 |
| `frontend/template.html` / `base.css` / `app.css` / `tree.css` | 编辑器 UI：内联 SVG 图标、全原生 `<dialog>` 弹窗（新建/词条管理/亚空间管理/主题/分享/资讯卡/Ctrl+K 搜索/GitHub 授权）、粘性工具栏、下级词条卡片、移动端抽屉 |
| `frontend/app.js` / `navigation.js` / `storage.js` | 编辑交互、树导航与拖拽、`Ctrl+K` 搜索浮窗、零 DOM 污染页内定位高亮（CSS Custom Highlight API + `.ww-hit-flash`）、HTML 白名单清洗 `cleanHTML`、粘贴清洗与剪贴板直接贴图、版本冲突恢复横幅 |
| `frontend/repositories.js` | 三种可替换仓储适配器，共享 `load()` / `save()` 契约：`HttpRepository`（本地 SQLite）、`LocalRepository`（离线 IndexedDB）、`GitHubRepository`（GitHub Contents/Blobs API + `permissions.push` 强校验 + `sha` 409 冲突检测） |
| `frontend/share.js` / `reader.css` / `reader-runtime.js` | 单文件只读分享 HTML 生成器与离线阅读运行时（含层级目录、多词搜索高亮摘要、资讯卡悬停预览） |
| `build.py` | 编译 `dist/`（SQLite HTTP 前端）、`拾光百科.html`（离线编辑版）和 `world-wiki.html` |
| `scripts/build_pages.py` | 从 `content/library.json` 构建 `site/`（`site/index.html` 只读站 + `site/editor/` GitHub 授权编辑端），支持 `--from-db data/wiki.sqlite3` 从本地库同步导出 |
| `content/library.json` | GitHub Pages 发布的数据源（v2 JSON）；GitHub 编辑端保存即 commit 此文件并触发 Actions 自动发布 |
| `.github/workflows/deploy-pages.yml` | 监听 `main` 分支推送，自动运行 `scripts/build_pages.py` 并部署到 GitHub Pages |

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

---

## 4. 常用构建与验证命令（Windows PowerShell）

```powershell
# 1. 构建本地前端与离线单文件版
python build.py

# 2. 构建 GitHub Pages 站点（输出到 site/，已加入 .gitignore）
python scripts/build_pages.py --repo nemuzzz/akuukan-denpato

# 3. 从本地 SQLite 同步导出到 content/library.json 并构建 Pages
python scripts/build_pages.py --from-db data/wiki.sqlite3 --repo nemuzzz/akuukan-denpato

# 4. 语法检查 + 全部单测（当前基线：Node 14/14 PASS，Python 9/9 OK）
node --check dist/domain.js; node --check dist/search.js; node --check dist/repositories.js; node --check dist/app.js
node --test tests/domain.test.cjs tests/search.test.cjs
python -W default -m unittest discover -s tests -v

# 5. 重建并验证分享测试页
python tests/build_share_tests.py
```

---

## 5. 当前已知限制与「方案 1 → 最终阶段 B」推进建议

当前已完成的是 **阶段 A（GitHub Pages 纯静态只读站 + Fine-Grained PAT 直连 GitHub API 授权编辑端）**。下一对话如要推进到 **最终阶段 B**，建议按优先级逐项攻克以下四块：

### 5.1 授权登录体验升级（一键 OAuth 替代手动粘贴 PAT — 代码已就绪，待绑定凭证）
- **现状**：前端一键原生 GitHub OAuth 登录（`state` 防 CSRF、回调自动清洗 URL、服务端与客户端双重校验 `repo.permissions.push === true`）及无状态代理（`auth-worker/worker.js` Cloudflare Worker 与 `auth-worker/api/oauth.js` Vercel Function）均已实现并合入仓库。
- **收尾步骤**（详见 `auth-worker/README.md`）：只需创建一个 GitHub OAuth App、部署 `auth-worker/` 并将 `OAUTH_CLIENT_ID` / `OAUTH_EXCHANGE_URL` 写入仓库 Variables，`/editor/` 就会自动隐藏手动 Token 入口，切换为纯点击按钮原生 GitHub 登录。

### 5.2 图片与内容拆分存储（解决单 JSON 体积膨胀）
- **现状**：所有词条正文与 Base64 图片目前全部内联在单个 `content/library.json` 中；图片增多后，单文件会迅速超过数 MB，影响 Git 历史体积、编辑端加载速度与 `PUT` 提交耗时。
- **阶段 B 目标**：
  - 将上传图片独立保存为二进制资产文件（例如 `content/assets/<sha256>.<ext>`），在 `library.json` 与 HTML 中引用相对路径或内容寻址 ID；
  - `scripts/build_pages.py` 复制 `content/assets/` 到 `site/assets/`，分享 HTML 导出时再按需内联为 Base64 保持单文件离线可读；
  - 进阶可按亚空间/词条拆分为目录结构（`content/worlds/<worldId>/<entryId>.json`），使 Git Diff 可读、支持细粒度版本历史与回滚。

### 5.3 公开站与私密草稿隔离（发布审核流）
- **现状**：公开仓库模式下，`content/library.json` 本身对外可见；尚未区分「仅编辑者可见的草稿/未公开设定」与「公开已发布词条」。
- **阶段 B 目标**（二选一）：
  - **轻方案**：给词条增加 `visibility: 'public' | 'draft'` 字段，`scripts/build_pages.py` 构建公开站时默认过滤 `draft`（注意：若源仓库为公开库，JSON 仍可被懂 Git 的人看到）。
  - **彻底隔离方案**：将源码与草稿放在**私有仓库**，由私有仓库的 GitHub Actions 过滤掉草稿后，仅把编译好的纯静态 `site/index.html` + 公开图片推送到公开的 `nemuzzz.github.io` 仓库（真物理隔离）。

### 5.4 编辑器内核与工程细节收尾
- **替换 `contenteditable / execCommand`**：按 ADR 0001 规划，逐步升级为结构化富文本或 Markdown/所见即所得混合内核（支持拖拽图片缩放、表格编辑、代码块、双链 `[[` 输入实时联想弹窗）。
- **Actions 维护**：`.github/workflows/deploy-pages.yml` 目前在 GitHub Runner 上提示 Node 20 deprecation 警告（`checkout@v4`、`setup-python@v5`），下一阶段可升级到新版 Action 以保持无告警。
- **在线端发布反馈**：`/editor/` 提交保存后，可轮询 GitHub Actions latest run 状态并在顶部显示「正在构建公开站… → 已上线（点击查看）」的闭环提示。
