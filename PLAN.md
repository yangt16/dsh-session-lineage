# dsh-session-lineage（会话谱系）方案 v1.2

状态：**阶段 1（Host）已落地并验收通过（2026-11-29）**，阶段 2（Client）未开始。
v1.1 = 2026-11-29 按 DSH 0.2.2-rc.5 官方源码核对后修订；v1.2 = 阶段 0/1 实测结论回填。

分阶段需求与验收清单：`REQUIREMENTS.md`。

## 一句话

侧栏里按「分叉父子关系」自动缩进：父级不靠任何插件记录，而是从会话日志的继承前缀反推——**不管从哪个入口分叉**（消息工具栏的分叉、synapse 的分支、Ctrl+Alt+F），都会自动识别。

## 目标 / 非目标

**目标（v1）**
- 同一工作区内：子会话排到父会话下面并缩进；
- 父子关系自动推断，无需手动补图谱、无需指定入口；
- 同一父下的子会话**默认按创建时间排序**，可在会话「…」菜单里**同级上移 / 下移**手动排，顺序持久化；
- 有子分支的会话可以**折叠 / 展开**它的子树（默认全部展开，折叠状态记住；只影响显示，不删会话）；
- 只改显示，不碰会话日志、工作目录、归档状态、工作区归属。

**非目标（v1 不做）**
- 不做文件夹分组（那是 dsh-session-groups 的事）；
- 不做跨工作区父子线 / 跨工作区移动；
- 不做手动拖拽改父级、不做拖拽排序（v1.1 再议，原生拖拽与 DSH 自身重排冲突风险高）；
- 不做悬停祖先高亮、自动改名（后续版本再议）。

## 已核对的 DSH 契约（2026-11-29，0.2.2-rc.5 源码）

实现只依赖下表这些接口；写代码前先看这一节，能省掉 4 段原本要验证的东西。

| 用途 | 核对到的事实 | 结论 |
|---|---|---|
| 工作区成员 | `ctx.workspaceRegistry.get(id)?.sessionIds`（同步、数组顺序即显示顺序；没有 `resolve()`，按路径查叫 `resolveByPath`）；未知 id 返回 `undefined` | 成员集合**只能**用 registry；不要扫 `$DSH_HOME/sessions/<工作区目录>`（目录里混着 mnemon/subagent 等非成员会话，例如计安_20261104 目录 46 个会话里只有 22 个是成员） |
| live 会话 | `ctx.sessions.get(id)` → `{ header, inheritedEventCount, snapshotEvents(from,to) }`；header 含 `createdAt / cwd / isSeeded / origin / parentSession` | live 直接读，零 IO |
| 冷会话 | `ctx.sessionQuery.observeSession(id, { projectionMode: 'none' })` → `{ header, inheritedEventCount, events, [Symbol.dispose] }`；冷会话会**整篇**解码；官方**没有**按 seq 读前缀的 API（只有 `readEvent` 的单点前后窗口）；不 dispose 会 pin 住它容量 5 的 LRU | 冷会话整篇加载一次，插件只留前缀指纹；**不直读日志**（`session.v4.jsonl.zstd` 是多帧拼接，Node 自带 zstd 只解第一帧，已实测） |
| 继承长度 N | `inheritedEventCount` 由服务直接给（DSH 扫描日志时由最后一个 `data.inherited === true` 的 `session/end-seed` 事件推出）；`seedLength` 不是合法的 header 字段 | 直接取 N，**不需要**自己从 end-seed 推导；自检 `events[N]` 是 inherited 标记即可 |
| 父级证据 | 原生分叉（含 synapse 分支，走 `ctx.sessions.fork`）的 meta 只有 `cwd / isSeeded / agentPreset`，**不写 parentSession**；subagent 会话会写 `parentSession` + `origin: 'subagent'`，官方客户端已给这类会话做原生缩进 | 普通分叉必须靠前缀反推；`origin === 'subagent'` 或已有 `parentSession` 的会话**整体排除**（不当子、也不当候选父） |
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
- **不读 synapse 的数据、不依赖任何其它插件**：synapse 换掉、升级、重装都不影响本插件。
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

### Client 数据流（阶段 2）
1. 从 DOM `data-row-key="workspace:<id>"` 拿到工作区 id（session-groups 已验证这个约定）；
2. 同源 `fetch('/api/session-lineage?workspaceId=…')` 拉谱系（`/api` 路由自动带 cookie 认证，无需 RPC 信封）；`MutationObserver` 防抖 + 工作区切换时刷新；
3. 行元素用 `data-row-key="session:<id>"` 定位；
4. 排序优先级：手动顺序（state.json）→ 默认按 `createdAt` → 原生顺序；同一工作区分组内用 CSS `order` 重排，不搬 DOM；
5. 缩进：按深度加 `padding-left`（**不画连接线**）；
6. 会话「…」菜单注册 **「同级上移 / 同级下移」**（官方插槽 `sidebar.workspaces.session.menu.item`）；
7. 折叠：**默认全部展开**；有子分支的行显示 **▸ / ▾** 按钮，点击收起 / 展开全部后代（递归）；状态写 state.json，刷新后恢复；只隐藏显示；
8. 结构认不出（DOM 变化、行拿不到）→ 不动作、只在 Console 警告，不破坏原生 UI。

### 可复用
- 客户端的“排序 + 缩进 + MutationObserver”逻辑，`dsh-session-fork-tree`（MIT）已实现得很完整；阶段 2 第一步先读它的 `client.js`，能改就复用，否则自写（工作量 +）。**连线不复用、不启用。**
- 复用则在 LICENSE 里保留其版权声明。

### 实现第一步要验证的点（阶段 0，已随阶段 1 前两步完成，结论见下节）
1. 停用/启用本插件 bundle 能重载 host 改动（先确认重载路径，否则每次改代码都得重启 DSH）；
2. 用 `debug=1` 接口在 `计安_20261104` 工作区实测：讲解 / AES流程(180) / ECB(208) / CBC(205) / CTR(324) / GCM(324)，且每个子会话 `events[N]` 是 inherited 的 `session/end-seed`；
3. 冷会话 `observeSession` 的实际耗时与内存（一个工作区首次全量解码的代价）；
4. `workspaceRegistry.sessionIds` 与侧栏实际显示一致（归档占槽位、置顶前置的差异留给 client 处理）；
5. fork-tree 客户端的复用程度（阶段 2 前）。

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

## 与现有插件的关系

- **dsh-session-groups**：也在同一区域用 CSS `order` 排同一批行 → 两者打架。已决定：**停用 session-groups**（2026-11-29 已停用，分组数据保留、可随时恢复），由 lineage 接管缩进。
- **dsh-session-fork-tree**：同类功能、不同数据源，不建议同时装。
- **synapse**：可以继续用它看地图，但本插件不读它的数据。注意 synapse 自己的地图里可能出现同一会话两行（它按全局 `dshSessionId` 找 thread，会话换工作区后旧 thread 残留），那是 synapse 的同步问题，与本插件无关。

## 兼容与风险

- 依赖四个契约：`connection.fetch.register`（`/api` 路由 + 自动认证）、`sessionQuery.observeSession`（含 dispose 租约）、`workspaceRegistry.sessionIds`、侧栏行的 `data-row-key` 约定；任一变化可能失效（失效时静默不动，不影响会话）。
- 推断成本：每个工作区首次要整篇解码该工作区的冷会话（几百毫秒到几秒，取决于会话数）；之后命中插件缓存。内存约每会话 32KB（8192 个 32 位哈希上限）。
- 歧义（同前缀多候选）、父会话被移动/删除、日志缺失、`events[N]` 不是 inherited 标记 → 该分支不缩进，只记日志。
- 同级顺序是**插件自己的显示顺序**：不改 DSH 原生会话排序、不改 `workspace.sessionIds`；卸载后恢复原生；state.json 里失效的 id 自动忽略。
- 只在「按工作区 / 工作区树」生效；单列表、搜索结果不处理。
- 只处理已挂载（可见）的行；被"显示更多"折叠的会话不重排。
- 不直读会话日志、不依赖 `session/end-seed` 语义（那部分已由 DSH 内建）。

## v1 范围（最小实现）

1. host：前缀反推 + 缓存 + `/api/session-lineage` 接口（含 createdAt）；
2. client：排序 + 缩进；
3. 新分叉自动识别（任何入口，无需手动步骤）；
4. 同级手动排序：菜单「上移 / 下移」+ `state.json`，默认按创建时间；
5. 折叠 / 展开（默认展开，状态持久化；只隐藏显示，不删会话）；
6. 配置开关（profile 里可关闭）。

不包含：连接线、悬停高亮、手动改父级、拖拽排序、跨工作区、改名。

## 工作量估计

- host：约 350 行（`index.js` 装配/路由 + `trail.js` 读取与指纹 + `lineage.js` 推断 + `state-store.js`）；
- client：约 220–320 行（复用 fork-tree 客户端则改动更少；不启用它的连线）；
- 同级排序与 createdAt：client 约 +50–80 行；
- 折叠 / 展开：client 约 +60–100 行；
- 安装联调 + 真机验证；
- 合计约 1–1.5 天（含两轮调整）。

## 验证标准

- 计安_20261104：讲解 → AES流程 → ECB/CBC/CTR/GCM 自动缩进，全程无手动步骤；
- `debug=1` 接口输出与已知五组父子关系、N 完全一致；
- 三种入口（工具栏分叉 / synapse 分支 / Ctrl+Alt+F）各建一个测试分支，都能在数秒内归位；
- 同一父下多支：默认按创建时间；菜单上移/下移后刷新仍保持；新建分支默认排在末尾；
- 有子分支的父行可 ▾/▸ 折叠、展开；折叠只隐藏显示，不影响会话搜索/打开；
- 无父级/歧义时不缩进、不报错；
- 未知 workspaceId → 空表；未认证请求 → 401/403；
- 停用插件后侧栏与原生完全一致（含原生顺序）；
- 不影响会话打开、搜索、归档、工作区树。

**已确认**
- 与 dsh-session-groups 二选一 → 停用 session-groups（已停用；分组数据保留，可随时恢复）。
- 子会话排序：默认按创建时间；支持会话菜单「同级上移 / 下移」，顺序存 state 文件。
- v1 范围：排序 + 缩进 + 折叠；不做连接线、不做悬停高亮（2026-11-29 确认）。
- 折叠：默认展开；折叠状态记住（刷新后恢复），与顺序一起存 state 文件。
- 名字：`dsh-session-lineage` / 中文「会话谱系」（已确认）。
- 歧义处理：多个候选分不清时不猜父级、该行不缩进（2026-11-29 已接受）。
- 阶段 1 只做 host；`dsh.client.platform` 与 `exports["./client"]` 延后到阶段 2/3 再加（2026-11-29）。
- 接口用 `ctx.connection.fetch.register`，路径 `GET /api/session-lineage?workspaceId=`、`GET/POST /api/session-lineage.state`，认证由 DSH 自动处理（2026-11-29）。
- state 文件放 `$DSH_HOME/storages/session-lineage/state.json`（照 `storages/` 惯例，2026-11-29）。
- 不直读会话日志；N 直接取 `inheritedEventCount`，不做 end-seed 推导（2026-11-29）。
- 推断排除 `origin === 'subagent'` 与已有 `parentSession` 的会话（2026-11-29）。
- 缓存按 sessionId 存前缀累计哈希（前缀/N 不可变），不按更新时间失效（2026-11-29）。

## 待确认

无（确认后说「开工」即可开始）。

## 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-11-29 | v1 | 初版方案；连接线剔除、折叠默认展开并记忆、同级默认创建时间。 |
| 2026-11-29 | v1.1 | 按 DSH 0.2.2-rc.5 源码核对修订：新增「已核对的 DSH 契约」；冷会话改为 `sessionQuery.observeSession` 且不直读日志（zstd 多帧）；N 改为直接取 `inheritedEventCount`；接口改为 `connection.fetch.register` + `/api/session-lineage`；state 改到 `$DSH_HOME/storages/session-lineage/`；推断排除 subagent；缓存改为按 sessionId 的前缀指纹；阶段 1 不加 client 字段；补文件拆分与重载方式。 |
| 2026-11-29 | v1.2 | 阶段 1（Host）实现并验收通过：回填阶段 0/1 实测结论（22 成员首次 785ms、五分支 N 与父子关系、重载方式、401 认证、state 全套 IO 验收）；状态改为阶段 2 待开始。 |
