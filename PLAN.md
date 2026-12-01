# dsh-session-lineage（会话谱系）方案 v1.8

状态：**v1.0.1–v1.2.0 已全部交付并发布；市场收录已合并（2026-12-01）**——核心功能（普通 fork 前缀推断 / 侧栏树 / 折叠 / 层级编号 / 手动显示树）、打包安装、发布自动化（Trusted Publisher + 自动 Release）、awesome-dsh-plugin 收录均已完成；后续 v1.3–v1.5 排期见 `docs/ROADMAP.md`。

v1.1 = 按 DSH 0.2.2-rc.5 官方源码核对后修订；v1.2 = 阶段 0/1 实测结论回填；v1.3 = 阶段 2 契约调研结论与实现方案；v1.4 = 阶段 2 实现与验收、拖拽取舍、README/locale 收尾；v1.5 = 层级区分增强（导轨/悬停祖先链/按钮）；v1.6 = 卸载还原验收通过、v1 交付；v1.7 = 三种分叉入口与跨工作区移动重算两项补测通过；v1.8 = v1.0.2–v1.2.0 交付、发布链路与市场收录、竞品对标与后续排期回填。

分阶段需求与验收清单：`REQUIREMENTS.md`。

## 一句话

侧栏里按「分叉父子关系」自动缩进：父级不靠任何插件记录，而是从会话日志的继承前缀反推——**不管从哪个入口分叉**（消息工具栏的分叉、dsh-synapse 的分支、Ctrl+Alt+F），都会自动识别。

## 目标 / 非目标

**目标（v1）**
- 同一工作区内：子会话排到父会话下面并缩进；
- 父子关系自动推断，无需手动补图谱、无需指定入口；
- 同一父下的子会话**默认按创建时间排序**，可在会话「…」菜单里**同级上移 / 下移**手动排，顺序持久化；
- 有子分支的会话可以**折叠 / 展开**它的子树（默认全部展开，折叠状态记住；只影响显示，不删会话）；
- 层级一眼可辨：按深度缩进、每层一条淡导轨、悬停子会话时高亮它的祖先链；
- 只改显示，不碰会话日志、工作目录、归档状态、工作区归属。

**非目标（v1 不做）**
- 不做文件夹分组（那是 dsh-session-groups 的事）；
- 不做跨工作区父子线 / 跨工作区移动；
- 不做手动拖拽改父级、不做拖拽排序（v1.1 再议，原生拖拽与 DSH 自身重排冲突风险高）；
- 不做悬停祖先高亮以外的其它视觉增强（连接线细化、主题化）——v1 只保留层级导轨 + 悬停祖先链高亮；
- 不做自动改名（后续版本再议）。

## 已核对的 DSH 契约（2026-11-29，0.2.2-rc.5 源码）

实现只依赖下表这些接口；写代码前先看这一节，能省掉 4 段原本要验证的东西。

| 用途 | 核对到的事实 | 结论 |
|---|---|---|
| 工作区成员 | `ctx.workspaceRegistry.get(id)?.sessionIds`（同步、数组顺序即显示顺序；没有 `resolve()`，按路径查叫 `resolveByPath`）；未知 id 返回 `undefined` | 成员集合**只能**用 registry；不要扫 `$DSH_HOME/sessions/<工作区目录>`（目录里混着 mnemon/subagent 等非成员会话，例如计安_20261104 目录 46 个会话里只有 22 个是成员） |
| live 会话 | `ctx.sessions.get(id)` → `{ header, inheritedEventCount, snapshotEvents(from,to) }`；header 含 `createdAt / cwd / isSeeded / origin / parentSession` | live 直接读，零 IO |
| 冷会话 | `ctx.sessionQuery.observeSession(id, { projectionMode: 'none' })` → `{ header, inheritedEventCount, events, [Symbol.dispose] }`；冷会话会**整篇**解码；官方**没有**按 seq 读前缀的 API（只有 `readEvent` 的单点前后窗口）；不 dispose 会 pin 住它容量 5 的 LRU | 冷会话整篇加载一次，插件只留前缀指纹；**不直读日志**（`session.v4.jsonl.zstd` 是多帧拼接，Node 自带 zstd 只解第一帧，已实测） |
| 继承长度 N | `inheritedEventCount` 由服务直接给（DSH 扫描日志时由最后一个 `data.inherited === true` 的 `session/end-seed` 事件推出）；`seedLength` 不是合法的 header 字段 | 直接取 N，**不需要**自己从 end-seed 推导；自检 `events[N]` 是 inherited 标记即可 |
| 父级证据 | 原生分叉（含 dsh-synapse 分支，走 `ctx.sessions.fork`）的 meta 只有 `cwd / isSeeded / agentPreset`，**不写 parentSession**；subagent 会话会写 `parentSession` + `origin: 'subagent'`，官方客户端已给这类会话做原生缩进 | 普通分叉必须靠前缀反推；`origin === 'subagent'` 或已有 `parentSession` 的会话**整体排除**（不当子、也不当候选父） |
| 接口通道 | `ctx.connection.fetch.register({ path: '/api/<name>', methods, requestBody: 'buffered', fetch })`：`/api` 下 exact 路由，owner-only 自动认证（未认证由 DSH 回 401/403）；另有 `ctx.connection.rpc.handle(channel, handler)` | 阶段 1 用前者，省掉手写认证与 RPC 信封；浏览器侧同源 `fetch` 即可（自动带 cookie） |
| 数据目录 | `$DSH_HOME/storages/<name>/` 是 DSH 存储后端根（`dsh-session-tree/state.json` 是先例） | state 放 `$DSH_HOME/storages/session-lineage/state.json` |
| 插件重载 | host 代码改动需重新加载插件：停用/启用 bundle 或重启 DSH | 阶段 1 第一步就要确认这条重载路径 |

## 数据来源：日志继承前缀反推（v1 核心）

原理：DSH 分叉出来的子会话，日志开头就是**父会话到分叉点为止的事件原样拷贝**（`isSeeded=true`，带继承长度 N）。所以只是 DSH 没把“父会话 id”单独记下来，但证据在日志里。

推断规则（对每个 `isSeeded` 且 N>0、无 `parentSession`、`origin !== 'subagent'` 的会话 S）：

1. 取 S 的前 N 个原始事件（live：`snapshotEvents()`；冷会话：`observeSession().events`），N = `inheritedEventCount`；
2. 同一工作区内找候选会话 P：候选自身继承长度 < N、事件数 ≥ N、`createdAt` 早于 S；
3. 比对前 N 个事件的规范化内容（`{type, seq, time, data}` 的 JSON）——实现上转成累计前缀哈希，只存哈希不存事件；
4. 唯一候选 → 父级；多个 → 取候选自身继承长度最大者；仍平局 → 本次不缩进（宁可不排，不排错）；
5. 父级不在当前工作区 / 已不存在 / 歧义 → 按根节点显示。

- 缓存：前缀和 N 在会话创建后**不可变**，所以按 `sessionId` 缓存「header + N + 前缀累计哈希」即可；live 会话只按事件数增量补齐。不需要按“更新时间”失效。
- 事件读取在 host 侧：live 用 `snapshotEvents()`，冷会话用 `sessionQuery.observeSession` 并释放租约；**不直读会话日志**。
- **不读 dsh-synapse 的数据、不依赖任何其它插件**：dsh-synapse 换掉、升级、重装都不影响本插件。
- 已验证的样例（现有五个分支）：AES流程←讲解(180)、ECB←讲解(208)、CBC←AES流程(205)、CTR←AES流程(324)、GCM←AES流程(324)，全部与日志一致。

## 架构（细案）

### 打包与加载（照 dsh-session-groups 的 bundle 结构）
- `package.json`：`type: module`；`main: lib/index.js`；`exports` 只声明 `"."` 与 `"./package.json"`；`dsh.engines.dsh: ">=0.2.2-rc.1 <0.3.0"`；`dsh.bundle.patch: "./cordis.patch.yml"`。
  **阶段 1 不加 `exports["./client"]` 和 `dsh.client.platform: "web"`**——DSH 会去找不存在的 `lib/client.js` 而报错；这两个字段等阶段 2 写完 client 再加。
- `cordis.patch.yml`：只插一行 host 入口 `{ id: session-lineage, name: dsh-session-lineage }`。
- `lib/index.js`（host，ESM）：导出 `name` / `inject` / `apply(ctx)`；`inject = ['connection', 'workspaceRegistry', 'sessionQuery', 'sessions']`；用 `ctx.connection.fetch.register` 注册路由；日志用 `ctx.logger`；所有注册走 `ctx.effect`。
- `lib/client.js`（浏览器）：阶段 2 再加；`window.__ModuleLoader__.load({ id: 'dsh-session-lineage', factory })`，导出 `apply`/`inject`，用 `ctx.effect()` 管清理。

### 文件拆分（阶段 1）
```
dsh-session-lineage/
├─ package.json          # 只声明 host（client 字段阶段 2/3 再加）
├─ cordis.patch.yml      # 插一行 host 入口
├─ lib/
│  ├─ index.js           # 装配 + 两个路由（~110 行）
│  ├─ trail.js           # 取成员、读会话、前缀指纹缓存（~130 行）
│  ├─ lineage.js         # 纯函数：候选筛选 + 父级推断（~70 行，可单测）
│  └─ state-store.js     # state.json 读写（~90 行）
└─ test/lineage.test.mjs # node --test，纯函数单测
```

### Host 数据流
1. 接口收到 `workspaceId`；
2. `ctx.workspaceRegistry.get(workspaceId)?.sessionIds`（未知 id → 空表）；
3. 逐个会话取 `{header, N, events}`：live 用 `ctx.sessions.get(id)`（`header` / `inheritedEventCount` / `snapshotEvents()`）；冷会话 `await ctx.sessionQuery.observeSession(id, { projectionMode: 'none' })`，读完 `obs[Symbol.dispose]()`；
4. 事件规范化成 `{type, seq, time, data}` 的 JSON，累计 FNV-1a 哈希（上限 8192 事件，超出记日志并按根处理）；只留哈希数组 + header + N；
5. 按推断规则算父级，返回 `{ sessions: [{ id, parentId, createdAt }] }`；
6. `session/created` / `session/disposed` 只做缓存失效/预热；新会话本来就会在下次请求时补齐（live 补算很便宜）。

### 接口与存储
- `GET /api/session-lineage?workspaceId=<id>` → `{ workspaceId, generatedAt, sessions: [{ id, parentId, createdAt }] }`；`debug=1` 时附带 `n / isSeeded / origin / eventCount`（阶段 0 验证用）。错误一律回空表（200），不 500。
- `GET/POST /api/session-lineage.state` → 读写 `$DSH_HOME/storages/session-lineage/state.json`（`{ version, order, collapsed }`）；原子写 + `.bak` + 写入串行化 + 大小上限 + 结构校验。
- 认证：`connection.fetch` 路由 owner-only 自动处理；未认证请求由 DSH 回 401/403。

### Client（阶段 2）实现方案（2026-11-29 契约调研定稿）

**调研结论（决定了实现方式）**
- 侧栏 DOM：会话行被 `HoverCard` 包在一个 `<span>`（wrapper）里 → `order`/隐藏必须打在 wrapper 上；工作区 section = 头行 wrapper 的父级；section 的直接子元素 = 头行 + 嵌套 `role="group"` + 会话行 wrapper + `overflow:` 行，**漏设任何一个的 order 都会顺序错乱**；官方有 `--dsh-workspace-indent` 缩进变量，但为避免与嵌套工作区冲突，缩进用我们自己的 `--dsl-indent` + CSS 规则。
- client 契约：`window.__ModuleLoader__.load({ id: 包名, factory })`，factory 返回 `{ inject, apply }`；平台种子自带 `react`；改 `lib/client.js` 走 HMR，**不用重启 DSH**（host 改动仍需停用/启用 bundle）。
- 菜单：`ctx.contextMenus.register({ target: 'session' })` 是当前推荐路径，「…」菜单与右键共用同一 target；另一条 legacy 路是 `sidebar.workspaces.session.menu.item` 插槽（需要 React 组件），不用。
- fork-tree 复用评估（R0.3）：`dsh-session-fork-tree@0.9.34` 属**改造档**（≈700–850 行、1.5–2 人日，需 MIT 声明）；我们用官方新钩子自写 ≈350–450 行、1 人日 → **不搬其代码**，只借鉴其踩坑结论。

**文件与打包**
- 新增 `lib/client.js`（唯一客户端产物，~400 行）；
- 阶段 2 结尾在 `package.json` 补 `exports["./client"]` 与 `dsh.client: { platform: "web", immediately: true }`（两者必须同时加，否则激活报错）；
- host 半区零改动（数据接口与 state 接口阶段 1 已就绪）。

**数据与状态**
- 谱系：同源 `fetch('/api/session-lineage?workspaceId=…')`（自动带 Cookie，不用 `connection.rpc`）；按工作区缓存，DOM 出现未知 sessionId 时防抖重拉。
- 状态：启动 `GET /api/session-lineage.state` 一次；改动 300ms 防抖 `POST`。
- `order` 的根会话组用哨兵键 `'root'`（host 校验会丢弃空字符串父 id）。

**渲染算法**
1. 找 section：`[role="tree"]` 下，section = 头行 wrapper 的父级；行按「祖先 section 是否就是本 section」过滤（树模式不串组）。
2. 算显示计划：按 sessionId 分组 → 用谱系建 children → 兄弟排序（`state.order` → `createdAt` → 原生 DOM 顺序）→ 先序压平得 `[row, depth]`。
3. 应用顺序：section 加标记 + `display:flex;flex-direction:column`；头行 wrapper `order:0`、嵌套 `role=group` `order:1`、会话行 wrapper `order:10+i`、`overflow:` 行 `order:100000`；**只写 `style.order`，不搬 DOM**。
4. 缩进：行上写 `--dsl-indent = depth × 14px`，配 CSS 规则加 `padding-inline-start`。
5. 折叠：有子节点的行插 `▸/▾` 按钮（`stopPropagation`，每轮 re-ensure 恢复，`data-dsl-toggle` 防重复）；默认全展开；`state.collapsed` 命中的节点把**所有后代 wrapper** 加 `data-dsl-hidden`（`display:none`），只隐藏已挂载行，不删、不动 React。
6. 观察器：`MutationObserver` 观察 `[role="tree"]`（退 `body`）`childList+subtree`，150ms 防抖 + `applying` 重入保护；section 被 React 整段换掉就重建并回滚旧样式。
7. 层级区分：每层一条淡导轨（CSS 背景渐变，不新增 DOM；x 偏移跟随官方行内边距）、悬停子行时给祖先行加 `dsl-ancestor` 类高亮、折叠按钮 16px/主题色（无子行用同宽占位块保证同级对齐）。
- 限制：每个工作区默认只渲染 5 行（其余在"显示更多"后、不在 DOM）→ 只处理已挂载行，用户展开后由 observer 补应用。

**同级上移 / 下移**：`ctx.contextMenus.register({ target: 'session' })` 注册两项，`resolve` 按当前兄弟序列决定 disabled；移动 = 交换 `state.order` 中相邻位置 → 本地重应用 + 防抖保存。

**开发顺序（5 步，每步可看效果）**
1. 骨架 + client 字段 + 同源 fetch（先 `console` 输出谱系；顺带验证阶段 1 遗留的 `/api` 正向响应）；
2. 排序 + 缩进（只读）；
3. 折叠（按钮、默认展开、只隐藏、状态持久化）；
4. 菜单上移/下移 + state 持久化；
5. 静默降级 + 卸载还原 + 边界（watermark / 树模式 / 搜索视图）。

**风险**
- `data-row-key` / wrapper / HoverCard 是事实契约而非承诺 API，最易随 UI 重写失效 → 所有 DOM 逻辑"找不到就跳过"；
- wrapper 才是 flex item（order/隐藏打错位置会"看起来没生效"）；
- React 重渲染会顶掉插入的按钮 → 每轮 re-ensure + 幂等标记；
- 与 session-groups 同用 `order`（其已停用）、与 fork-tree 不共存；
- 卸载必须完全还原（`ctx.effect` 里统一复原 style / observer / 定时器 / 所有行内 order、缩进、隐藏）。

### 可复用
- 客户端**不复用现成插件代码**：fork-tree 属"改造档"（≈700–850 行 + MIT 声明，比自写贵）——只借鉴其踩坑结论：wrapper 才是 flex item、按钮要 `stopPropagation`、按容器而不是 body 观察、React 重渲染后重挂按钮。
- 若最终确实抄了 `dsh-session-fork-tree`（MIT，`Copyright (c) 2026 DSH Jack`）的实质性代码：`lib/client.js` 文件头保留声明、根目录 `THIRD-PARTY-NOTICES.md` 收录其 LICENSE 全文、README 致谢。

### 实现第一步要验证的点（阶段 0，均已完成，结论见下节）
1. 停用/启用本插件 bundle 能重载 host 改动（先确认重载路径，否则每次改代码都得重启 DSH）；
2. 用 `debug=1` 接口在 `计安_20261104` 工作区实测：讲解 / AES流程(180) / ECB(208) / CBC(205) / CTR(324) / GCM(324)，且每个子会话 `events[N]` 是 inherited 的 `session/end-seed`；
3. 冷会话 `observeSession` 的实际耗时与内存（一个工作区首次全量解码的代价）；
4. `workspaceRegistry.sessionIds` 与侧栏实际显示一致（已核：官方行有 `data-row-key` 事实契约；归档/置顶差异留给 client 处理）；
5. fork-tree 客户端复用程度（已核：改造档，见下节）。

### 阶段 0 / 1 实测结论（2026-11-29，desktop profile，DSH 0.2.2-rc.5）

- **成员集合**：`计安_20261104` 注册表成员 22 个，磁盘同日录下却有 46 个会话目录（其余是非成员/mnemon 内部会话）→ 证实只能用 `workspaceRegistry.sessionIds`。
- **冷会话读取**：22 个成员首次全量（整篇解码 + 推断）共 **785ms**，同一请求内第二次 **0ms**（缓存命中，两次结果完全一致）。内存增量仅为每个会话最多 8192 个 32 位哈希。
- **五分支实测**（`session-` 前缀省略）：
  | 会话 | 事件数 | N | 推断父级 |
  |---|---|---|---|
  | 讲解 `697e4373` | 218 | 0 | 根 |
  | AES流程 `cb5e88c3` | 325 | 180 | 讲解 |
  | ECB `a291ebde` | 288 | 208 | 讲解 |
  | CBC `721b7318` | 267 | 205 | AES流程 |
  | CTR `c2cea861` | 439 | 324 | AES流程 |
  | GCM `9e87cfc0` | 582 | 324 | AES流程 |
  与文档记录完全一致；同工作区其余 fork（N=100 / 72 / 115→199→213 / 203 / 324 等）也全部成树，没有歧义，所有 `isSeeded` 会话都解析出了父级。
- **重载方式**：`plugin_manager` 的 `set_bundle` 停用→启用即可重载 host 代码，无需重启 DSH。
- **接口认证**：未认证请求 `GET /api/session-lineage`、`GET /api/session-lineage.state` 均返回 **401**（owner-only 生效）。
- **state 存储**：写入→读回、`.bak` 轮转、20 个并发写串行且文件始终合法、主文件损坏回退 `.bak`、主备都坏回默认值、超过 256KiB 拒绝——全部通过。
- **尚未验证**：`/api` 路由的**正向响应**需要浏览器同源 cookie；数据层已由阶段 0 自检（同一 `index.tree` 调用）验证，正向路径留到阶段 2 client 联调时用真实浏览器确认。

### 阶段 2 契约调研结论（R0.3 / R0.4，2026-11-29 已完成）

- **侧栏 DOM（已核）**：`[data-row-key="workspace:<id>"]` / `session:<id>` / `overflow:<key>` 是事实契约（官方 `Rows.tsx` 的 React row key）；另有 `role="tree"` / `role="group"` / 行 `aria-expanded`。会话行被 HoverCard `<span>` 包一层 → `order`/隐藏要打 wrapper；官方缩进变量为 `--dsh-workspace-indent`（`Rows.module.css:11`）。每工作区默认只渲染 5 行，其余在"显示更多"后。
- **fork-tree（已核）**：`dsh-session-fork-tree@0.9.34`（MIT，`Copyright (c) 2026 DSH Jack`）客户端可复用但属改造档（≈700–850 行 / 1.5–2 人日）。其数据源 `SessionSummary.parentSessionId` 在普通分叉上为空：探针实测全库 439 个会话里 200 个有父级、**全部 `origin=subagent`**，计安五分支全为 `null` → 它解决不了我们的问题。结论：不搬代码。
- **菜单/插槽（已核）**：`sidebar.workspaces.session.menu.item` 存在（legacy，条目需 React 组件）；`ctx.contextMenus.register({ target: 'session' })` 是当前推荐路径，两者都出现在会话「…」菜单与右键菜单；阶段 2 用后者。
- **client 契约（已核）**：入口 `window.__ModuleLoader__.load({ id: 包名, factory })`，factory 返回 `{ inject, apply }`；平台种子自带 `react`；`dsh.client.immediately: true` 建议开启；改 `lib/client.js` 走 HMR，不用重启 DSH。

## 与现有插件的关系

- **dsh-session-groups**：也在同一区域用 CSS `order` 排同一批行 → 两者打架。已停用（2026-11-29），由 lineage 接管缩进。
- **dsh-session-fork-tree**：同类功能、不同数据源（它读 `SessionSummary.parentSessionId`，普通分叉为 null；我们读日志继承前缀），新版 DSH 下普通 fork 无效；不建议同时装；其客户端代码属改造档，不搬。
- **dsh-branch-workspace-folders**：vendor 官方侧栏组件重写的重型方案，谱系同样依赖 `parentSession` header → 新版普通 fork 无效；与我们抢侧栏，不能同装。
- **dsh-session-timeline**：同样从 `inherited` 物理痕迹推断 fork，但呈现为右侧时间线面板；可共存（v1.3.0 会借鉴其「header + 前缀双路径兜底」与「fork vs handoff 区分」）。
- **dsh-synapse**：可以继续用它看地图，但本插件不读它的数据；其地图重复行问题与本插件无关。
- **其它侧栏重排/分组类**（`dsh-better-workspace`、`dsh-workspace-plus`、`dsh-best-workspace`、`dsh-section`、`dsh-grouped-sessions`、`dsh-workspace-manager`、`dsh-workspace-session-drag`）：会与我们的 `order` 冲突，建议二选一；独立面板类（`dsh-conversation-map`、`dsh-agent-tree`、`dsh-flowglass`、`dsh-watcher` 等）可共存。

## 兼容与风险

- 依赖的契约：`connection.fetch.register`（`/api` 路由 + 自动认证）、`sessionQuery.observeSession`（含 dispose 租约）、`workspaceRegistry.sessionIds`、侧栏的 `data-row-key` 事实契约（含 HoverCard wrapper）。任一变化可能失效（失效时静默不动，不影响会话）。
- 侧栏 DOM 是事实契约而非承诺 API：每工作区默认只渲染 5 行（其余在"显示更多"后、不在 DOM）、行被 wrapper 包裹、section 直接子元素必须逐个设 `order`（漏设会顺序错乱）→ 只处理已挂载行，找不到结构就跳过并 warn。
- client 改动走 HMR（存盘即热替换）；host 改动仍需停用/启用 bundle 或重启 DSH。
- 推断成本：每个工作区首次要整篇解码该工作区的冷会话（几百毫秒到几秒，取决于会话数）；之后命中插件缓存。内存约每会话 32KB（8192 个 32 位哈希上限）。
- 歧义（同前缀多候选）、父会话被移动/删除、日志缺失、`events[N]` 不是 inherited 标记 → 该分支不缩进，只记日志。
- 同级顺序是**插件自己的显示顺序**：不改 DSH 原生会话排序、不改 `workspace.sessionIds`；卸载后恢复原生；state.json 里失效的 id 自动忽略。
- 只在「按工作区 / 工作区树」生效；单列表、搜索结果不处理。
- 与 session-groups 同用 `order`（其已停用）；与 fork-tree 不共存（互相覆盖 `order`）。
- 卸载/禁用必须完全还原（`ctx.effect` 里统一复原 style / observer / 定时器 / 所有行内 order、缩进、隐藏）。
- 不直读会话日志、不依赖 `session/end-seed` 语义（那部分已由 DSH 内建）。

## v1 范围（最小实现）

1. host：前缀反推 + 缓存 + `/api/session-lineage` 接口（含 createdAt）；
2. client：排序 + 缩进；
3. 新分叉自动识别（任何入口，无需手动步骤）；
4. 同级手动排序：菜单「上移 / 下移」+ `state.json`，默认按创建时间；
5. 折叠 / 展开（默认展开，状态持久化；只隐藏显示，不删会话）；
6. 配置开关（profile 里可关闭）。

不包含：手动改父级、拖拽排序、跨工作区、改名。

## 工作量估计

- host：已交付（约 350 行：`index.js` 装配/路由 + `trail.js` 读取与指纹 + `lineage.js` 推断 + `state-store.js`）；
- client：约 350–450 行（自写；含排序、缩进、折叠、菜单、state、退化与还原），约 1 人日；
- 安装联调 + 真机验证 + 两轮调整；
- 阶段 2 合计约 1–1.5 天。

## v1 交付验收（2026-11-29）

- **Host**：计安_20261104 五分支（讲解→AES流程 180/ECB 208，AES流程→CBC 205/CTR 324/GCM 324）与日志实测一致；未知工作区空表；未认证 401；state 读写/并发/.bak/损坏回退/上限全部通过。
- **Client**：排序 + 缩进 + 折叠（默认展开、状态持久化）+ 同级上移/下移菜单 + 层级区分（导轨/悬停祖先链/按钮）在真实侧栏可用；`/api` 正向请求 200；HMR 开发循环可用。
- **卸载还原**：停用 bundle 后侧栏完全恢复原生（无缩进/导轨/折叠按钮/祖先高亮，菜单无插件项），重新启用后树恢复。
- **补充验证（2026-11-29）**：
  - 三种分叉入口实测自动归位（含 Ctrl+Alt+F 分叉：当前会话下 `测试对话功能 (2)(3)(4)` 自动缩进）；
  - 「移动到工作区」三场景实测通过：只移子会话 → 子在新工作区按根显示；父子都移到同一新工作区 → 父为根、子自动恢复缩进；只移父 → 留在原工作区的子变根、不报错。
- **未单独目视**：`计安_20261104` 的五分支界面（数据层已核对，同一渲染机制在 `计安_20261111` 等多层工作区实测）。

## 交付与市场状态（2026-12-01）

已发布版本（GitHub Release + npm，推 tag 自动发布）：

| 版本 | 主要内容 |
|---|---|
| v1.0.1 | 首个正式版：前缀推断 / 缩进树 / 折叠 / 同级菜单 / 导轨 / 悬停祖先链 |
| v1.0.2 | 侧栏重建修复、陈旧缓存刷新、指纹复用、i18n、样式 diff、state 修剪 |
| v1.0.3 | 菜单「移到最前/最后」、打开父会话、英文 README、指纹磁盘缓存、CI/自动发布 |
| v1.1.0 | 层级编号（默认显示、菜单开关、随排序实时重排；移除数量徽标） |
| v1.1.1 / v1.1.2 | 发布链路验证：npm Trusted Publisher（OIDC）+ tag 触发自动建 Release/tarball |
| v1.2.0 | 手动显示树：`state.detached`（与父级并列 / 恢复），子树跟随、编号/排序/悬停联动 |

**发布链路**：推 `v*` tag → GitHub Actions 跑测试 → npm 发布（OIDC，无需 token）→ 自动建 Release 并上传 `npm pack` tarball。npm `latest` 与 tarball 有数分钟传播延迟，以 `registry.npmjs.org/<pkg>` 的 `dist.tarball` 可下载为准。

**市场收录**：awesome-dsh-plugin PR **#20019 已合并**（维护者 `fkysly`，2026-11-30 16:34 UTC，merge commit `5a86a8f`）；条目 `data/plugins/yangt16__dsh-session-lineage.yml`（`category: session`，tarball 指向 v1.2.0）；官方目录 `awesome-dsh-plugin.com/plugins.json` 已包含本插件，dshmarket 与官方索引源可搜到。

**竞品对标结论**（2026-12-01 全量目录 14,109 条）：

- `dsh-session-fork-tree`、`dsh-branch-workspace-folders` 都依赖 `parentSession` header → **DSH 0.2.2 起新建的普通 fork 识别不了**（前者 3⭐/1517 下载，后者整侧栏重写）；
- `dsh-session-timeline` 同样从 `inherited` 物理痕迹推断 fork，但呈现是右侧时间线面板；`dsh-session-tree`、`dsh-agent-tree` 面向 subagent 或名册组织架构；
- 侧栏重排/分组类（`better-workspace`、`workspace-plus`、`best-workspace`、`section`、`grouped-sessions` 等）与我们抢 `order`，建议二选一；独立面板类（timeline、conversation-map、agent-tree、flowglass 等）可共存；
- 可借鉴清单与排期见 `docs/ROADMAP.md`「排期（对标竞品后的路线）」：**v1.3.0 血缘正确性 → v1.3.1 视觉与状态 → v1.4.0 手动指定父级 → v1.5.0 大日志与工程化**。
## 验证标准

- 计安_20261104：讲解 → AES流程 → ECB/CBC/CTR/GCM 自动缩进，全程无手动步骤；
- `debug=1` 接口输出与已知五组父子关系、N 完全一致；
- 三种入口（工具栏分叉 / dsh-synapse 分支 / Ctrl+Alt+F）各建一个测试分支，都能在数秒内归位；
- 同一父下多支：默认按创建时间；菜单上移/下移后刷新仍保持；新建分支默认排在末尾；
- 有子分支的父行可 ▾/▸ 折叠、展开；折叠只隐藏显示，不影响会话搜索/打开；
- 无父级/歧义时不缩进、不报错；
- 未知 workspaceId → 空表；未认证请求 → 401/403；
- 停用插件后侧栏与原生完全一致（含原生顺序）；
- 不影响会话打开、搜索、归档、工作区树。

**已确认**
- 与 dsh-session-groups 二选一 → 停用 session-groups（已停用；分组数据保留，可随时恢复）。
- 子会话排序：默认按创建时间；支持会话菜单「同级上移 / 下移」，顺序存 state 文件。
- v1 范围：排序 + 缩进 + 折叠 + **层级区分（每层淡导轨、悬停祖先链高亮、折叠按钮增强）**；仍不做连接线细化、不做自动改名、不做拖拽（2026-11-29 用户要求 C/D/E 并确认）。
- 折叠：默认展开；折叠状态记住（刷新后恢复），与顺序一起存 state 文件。
- 名字：`dsh-session-lineage` / 中文「会话谱系」（已确认）。
- 歧义处理：多个候选分不清时不猜父级、该行不缩进（2026-11-29 已接受）。
- 阶段 1 只做 host；`dsh.client.platform` 与 `exports["./client"]` 延后到阶段 2/3 再加（2026-11-29）。
- 接口用 `ctx.connection.fetch.register`，路径 `GET /api/session-lineage?workspaceId=`、`GET/POST /api/session-lineage.state`，认证由 DSH 自动处理（2026-11-29）。
- state 文件放 `$DSH_HOME/storages/session-lineage/state.json`（照 `storages/` 惯例，2026-11-29）。
- 不直读会话日志；N 直接取 `inheritedEventCount`，不做 end-seed 推导（2026-11-29）。
- 推断排除 `origin === 'subagent'` 与已有 `parentSession` 的会话（2026-11-29）。
- 缓存按 sessionId 存前缀累计哈希（前缀/N 不可变），不按更新时间失效（2026-11-29）。
- 阶段 2 自写 `lib/client.js`（约 350–450 行），不搬 fork-tree 代码；只借鉴其坑清单（2026-11-29 调研结论）。
- 会话「…」菜单两项走 `ctx.contextMenus.register({ target: 'session' })`（官方推荐路径），不用 legacy 插槽、不写 React 菜单组件（2026-11-29）。
- 折叠按钮用 DOM 注入行内（`stopPropagation` + 每轮 re-ensure）；缩进用自有 `--dsl-indent` + CSS 规则；排序/隐藏只打行 wrapper 的 `order`/`display`（2026-11-29）。
- client 字段（`exports["./client"]` + `dsh.client.platform/immediately`）在阶段 2 结尾加，host 半区零改动（2026-11-29）。
- **拖拽排序不生效（v1 明确取舍，方案 A）**：插件用 CSS `order` 控制显示顺序，DSH 原生拖拽只改 `workspace.sessionIds`，两者冲突；排序统一走「…」菜单的同级上移/下移（2026-11-29 用户确认 A）。
- locale 元数据（`locale/en.json`、`locale/zh.json`）与 README 在阶段 3/4 补；未复用第三方代码，无第三方许可义务（2026-11-29）。

## 待确认

- client 侧是否有公开的「session 运行状态」源（v1.3.1 的运行状态点 / 折叠上浮依赖它；拿不到就只做静态扇出数）；
- v1.4.0「手动指定父级」的 `state.mounts` 与 v1.2 `state.detached` 的优先级与交互（建议 mounts 覆盖 detached）；
- 是否把 `displayParents` / `computePlan` 抽成 `lib/display-tree.js` 以便单测（v1.5.0 工程化项，抽的话需避免 client 与测试两份实现漂移）。

## 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-11-29 | v1 | 初版方案；连接线剔除、折叠默认展开并记忆、同级默认创建时间。 |
| 2026-11-29 | v1.1 | 按 DSH 0.2.2-rc.5 源码核对修订：新增「已核对的 DSH 契约」；冷会话改为 `sessionQuery.observeSession` 且不直读日志（zstd 多帧）；N 改为直接取 `inheritedEventCount`；接口改为 `connection.fetch.register` + `/api/session-lineage`；state 改到 `$DSH_HOME/storages/session-lineage/`；推断排除 subagent；缓存改为按 sessionId 的前缀指纹；阶段 1 不加 client 字段；补文件拆分与重载方式。 |
| 2026-11-29 | v1.2 | 阶段 1（Host）实现并验收通过：回填阶段 0/1 实测结论（22 成员首次 785ms、五分支 N 与父子关系、重载方式、401 认证、state 全套 IO 验收）；状态改为阶段 2 待开始。 |
| 2026-11-29 | v1.3 | 阶段 2 契约调研完成：新增阶段 2 实现方案（自写 ~350–450 行 client、官方菜单/插槽与 DOM 钩子、渲染算法、5 步顺序、风险）；回填 R0.3（fork-tree 属改造档、数据源对普通分叉为 null、不搬代码）与 R0.4（侧栏 DOM 事实契约）；更新可复用、风险、工作量、已确认。 |
| 2026-11-29 | v1.4 | 阶段 2（Client）实现并验收：排序/缩进/折叠/同级菜单/state 持久化/静默降级全部落地（`lib/client.js`），并清掉临时诊断；确认拖拽排序为 v1 非目标（方案 A）；补 locale 元数据与 README；状态改为阶段 3/4 收尾。 |
| 2026-11-29 | v1.5 | 按用户要求补层级区分（C/D/E）：折叠按钮增大/主题色、悬停祖先链高亮、每层淡导轨（替代原「不做连接线」决定）；同步更新 v1 范围与已确认；样式改动已验收。 |
| 2026-11-29 | v1.6 | 卸载还原验收通过（停用后侧栏完全原生、重新启用后树恢复）；清理调研产物；文档补 v1 交付验收结论，v1 交付完成。 |
| 2026-11-29 | v1.7 | 两项补充验收通过：三种分叉入口自动归位；跨工作区移动三场景（只移子 / 父子同移 / 只移父）谱系按新成员重算。总验收清单全部勾选（仅 20261104 界面未单独目视，数据层已核对）。 |
| 2026-12-01 | v1.8 | 回填 v1.0.2–v1.2.0 交付记录；发布链路（Trusted Publisher + 自动 Release）与市场收录（awesome PR #20019 合并）；竞品对标结论与 v1.3–v1.5 排期；更新插件关系/待确认。 |
