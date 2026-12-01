# dsh-session-lineage 交接文档（2026-12-01 版）

> 给后续接手这个插件的人，或新窗口里的 agent。读完这一份就知道：项目在哪、现在什么状态、代码怎么组织、怎么验证、怎么发版、坑在哪、下一步做什么。
>
> **最后更新：2026-12-01**。旧版已归档：[docs/HANDOVER-2026-11-30.md](HANDOVER-2026-11-30.md)（已完成，仅历史参考）。
>
> **基线：v1.2.3**（npm `latest` = 1.2.3；GitHub tag/Release `v1.2.3` + tarball；awesome-dsh-plugin 市场已收录）。

## 0. 新窗口起步（给新会话的 agent）

1. 先读本文 + [docs/ROADMAP.md](ROADMAP.md)（排期与验收） + [CHANGELOG.md](../CHANGELOG.md)（已发版本）；
2. 跑一遍验证：`node --check lib/client.js` 与 `node --test --test-isolation=none`（本机沙箱；CI 用普通 `node --test`）；
3. 向用户确认本次要做什么，再动手。除非用户明确要求，否则**只做文档/排期内的工作**，不要主动发布或改推断逻辑。

## 1. 项目是什么

DSH（DeepSeek Harness）侧栏插件：把**分叉出来的会话**按推断出的父子关系缩进成树，可折叠、可排序、显示层级编号、可单会话提升/恢复。**只改显示**，不写会话数据、不搬会话、不改工作区归属。

- 仓库：https://github.com/yangt16/dsh-session-lineage
- npm：`dsh-session-lineage`（最新 **1.2.3**，MIT）
- 市场收录：**已合并**（awesome-dsh-plugin PR #20019，维护者 `fkysly` 于 2026-11-30 16:34 UTC 合并，merge commit `5a86a8f`；官方目录 `awesome-dsh-plugin.com/plugins.json` 已包含本插件，`category: session`）
- 本地开发目录：`D:\dsh插件开发\dsh-session-lineage`
- DSH 版本基线：desktop `0.2.2-rc.5`（`engines.dsh: >=0.2.2-rc.1 <0.3.0`）

## 2. 当前功能（v1.2.3）

- **推断父子**：新版普通分叉不写父级字段，比较会话日志开头的继承前缀（`isSeeded` + `inheritedEventCount` + 累计 FNV-1a 哈希）；老版本建的 fork 若带 `parentSession`，v1.2.1 起直接采用该父 ID（父级不可用时回退前缀推断）。原生 subagent 行（`origin:'subagent'`）由 DSH 侧栏隐藏，不参与谱系、也不占层级编号；任何入口（工具栏分叉 / Ctrl+Alt+F / dsh-synapse 分支）都能识别；
- **显示**：父在前、子树连续；同级默认按创建时间；CSS `order` 重排（不搬 DOM）、`--dsl-indent` 缩进、每层导轨；
- **折叠**：有子分支的行 `▾/▸`，默认展开，`state.collapsed` 持久化；
- **同级排序**：会话「…」菜单「移到最前 / 同级上移 / 同级下移 / 移到最后」，写 `state.order`；
- **层级编号**：每行 `1.` / `3.1` / `3.1.1`，默认显示，菜单「显示/隐藏层级编号」写 `state.display.numbers`；**只统计当前实际渲染的行**——归档隐藏、尚未挂载的行不占号（v1.2.2 起）；
- **未分组支持**：DSH 的「未分组」松散会话桶同样缩进/编号/折叠/排序；成员取该分组当前渲染的会话 id，父级不在其中时按根显示（v1.2.2 起）；
- **单会话与父级并列**：菜单「与父级并列显示 / 恢复为子会话」——在显示树上忽略该会话与父级的边（提升一级，子树跟随），写 `state.detached`；
- **打开父会话**：菜单项，用官方 `ctx.uiWorkspace.openSession(parentId)`（服务不可用时自动隐藏）；
- **悬停祖先链高亮**（按显示树）、i18n（中/英文案）、静默降级、卸载完全还原。

## 3. 代码地图

| 路径 | 作用 |
|---|---|
| `lib/index.js` | host 半区入口：Cordis 插件（`name/inject/apply`），注册 `GET /api/session-lineage`、`GET/POST /api/session-lineage.state`（Connection 自动认证） |
| `lib/trail.js` | `LineageIndex`：工作区/未分组成员读取（过滤隐藏 subagent 行）、live/cold 会话指纹（活会话增量补算）、磁盘缓存的加载、截断自愈与过期重读、推断入口 |
| `lib/lineage.js` | 纯函数：`canonicalEvent` / `prefixHashes` / `extendPrefixHashes` / `inferParents`（双路径 + 防环，可单测） |
| `lib/state-store.js` | `state.json` 读写（归一化、原子写、`.bak`、容量上限）；`order` / `collapsed` / `detached` / `display.numbers` 归一化 |
| `lib/fingerprint-store.js` | 指纹磁盘缓存 `fingerprints.json`（base64 紧凑编码，可丢弃重建） |
| `lib/client.js` | 浏览器半区（约 1245 行）：拉谱系（含未分组）、算显示树（含 `detached`）、CSS 排序/缩进/导轨、折叠、按渲染行编号、菜单、悬停高亮、observer、卸载清理；纯函数（`displayParents`/`computePlan`/排序/编号）在文件顶层，Node 测试可经 `globalThis.__DSH_SESSION_LINEAGE_TEST__` 导入 |
| `test/lineage.test.mjs` | 推断/哈希/state 归一化单测（21 项：含旧 fork 父 ID、超 8192 前缀、孤儿回退、subagent、防环、增量续算与截断修复） |
| `test/display-tree.test.mjs` | 显示树纯函数单测（11 项：树构造、detached、折叠、手动排序、编号只算渲染行、4000 会话压测） |
| `test/fingerprint.test.mjs` | 指纹编解码单测（2 项） |
| `locale/{zh,en}.json` | 插件页标题/描述 |
| `icon.svg` / `assets/icon-180.png` | 插件页 SVG 图标 / 市场卡片位图 |
| `screenshots.json` | 市场详情页截图声明 |
| `docs/ROADMAP.md` | 版本规划、排期、验收记录（**唯一正式待做文档**） |
| `docs/HANDOVER.md` | 本文（最新交接） |
| `docs/HANDOVER-2026-11-30.md` | 旧版交接（已完成归档） |
| `.github/workflows/ci.yml` | push/PR：语法检查 + 单测 |
| `.github/workflows/publish.yml` | 推 `v*` tag：单测 → npm 发布（Trusted Publisher/OIDC）→ 自动建 GitHub Release 并上传 tarball |

**数据契约（改任何一处先看这些）**

- 侧栏 DOM：`[role="tree"]`、`[data-row-key="workspace:<id>"]`、`[data-row-key="session:<id>"]`、`[data-row-key="overflow:<key>"]`；行外面可能包一层 HoverCard `<span>`（`order`/`display` 要写在 wrapper 上）；会话 id 本身形如 `session-<uuid>`；
- 官方菜单：`ctx.contextMenus.register({ target:'session', resolve })`；
- 打开会话：`ctx.uiWorkspace.openSession(sessionId)`（Client 服务，`ctx.inject(['uiWorkspace'])`）；
- 状态文件：`$DSH_HOME/storages/session-lineage/state.json`（`order` / `collapsed` / `detached` / `display.numbers`）；指纹缓存 `fingerprints.json`（可删）；
- 未分组：header 是 `data-row-key="workspace:"`（空 id），客户端映射为 `ungrouped` 请求 `GET /api/session-lineage?workspaceId=ungrouped&ids=<逗号分隔>`，ids 来自该分组当前渲染的会话行；
- 指纹缓存完整性：`hashes.length` 应等于 `min(eventCount, 8192)`；更短即视为截断（旧版 live 读只更新 `eventCount` 留下的），读到会被重读修复；
- 客户端入口：`window.__ModuleLoader__.load({ id: 'dsh-session-lineage', factory })`，id 必须等于包名。

## 4. 开发/调试循环

```powershell
cd D:\dsh插件开发\dsh-session-lineage
node --check lib\client.js          # 语法
node --test --test-isolation=none   # 单测（本机沙箱；CI 用 node --test）
```

- **client 改动**：保存后页面 HMR 自动重载 `lib/client.js`（无需刷新）；
- **host 改动**（`index.js` / `trail.js` / …）：需要在 Plugins 页把 `dsh-session-lineage` **停用再启用**（这也是「卸载还原」验证方式）；
- 安装形态：desktop profile 里是 `link:` 链接安装（本仓库目录），改代码即生效；
- 观察数据：`$DSH_HOME` 下的 `state.json` / `fingerprints.json`；`GET /api/session-lineage?workspaceId=<id>&debug=1` 需页面内同源请求（外部访问 401）；
- 后台监控（本会话用过）：GitHub API + 后台 job 轮询 PR/发布状态，注意脚本健壮性（JSON 解析重试、限流、路径变量）。

## 5. 发版流程（全自动）

1. **版本策略**：小更新只递增末位（`v1.2.1`、`v1.2.2`…）；大更新（新功能/交互大项）才升中间位（如 `v1.3.0`）——用户明确要求，不要为小改动升 minor；
2. 改 `package.json` 版本 + 写 `CHANGELOG.md` + 更新 README/README.en 安装命令里的版本号（GitHub Release URL + npm 版本）；
3. 提交并推送 `main`（推送方式见第 6 节）；
4. 打 tag 并推送 → GitHub Actions（`publish.yml`）自动：单测 → `npm publish --provenance`（Trusted Publisher，OIDC，**不需要 token**）→ `gh release create` 建 Release 并上传 `npm pack` 的 tarball；
5. 验证：npm `latest` 指向新版本、npm tarball 可下载、GitHub Release 附件同尺寸（npm tarball 有几分钟到十几分钟传播延迟，以可下载为准）；
6. 可选：更新 awesome 条目的 `tarball:`（如需要，改 fork 的 `data/plugins/yangt16__dsh-session-lineage.yml`）；触发 npmmirror 同步 `curl -X PUT https://registry.npmmirror.com/dsh-session-lineage/sync`。

**手动兜底**（Actions 不可用时）：`pnpm publish --access public --no-git-checks`，用一次性 token 写临时 `.npmrc`，发布后删除并 revoke（npm 已限制 bypass-2FA token，优先修 Actions）。

## 6. 本机环境坑（很重要）

- **git 推送**：默认 schannel TLS / credential manager 都会失败。用仓库内 `.git\push.ps1`（cmd 重定向调 `D:\Git\mingw64\bin\git-credential-manager.exe get` 取 token，再 `git -c http.sslBackend=openssl -c "http.extraHeader=Authorization: Basic <base64(user:token)>" push`；token 不落盘）。**脚本里不能捕获原生程序输出**（`$(git ...)` 会触发 pipe 被拒）；tag 推送需同样方式单独执行。
- **GitHub API**：PowerShell `Invoke-RestMethod` HTTPS 基本不可用（SEC_E_NO_CREDENTIALS）；用 `D:\Git\mingw64\bin\curl.exe` + `--ssl-no-revoke`，Authorization 头写临时文件后用 `-H "@file"` 传入。
- **npm**：本机没有独立 npm CLI；用 `node <pnpm.mjs> publish ...` 或 `node <pnpm.mjs> dlx npm@latest ...`；`NPM_CONFIG_USERCONFIG` 可指向临时 `.npmrc`。
- **DSH**：`plugin_manager` 改 bundle 需要 danger-full-access；host 代码改动必须停用/启用 bundle；页面 URL 每次启动可能不同；`app.asar` 内 `src/**/*.ts` 可读（用 `ELECTRON_RUN_AS_NODE=1` + `$env:DSH_NODE_EXECUTABLE`），`.d.ts` 被裁掉。
- **审批策略**：不同会话可能不同（有的会话禁止提权审批）；在仓库外写文件（profile、skills）前确认权限，必要时让用户操作。
- **PLAN.md / REQUIREMENTS.md**：本地保留、**不入版本库**，不要提交。

## 7. 关键决策记录（不要轻易推翻）

- **只读显示**：永不写会话日志/标题/工作区归属；所有个性化存 `state.json`；
- **不用 fork 树/官方父级字段**：普通 fork 在 DSH 0.2.2+ 没有 `parentSession`，所以自研继承前缀推断；
- **不搬 DOM**：CSS `order` 排序（React 会重渲染），`order`/`display` 写在 HoverCard wrapper 上；
- **原生拖拽不生效**：DSH 拖拽只改 `workspace.sessionIds`，与 CSS 排序冲突；不做拖拽排序；
- **observer 挂 `document.body`** 并按「是否触及当前侧栏树」过滤（DSH 收起/展开侧栏会重建 DOM）；
- **指纹缓存可能过期**：`trail.js` 按需重读（每请求上限 8 个），保证推断正确；
- **层级编号是派生值**：不存盘，每次 apply 按当前显示顺序重算；
- **「与父级并列」是显示层覆写**：`state.detached` 只在显示树里忽略边，不改推断结果/会话数据；
- **打开父会话用推断父级**（真实分叉源），不随显示位置改变；
- **不做地图/画布视图**：dsh-synapse（非线性会话地图）已覆盖；
- **不 vendor 官方侧栏组件、不物理删除会话**（branch-workspace-folders 的反面教材）。

## 8. 已知限制 / 兼容性

- 依赖侧栏 `data-row-key` 契约与会话事件接口，DSH 升级可能失效（失效时静默不动）；
- 只处理已挂载的行（每工作区默认 5 行，展开「显示更多」后自动补排）；只处理侧栏**分组视图**（工作区 + 未分组），单列表/搜索不处理；
- 推断歧义、父会话被删除或移出工作区 → 显示为根；前缀超过 8192 事件的新 fork 无法靠前缀识别（老 fork 有 `parentSession` 时不受此限，v1.2.1+）；
- 与其它**改侧栏顺序/DOM** 的插件冲突（`dsh-session-groups`（如仍存在）、`dsh-better-workspace`、`dsh-workspace-plus`、`dsh-best-workspace`、`dsh-section`、`dsh-grouped-sessions`、`dsh-branch-workspace-folders`、`dsh-session-fork-tree` 的顺序回写）——建议二选一；
- 可共存：`dsh-session-timeline`、`dsh-conversation-map`、`dsh-agent-tree`、`dsh-synapse` 等独立面板插件。

## 9. 市场与竞品（2026-12-01 现状）

- 已收录（awesome 目录 `category: session`）；条目已去掉 `tarball:` 字段（PR #20284），市场随 npm `latest` 自动更新，发版不再需要改条目；
- **dsh-session-fork-tree**：依赖 `SessionSummary.parentSessionId`（普通 fork 在 DSH 0.2.2+ 为 null），新版下无法识别普通分叉；
- **dsh-session-timeline**：也用 inherited 物理痕迹推断血缘，但呈现为右侧时间线面板；
- **dsh-branch-workspace-folders**：整侧栏重写 + 物理清理，父级同样用 `parentSession` header，且维护成本高；
- **dsh-session-tree**：subagent 链 + 名册组织架构，不做普通 fork；
- **我们的差异化**：唯一在侧栏树里正确识别普通 fork（不依赖 header 字段）、纯显示零数据写入、带层级编号与单会话提升/恢复。

## 10. 待办（详见 docs/ROADMAP.md）

- **v1.2.1（已发布，2026-12-01，patch）**：① 双路径血缘兜底（普通旧 fork 的 `parentSession` 直连 + 缺失时回退前缀，含 origin 判定、隐藏 subagent 过滤、防环）+ ④ README 中英文「DSH 版本 × 能力」矩阵；②fork/handoff 种子判定经调研无 DSH 依据、③排序模式切换本次不做；
- **v1.2.2（已发布，2026-12-01，patch）**：指纹缓存截断修复（活会话增长增量补算哈希、磁盘截断条目自动重读、过期判定改看哈希覆盖长度）、编号只统计当前渲染行、未分组支持；
- **v1.2.3（已发布，2026-12-01，patch）**：client 显示算法纯函数抽取 + 单测/压测（`test/display-tree.test.mjs`，11 项）、README 冲突/共存矩阵；①冷会话增量扫描调研后不做（DSH `observeSession` 已按 stat revision 缓存冷日志、无偏移读取接口）；
- **v1.2.4（保留排期，patch）**：视觉与状态——圆角肘形连接线（可选）、父行扇出徽标 `⑂N`、折叠父行后代状态上浮（先调研 client 状态源）；
- **v1.3.0：暂缓、先不做**（手动指定父级 + 定位跳转，等真实反馈再议）；
- 持续项：Demo GIF 进 README、提交 dshbase / dshmarket.com 等目录、README「为什么普通 fork 只有我们能识别」对比段、发版后更新 awesome 条目 tarball；
- 可选清理：npm 上旧的一次性 token 若仍在，删掉。

## 11. 快速自检清单（每次改动/发版前）

- [ ] `node --test --test-isolation=none` 全绿（CI 用 `node --test`）；
- [ ] client 改动后侧栏行为正常（缩进/导轨/折叠/编号/菜单/悬停/提升与恢复）；
- [ ] 收起再展开侧栏后插件效果仍在（observer 修复项）；
- [ ] 停用插件后侧栏完全恢复原生；
- [ ] `git status` 干净，没有把 `_tmp*` / `*.tgz` / PLAN.md / REQUIREMENTS.md 提交进去；
- [ ] 发版后检查 npm `latest`、tarball、GitHub Release 附件三者一致。
