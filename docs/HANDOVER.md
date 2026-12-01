# dsh-session-lineage 交接文档

> 给后续接手这个插件的人（或新会话里的 agent）。读完这一份就知道项目在哪、怎么跑、怎么发版、坑在哪。
>
> 最后更新：2026-12-01（v1.2.0 已发布；awesome-dsh-plugin 收录 PR #20019 已合并；官方目录已包含本插件）。

## 1. 项目是什么

DSH（DeepSeek Harness）侧栏插件：把**分叉出来的会话**按推断出的父子关系缩进成树，可折叠、可排序、显示层级编号。**只改显示**，不写会话数据、不搬会话、不改工作区归属。

- 仓库：https://github.com/yangt16/dsh-session-lineage
- npm：`dsh-session-lineage`（npm 最新 1.1.2；仓库已实现 1.2.0，待发布，MIT）
- 市场收录：**已合并**（awesome-dsh-plugin PR #20019，由维护者 `fkysly` 于 2026-11-30 16:34 UTC 合并进 `main`，merge commit `5a86a8f`；条目 `data/plugins/yangt16__dsh-session-lineage.yml`，`category: session`，tarball 指向 v1.2.0）
- 本地开发目录：`D:\dsh插件开发\dsh-session-lineage`
- DSH 版本基线：desktop `0.2.2-rc.5`（`engines.dsh: >=0.2.2-rc.1 <0.3.0`）

## 2. 功能现状（v1.2.0，已发布）

- **推断父子**：不读 DSH 的父级字段（普通分叉没有），比较会话日志开头的继承前缀（`isSeeded` + `inheritedEventCount` + 累计 FNV-1a 哈希），任何入口（工具栏分叉 / Ctrl+Alt+F / dsh-synapse 分支）都能识别；
- **显示**：父在前、子树连续；同级默认按创建时间；CSS `order` 重排（不搬 DOM）、`--dsl-indent` 缩进、每层导轨；
- **折叠**：有子分支的行 `▾/▸`，默认展开，`state.collapsed` 持久化；
- **同级排序**：会话「…」菜单「移到最前 / 同级上移 / 同级下移 / 移到最后」，写 `state.order`；
- **层级编号**：每行 `1.` / `3.1` / `3.1.1`，默认显示，菜单「显示/隐藏层级编号」写 `state.display.numbers`；
- **单会话与父级并列**：会话「…」菜单「与父级并列显示 / 恢复为子会话」。在**显示树**上忽略该会话与父级的边（提升一级，挂到父级的父级下面、与父级同级），子树整体跟随；推断结果、会话日志、工作区归属都不改。提升时把目标同级顺序写入 `state.order`，编号立即变成父级下一号；状态存 `state.detached`；
- **打开父会话**：菜单项，用官方 `ctx.uiWorkspace.openSession(parentId)`；`parentId` 是**推断父级**（真实分叉源），不是显示父级；服务不可用时自动隐藏；
- **悬停祖先链高亮**（按显示树）、静默降级、卸载完全还原。

## 3. 代码地图

| 路径 | 作用 |
|---|---|
| `lib/index.js` | host 半区入口：Cordis 插件（`name/inject/apply`），注册 `GET /api/session-lineage`、`GET/POST /api/session-lineage.state`（Connection 自动认证） |
| `lib/trail.js` | `LineageIndex`：工作区成员读取、live/cold 会话指纹、磁盘缓存加载/过期重读、推断入口 |
| `lib/lineage.js` | 纯函数：`canonicalEvent` / `prefixHashes` / `inferParents`（可单测） |
| `lib/state-store.js` | `state.json` 读写（归一化、原子写、`.bak`、容量上限）；`display.numbers` 与 `detached` 在这里归一化 |
| `lib/fingerprint-store.js` | 指纹磁盘缓存 `fingerprints.json`（base64 紧凑编码，可丢弃重建） |
| `lib/client.js` | 浏览器半区（约 1160 行）：拉谱系、算显示树（含 `detached` 提升）、CSS 排序/缩进/导轨、折叠按钮、层级编号、菜单注册、悬停高亮、observer、卸载清理 |
| `lib/*.js` 中的注释 | 改代码前先读模块头注释，写清了边界与契约 |
| `test/lineage.test.mjs` | 推断/哈希/state 归一化单测 |
| `test/fingerprint.test.mjs` | 指纹编解码单测 |
| `locale/{zh,en}.json` | 插件页标题/描述 |
| `icon.svg` / `assets/icon-180.png` | 插件页 SVG 图标 / 市场卡片位图 |
| `screenshots.json` | 市场详情页截图声明 |
| `docs/ROADMAP.md` | 版本规划（v1.0.2–v1.2.0 均已发布；后续 v1.2.1–v1.3.0 排期与实施说明见文档内） |
| `docs/HANDOVER.md` | 本文 |
| `.github/workflows/ci.yml` | push/PR：语法检查 + 单测 |
| `.github/workflows/publish.yml` | 推 `v*` tag：单测 → npm 发布（Trusted Publisher/OIDC）→ 自动建 GitHub Release 并上传 tarball |

**数据契约（改任何一处先看这些）**

- 侧栏 DOM：`[role="tree"]`、`[data-row-key="workspace:<id>"]`、`[data-row-key="session:<id>"]`、`[data-row-key="overflow:<key>"]`；行外面可能包一层 HoverCard `<span>`（`order`/`display` 要写在 wrapper 上）；会话 id 本身形如 `session-<uuid>`；
- 官方菜单：`ctx.contextMenus.register({ target:'session', resolve })`；
- 打开会话：`ctx.uiWorkspace.openSession(sessionId)`（Client 服务，`ctx.inject(['uiWorkspace'])`）；
- 状态文件：`$DSH_HOME/storages/session-lineage/state.json`（`order` / `collapsed` / `detached` / `display.numbers`）；指纹缓存 `fingerprints.json`（可删）；
- 客户端入口：`window.__ModuleLoader__.load({ id: 'dsh-session-lineage', factory })`，id 必须等于包名。

## 4. 开发/调试循环

```powershell
cd D:\dsh插件开发\dsh-session-lineage
node --check lib\client.js   # 语法
node --test --test-isolation=none   # 单测（14 项）
```

> 本机 DSH 沙箱拦子进程管道：直接 `node --test` 会 `spawn EPERM`，必须加 `--test-isolation=none`（CI 里用普通 `node --test`）。

- **client 改动**：保存后页面 HMR 自动重载 `lib/client.js`（无需刷新）；
- **host 改动**（`index.js` / `trail.js` / …）：需要重载 host——在 Plugins 页把 `dsh-session-lineage` **停用再启用**（这也是「卸载还原」验证的方式）；
- 安装形态：desktop profile 里是 `link:` 链接安装（`D:\dsh插件开发\dsh-session-lineage`），改代码即生效；
- 观察数据：`$DSH_HOME` 下的 `state.json` / `fingerprints.json`；`GET /api/session-lineage?workspaceId=<id>&debug=1`（需页面内同源请求，外部访问 401）；
- DSH 内部源码查证：`D:\DeepSeek Harness\resources\app.asar\dsh\`（asar 内 .d.ts 被裁掉，但有 `src/**/*.ts` 可读；用 `ELECTRON_RUN_AS_NODE=1` + `$env:DSH_NODE_EXECUTABLE` 跑脚本读写 asar）。

## 5. 发版流程（当前全自动）

1. 改 `package.json` 版本 + 写 `CHANGELOG.md`（**版本策略：小更新只加末位 v1.2.1/1.2.2，大更新才升中间位 v1.3.0**） + 把 `README.md` / `README.en.md` 安装命令里的版本号（GitHub Release URL 与 npm 版本）改成新版本；
2. 提交并推送 `main`；
3. 打 tag 并推送：
   ```powershell
   git tag -a vX.Y.Z -m "vX.Y.Z - ..."
   & .\.git\push.ps1          # 推 main 用
   # tag 推送：用 push.ps1 同样的 GCM token 方式，见第 6 节
   git push origin vX.Y.Z
   ```
4. GitHub Actions（`publish.yml`）自动：单测 → `npm publish --provenance`（Trusted Publisher，OIDC，**不需要 token**）→ `gh release create` 建 Release 并上传 `npm pack` 的 tarball；
5. npm 的 `latest` 和 tarball 有**几分钟传播延迟**（版本 doc 先到、tarball 后到，偶发 5–10 分钟），以 `registry.npmjs.org/<pkg>` 的 `dist.tarball` 能下载为准。

**当前状态（2026-12-01）**：v1.2.0 已通过 tag 自动发布（npm `latest=1.2.0`、GitHub Release + tarball 均可下载）；收录 PR 已合并，官方目录 `awesome-dsh-plugin.com/plugins.json` 已包含本插件；README 安装命令已指向 1.2.0。

**紧急手动发布**（Actions 不可用）：`pnpm publish --access public --no-git-checks`，用一次性 token 写临时 `.npmrc`，发布后删除并 revoke；注意 npm 已限制 bypass-2FA token 的用途，优先修 Actions。

**市场条目更新**：awesome 条目里的 `tarball:` 目前钉在 `v1.2.0`；发新版本后可选更新该字段（用 fork 的 `main` 改 `data/plugins/yangt16__dsh-session-lineage.yml` 后提 PR，PR 会自动更新），npm 映射自动采集、无需改条目。

## 6. 这台机器上的环境坑（很重要）

- **git 推送**：默认 schannel TLS / credential manager 都会失败。用仓库内 `.git\push.ps1`（用 cmd 文件重定向调 `D:\Git\mingw64\bin\git-credential-manager.exe get` 取 token，再用 `git -c http.sslBackend=openssl -c http.extraHeader=Authorization: Basic <base64>` 推送；token 不落盘）。**脚本里不能捕获原生程序输出**（`$(git ...)` 会触发 pipe 被拒）。
- **GitHub API**：PowerShell 的 `Invoke-RestMethod` HTTPS 基本不可用（SEC_E_NO_CREDENTIALS）；用 `D:\Git\mingw64\bin\curl.exe` + `--ssl-no-revoke`，Authorization 头写临时文件后用 `-H "@file"` 传入。
- **npm**：本机没有独立 npm CLI；用 `node <pnpm.mjs> publish ...` 或 `node <pnpm.mjs> dlx npm@latest ...`。`$env:NPM_CONFIG_USERCONFIG` 可指向临时 `.npmrc`。npmmirror 镜像可 `curl -X PUT https://registry.npmmirror.com/dsh-session-lineage/sync` 触发同步。
- **DSH**：`plugin_manager` 改 bundle 需要 danger-full-access；host 代码改动必须停用/启用 bundle 才生效；页面 URL 每次启动可能不同。
- **本地单测**：DSH 沙箱里 `node --test` 会因禁止子进程管道报 `spawn EPERM`；用 `node --test --test-isolation=none`（同一进程跑，CI 不受影响）。
- **工作区外写文件**（profile、skills 等）需要提权审批；本项目文件都在仓库内。

## 7. 关键决策记录（不要轻易推翻）

- **只读显示**：永不写会话日志/标题/工作区归属；所有"个性化"都存 `state.json`；
- **不用 fork 树的数据**：`parentSessionId` 对普通分叉是 null，fork-tree 解决不了用户场景，自研前缀推断；
- **不搬 DOM**：用 CSS `order` 排序，因为 React 会重渲染；`order`/`display` 写在 HoverCard wrapper 上；
- **原生拖拽不生效**：DSH 拖拽只改 `workspace.sessionIds`，与 CSS 排序冲突；v1 起就不做拖拽排序（v1.2 的「单会话提升」是显示层覆写，不是拖拽）；
- **观察者挂在 body**：DSH 收起/展开侧栏会重建整个侧栏 DOM，observer 必须挂 `document.body` 并按"是否触及当前侧栏树"过滤；
- **指纹可能过期**：缓存条目记录当时的事件数，后续分叉的 N 可能更大 → `trail.js` 会按需重读（每请求上限 8 个），保证推断正确；
- **层级编号是派生值**：不存盘，每次 apply 按当前显示顺序重算；
- **与父级并列是显示层覆写**：`state.detached` 只在 `displayParents` 里忽略该会话与父级的边，不写推断结果、不改会话数据；提升时顺手把目标同级组的顺序写进 `state.order`，保证落点紧跟父级、编号是父级下一号；「打开父会话」仍用**推断父级**（真实分叉源），不用显示父级；
- **打开父会话**：只在官方 `uiWorkspace` 可用时出现该菜单项；
- **多语言**：菜单/aria 文案按 `document.documentElement.lang` 中英切换；插件页标题用 `locale/*.json`。

## 8. 已知限制 / 边界

- 依赖侧栏 `data-row-key` 契约与会话事件接口，DSH 升级可能失效（失效时静默不动）；
- 只处理已挂载的行（每工作区默认 5 行，展开「显示更多」后自动补排）；只处理「按工作区 / 工作区树」视图；
- 推断歧义、父会话被删除或移出工作区 → 显示为根；
- `dsh-session-groups` 与它同用 `order` 机制，二选一；`dsh-session-fork-tree` 不要同时装；
- 不做自动改名、跨工作区父子线、拖拽排序；「与父级并列」只能在显示树上提升一级/恢复，不能指定任意父级；
- 提升行没有额外视觉标识（v1.2 的可选项未做，只能从菜单里的「恢复为子会话」看出状态）；
- 前缀超过 8192 事件的会话只哈希前 8192 个事件。

## 9. 下一步

- **v1.2.1（血缘正确性，建议下一步；小更新走 patch）**：`parentSession` header + 继承前缀双路径兜底、fork 子代 vs handoff 种子判定、排序模式切换（创建时间 / 最近更新）、README 版本×能力矩阵；详见 `docs/ROADMAP.md` 排期表；
- **v1.2.2（视觉与状态，按排期保留）**：圆角肘形连接线、父行扇出徽标 `⑂N`、折叠父行的后代状态上浮（先调研 client 状态源，拿不到就只做静态扇出数）；
- **v1.2.3（大日志与工程化）**：冷会话增量扫描（stat mtime/尺寸只解新增）、client 纯函数抽取 + 单测/压测、冲突/共存矩阵文档化；
- **v1.3.0 暂缓（先不做）**：手动指定父级与「定位 / 跳到最近活动轮次」保留在 backlog，等真实反馈（推断歧义、用户主动要求手动挂载）再启动；届时需定义 `state.mounts` 与 `state.detached` 的优先级，并按版本策略升 minor；
- 可选：Demo GIF 进 README、提交 dshbase/dshmarket.com 等目录、README 增加「为什么普通 fork 只有我们能识别」对比段；
- 可选：删掉 npm 上旧的一次性 token；启用 npmmirror 同步；给 README 补更多截图（含「与父级并列」）。

## 10. 快速自检清单

- [ ] `node --test --test-isolation=none` 全绿（本机沙箱；CI 用普通 `node --test`）；
- [ ] client 改动后侧栏行为正常（缩进/导轨/折叠/编号/菜单/悬停）；
- [x] v1.2 手动验收：「与父级并列显示 / 恢复为子会话」、提升后的编号与排序、悬停显示祖先链、中英文菜单（2026-11-30 用户确认）；
- [ ] 收起再展开侧栏后插件效果仍在（observer 修复项）；
- [ ] 停用插件后侧栏完全恢复原生；
- [ ] `git status` 干净、没有把 `_tmp*` / `*.tgz` 提交进去；
- [ ] 发版后检查 npm `latest`、tarball、GitHub Release 附件三者一致。
