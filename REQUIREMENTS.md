# dsh-session-lineage 需求文档（按阶段）

- 版本：v1.8（2026-12-01 回填 v1.0.2–v1.2.0 交付、发布链路与市场收录）
- 关联方案：`PLAN.md`（总体方案，本文件只拆阶段与验收）；路线排期见 `docs/ROADMAP.md`
- 状态：**v1.0.1–v1.2.0 已交付并发布；awesome-dsh-plugin 收录已合并（PR #20019）**；后续 v1.3–v1.5 见 8.6 与 ROADMAP
- v1.8 修订：新增阶段 5（v1.0.2–v1.2.0 交付记录）与阶段 6（v1.3–v1.5 排期）；总验收清单补 v1.1/v1.2/发布链路/市场收录；风险补发布与竞品；状态更新。
- v1.7 修订：两项补充验收通过——①三种分叉入口（含 Ctrl+Alt+F）自动归位；②「移动到工作区」三场景（只移子 / 父子同移 / 只移父）谱系按新成员重算。总验收清单全部勾选（仅 `计安_20261104` 界面未单独目视，数据层已核对）。
- v1.6 修订：阶段 3 R3.3/R3.4 验收（卸载还原：停用后侧栏完全原生、重新启用后树恢复）；调研产物清理；补交付验收结论。
- v1.5 修订：按用户要求补层级区分（C/D/E）：折叠按钮增强、悬停祖先链高亮、每层淡导轨；修复同级按钮占位导致的不对齐。
- v1.4 修订：阶段 2 全部实现并验收（排序/缩进/折叠/同级菜单/state 持久化/静默降级；临时诊断已清理）；确认拖拽排序为 v1 非目标（方案 A）。
- v1.3 修订：回填 R0.3/R0.4；阶段 2 细化为可直接实现的设计。
- v1.2 回填：阶段 0 实测结论；R1.1–R1.8 全部通过。
- v1.1 修订要点：冷会话改 `observeSession`；N 直接取 `inheritedEventCount`；接口改 `connection.fetch.register`；state 改 `$DSH_HOME/storages/session-lineage/`；推断排除 subagent；按 sessionId 缓存前缀指纹。

## 1. 背景与目标

DSH 原生分叉不记录父会话，侧栏会话平铺。本插件在**只改显示**的前提下，让同一工作区内的会话按分叉父子关系排序、缩进、可折叠。

目标：
- 自动推断父级（日志继承前缀反推，入口无关：原生分叉 / dsh-synapse 分支 / Ctrl+Alt+F）；
- 同一父下的子会话默认按创建时间排序，可手动上移/下移；
- 折叠/展开子树，默认展开，状态记住；
- 不写会话数据、不搬会话、不改工作区归属。

非目标（v1）：文件夹分组、跨工作区父子线、拖拽排序、悬停高亮、连接线、自动改名、自动搬会话。

## 2. 术语

| 术语 | 含义 |
|---|---|
| 谱系 | 会话的父子关系（父会话 → 子会话） |
| 继承前缀 | 分叉子会话日志开头复制的父会话事件段，长度记为 N（= 会话的 `inheritedEventCount`） |
| 行 | 侧栏中的一个会话条目，DOM 键 `data-row-key="session:<id>"` |
| 工作区节 | 侧栏中的一个工作区分组，DOM 键 `data-row-key="workspace:<id>"` |

## 3. 阶段总览

| 阶段 | 目标 | 主要交付物 |
|---|---|---|
| 阶段 0 | 预研与验证（动手前，随阶段 1 前两步合并执行） | 实测结论回填本文件与 `PLAN.md` |
| 阶段 1 | Host：谱系推断与接口 | `lib/index.js`、`lib/trail.js`、`lib/lineage.js`、`lib/state-store.js` 可运行 |
| 阶段 2 | Client：侧栏渲染 | `lib/client.js` 可运行 + `package.json` client 字段 |
| 阶段 3 | 打包、安装、联调 | 可安装的 bundle（联调 + 共存 + 卸载验证） |
| 阶段 4 | 文档与收尾 | `README.md`、卸载验证 |
| 阶段 5 | 后续交付（v1.0.2–v1.2.0，已完成） | 优化 / 体验 / 层级编号 / 发布链路 / 手动显示树；见 8.5 |
| 阶段 6 | 后续排期（v1.3–v1.5，未开始） | 血缘正确性、视觉与状态、手动父级、大日志工程化；见 8.6 |

阶段 0 不通过时，先更新 `PLAN.md` 再进入阶段 1。

## 4. 阶段 0：预研与验证（不写正式功能）

> R0.1 / R0.2 的结论已由源码核对确定（见 `PLAN.md`「已核对的 DSH 契约」），剩下的只是运行时确认；与阶段 1 前两步合并执行，结论直接回填本文件与 `PLAN.md`。**不单独建 `VERIFY.md`。**

**R0.1 冷会话事件读取**
- 确认 `ctx.sessionQuery.observeSession(id, { projectionMode: 'none' })` 在真实工作区可用，返回 `{ header, inheritedEventCount, events, [Symbol.dispose] }`；
- 记录一个真实工作区首次全量读取的耗时与内存；确认读完 `dispose` 后不泄漏（该服务冷观察 LRU 容量 5）；
- 结论：不直读会话日志（`session.v4.jsonl.zstd` 多帧拼接，Node 自带 zstd 只解第一帧）。

**R0.2 继承长度 N 与标记位置**
- 确认 N = 会话的 `inheritedEventCount`（服务直接给，无需从 `session/end-seed` 推导）；
- 用五分支核对：N 分别为 180 / 208 / 205 / 324 / 324，且每个子会话 `events[N]?.type === 'session/end-seed' && data.inherited === true`。

**R0.3 fork-tree 客户端复用评估（2026-11-29 已完成）**
- `dsh-session-fork-tree@0.9.34`（MIT，`Copyright (c) 2026 DSH Jack`）客户端可复用但属**改造档**（≈700–850 行、1.5–2 人日，需保留版权声明）；
- 其数据源 `SessionSummary.parentSessionId` 在普通分叉上为空（探针实测：全库 439 个会话里 200 个有父级、全部 `origin=subagent`；计安五分支全为 `null`）→ 它解决不了普通分叉的缩进；
- 结论：**不搬代码**，用官方新钩子自写，只借鉴其踩坑结论（wrapper 才是 flex item、按钮 `stopPropagation`、按容器观察、React 重渲染后重挂按钮）。

**R0.4 侧栏 DOM 与工作区 id 读取（2026-11-29 已完成）**
- `[data-row-key="workspace:<id>"]` / `session:<id>` / `overflow:<key>` 是官方 React row key 的事实契约（另有 `role="tree"` / `role="group"` / 行 `aria-expanded`）；
- 会话行被 HoverCard `<span>` 包裹 → `order`/隐藏必须打 wrapper；工作区 section = 头行 wrapper 的父级；section 直接子元素需逐个设 `order`（漏设会错乱）；
- 官方缩进变量 `--dsh-workspace-indent` 存在，但阶段 2 用自有 `--dsl-indent` 避免与嵌套工作区冲突；
- 每工作区默认只渲染 5 行（其余在"显示更多"后、不在 DOM）。

**阶段 0 验收**
- R0.1 / R0.2 的实测数据（五分支 N + 首次加载耗时）回填本文件与 `PLAN.md`；**已于 2026-11-29 完成**（结论见 `PLAN.md`「阶段 0 / 1 实测结论」：22 成员首次全量 785ms、二次 0ms；五分支 N=180/208/205/324/324 与父级全部一致）；
- R0.3 / R0.4 结论已回填（见上）→ 阶段 2 方案定稿；
- 任何一项与 PLAN 冲突 → 先改 PLAN 再继续（无冲突）。

## 5. 阶段 1：Host（谱系推断与接口）

### 5.1 文件拆分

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

### 5.2 实现顺序（每步可独立验证）

1. 骨架：`package.json` + `cordis.patch.yml` + 空 `apply`（一个返回 `{ok:true}` 的 GET 路由）；本地安装，确认 host 重载方式（停用/启用 bundle 或重启 DSH）。
2. 数据层：加 `debug=1`，对 `计安_20261104` 打印每个成员的 `{id, isSeeded, origin, parentId, n, eventCount}`，核对五分支（= 阶段 0 R0.1/R0.2 验收）。
3. R1.2 成员清单。
4. R1.3 / R1.4 读取 + 前缀指纹。
5. R1.5 父级推断（纯函数 + `node --test` 单测）。
6. R1.7 接口。
7. R1.8 state 读写。
8. R1.6 增量与降级。

**R1.1 打包骨架**
- `package.json`：name/type/main/`exports`（只声明 `"."`、`"./package.json"`）/`dsh.engines.dsh`/`dsh.bundle.patch`；
- **阶段 1 不加** `exports["./client"]` 与 `dsh.client.platform: "web"`（DSH 会去找不存在的 `lib/client.js`；阶段 2 再加）；
- `cordis.patch.yml` 只插 host 入口；
- 验收：DSH 加载后 host 插件无报错；确认停用/启用本 bundle 能重载 host 代码改动。

**R1.2 工作区会话清单**
- `ctx.workspaceRegistry.get(workspaceId)?.sessionIds`（同步、数组顺序即显示顺序）；
- 未知 workspaceId 返回空结果，不抛错；
- 不用 `$DSH_HOME/sessions/<工作区目录>` 扫目录（目录里混着非成员会话）；归档/置顶差异留给 client 显示层处理。

**R1.3 事件读取**
- live 会话：`ctx.sessions.get(id)` → `header` / `inheritedEventCount` / `snapshotEvents()`；
- 冷会话：`await ctx.sessionQuery.observeSession(id, { projectionMode: 'none' })` → `header` / `inheritedEventCount` / `events`，用完 `obs[Symbol.dispose]()`；
- 不直读会话日志；官方没有「只读前 N 个事件」的 API（只有 `readEvent` 单点前后窗口），所以冷会话整篇加载一次，插件只保留前 N 个事件的累计哈希；
- 验收：五个现有分支都能取到前缀；读取失败 → 记日志 + 该会话按根处理，不影响其它会话。

**R1.4 继承长度 N**
- 直接使用 `inheritedEventCount`；自检 `events[N]?.type === 'session/end-seed' && events[N].data.inherited === true`；
- 验收：五个分支的 N 与已知值一致（180/208/205/324/324）。

**R1.5 父级推断规则**
- 条件：`isSeeded` 且 N>0，且无 `parentSession`、`origin !== 'subagent'`；
- 候选：同工作区、非 subagent、`createdAt` 早于子、候选自身 N < 子 N、候选事件数 ≥ 子 N、前 N 个事件规范化 JSON 完全一致；
- 唯一 → 父级；多个取候选自身 N 最大者；仍歧义 → 不缩进；父不在同工作区 → 按根；
- 验收：五个分支结果与已知父子关系一致；人为构造的歧义样例返回“无父级”。

**R1.6 缓存与增量**
- 缓存键：`sessionId`（前缀与 N 在会话创建后不可变）；缓存值：`header` + N + 前缀累计哈希（最多 8192 事件，超出记日志并按根）；
- live 会话只按事件数增量补哈希（不按“更新时间”失效）；
- 新会话：请求时补齐即可（live 补算很便宜）；`session/created` / `session/disposed` 只做失效/预热；
- 验收：重复请求不重复读会话（计次验证）；新分支数秒内可查。

**R1.7 谱系接口**
- `GET /api/session-lineage?workspaceId=<id>` → `{ workspaceId, generatedAt, sessions: [{ id, parentId, createdAt }] }`；
- `debug=1` 时附带 `n / isSeeded / origin / eventCount`；
- 注册：`ctx.connection.fetch.register({ path: '/api/session-lineage', methods: ['GET'], requestBody: 'buffered', fetch })`；认证由 DSH 以 owner-only 方式自动处理；
- 错误返回空表（200）而不是 500；
- 验收：未认证请求被拒（401/403）；未知 workspaceId 返回空表；`debug=1` 输出与已知父子关系一致。

**R1.8 状态存储**
- `$DSH_HOME/storages/session-lineage/state.json`：`{ version, order: {parentId:[childIds]}, collapsed: [sessionIds] }`；
- `GET/POST /api/session-lineage.state`（同 `connection.fetch.register`，同样自动认证）；
- 原子写 + `.bak` + 写入串行化 + 大小上限 + 结构校验；失效 id 由 client 忽略；
- 验收：写入后可读回；并发写不交错；损坏文件回默认值且不崩。

**阶段 1 验收结果（2026-11-29，已完成）**
- R1.1 打包骨架：`install_bundle` 链接安装到 desktop profile，`application: applied`、无 warnings；重载用 `set_bundle` 停用→启用即可，无需重启 DSH。
- R1.2 工作区会话清单：`计安_20261104` 返回 22 个注册表成员（磁盘同目录另有 24 个非成员会话，已排除）。
- R1.3 / R1.4 事件读取与 N：`observeSession` 冷读可用、用完释放；五分支 N = 180/208/205/324/324，`events[N]` 均为 inherited 的 `session/end-seed`。
- R1.5 父级推断：讲解 →（AES流程 180、ECB 208），AES流程 →（CBC 205、CTR 324、GCM 324），与文档记录一致；同工作区其余 fork 也全部成树、无歧义。
- R1.6 缓存与增量：22 成员首次全量 785ms，同一请求内第二次 0ms 且结果一致（命中缓存）。
- R1.7 谱系接口：未认证请求 `GET /api/session-lineage`、`GET /api/session-lineage.state` 均 401；`debug=1` 的输出与 R1.5 结论一致。**正向（带 cookie）响应的浏览器验证留到阶段 2 联调。**
- R1.8 状态存储：写入→读回、`.bak` 轮转、20 并发写串行且文件合法、主文件损坏回退 `.bak`、主备都坏回默认、超过 256KiB 拒绝，全部通过。
- 单元测试：`node --test test/lineage.test.mjs`，11 项全过。

## 6. 阶段 2：Client（侧栏渲染）

> 实现前提（2026-11-29 契约调研）：自写 `lib/client.js`（≈350–450 行），不搬 fork-tree 代码；不改 host 半区。

### 6.1 文件与打包

- `lib/client.js`：`window.__ModuleLoader__.load({ id: 'dsh-session-lineage', factory(require) {...} })`，factory 返回 `{ inject: ['slots'], apply(ctx) }`；
- 只 `require('react')`（平台种子；如果走纯 DOM 菜单则不需要 React）；
- 阶段 2 结尾在 `package.json` 补 `exports["./client"]` 与 `dsh.client: { platform: 'web', immediately: true }`（两者必须同时加，否则 DSH 激活报错）；
- 开发期改 `lib/client.js` 走 HMR（存盘即热替换），不用重启 DSH。

### 6.2 实现顺序（每步可独立验证）

1. **骨架 + 真实接口**：client 字段、`window.__ModuleLoader__` 入口、同源 `fetch` 拉谱系（先 `console.info` 输出）→ 顺带验证阶段 1 遗留的 `/api` 正向响应。
2. **排序 + 缩进**（只读）：计安_20261104 侧栏出现自动缩进。
3. **折叠**：按钮、默认展开、只隐藏、state 持久化。
4. **同级上移/下移菜单** + `state.json` 持久化。
5. **静默降级 + 卸载还原 + 边界**（"显示更多"/树模式/搜索视图）。

**R2.1 行与工作区识别**
- 列表根 `[role="tree"]`；工作区 section = 头行 wrapper 的父级；
- 会话行 `[data-row-key="session:<id>"]`，并按「行的祖先 section 是否就是本 section」过滤（树模式下嵌套工作区的行不串组）；
- 工作区 id 从 section 内 `[data-row-key^="workspace:"]` 取（空 id 的未分组桶跳过）；
- 行/隐藏/排序都作用在行的 **wrapper**（行被 HoverCard `<span>` 包裹），不是行本身；
- 验收：「按工作区」「工作区树」两种视图都能定位；找不到结构时跳过不报错。

**R2.2 谱系拉取与刷新**
- 同源 `fetch('/api/session-lineage?workspaceId=…', { credentials: 'same-origin' })`（自动带 Cookie，不用 `connection.rpc`）；按工作区缓存；
- DOM 出现缓存中没有的 sessionId（新分叉）→ 防抖 500ms 重拉；
- `MutationObserver` 观察 `[role="tree"]`（拿不到退 `body`）`childList+subtree`，150ms 防抖 + `applying` 重入保护；section 被 React 整段替换时重建并回滚旧样式；
- 拉取失败不改变现有显示，只 console.warn；
- 验收：新建分支后数秒内出现在正确位置；接口失败时页面保持原样。

**R2.3 排序**
- 兄弟排序优先级：`state.order`（根组用哨兵键 `'root'`）→ `createdAt` 升序 → 原生 DOM 顺序；
- 子树连续（先序 DFS 压平成 `[row, depth]`）；
- 只写 section 直接子元素 wrapper 的 `style.order`：头行 `0`、嵌套 `role=group` 容器 `1`、会话行 `10+i`、`overflow:` 行 `100000`；**不搬 DOM、不删行**；
- 只处理已挂载行（每工作区默认 5 行，其余在"显示更多"后；用户展开后由 observer 补应用）；
- 验收：父行在前、子树连续；原生行顺序（刷新/disable 后）不变。

**R2.4 缩进与层级区分**
- 行上写自有变量 `--dsl-indent = depth × 14px`，配一条 CSS 规则加 `padding-inline-start`；
- **每层一条淡导轨**（CSS 背景渐变画在缩进槽里，不新增 DOM；x 偏移跟随官方行内边距）；
- **悬停祖先链高亮**：鼠标在子会话行上时给它的祖先行加 `dsl-ancestor` 主题淡蓝底，移开消失；
- 折叠按钮 16px / 主题次级色；无子分支的行用同宽不可见占位块，保证同级文字对齐；
- 验收：层级一眼可见；行点击、菜单、快捷键、拖拽行为不变。

**R2.5 折叠**
- 有子分支的行插 `▸/▾` 按钮（插在行内、不放进标题 span；`stopPropagation` 掉 click/dblclick/keydown；每轮 re-ensure 恢复，`data-dsl-toggle` 防重复）；
- 默认**全部展开**；`state.collapsed` 命中的节点把**所有后代 wrapper** 加 `data-dsl-hidden`（`display:none`），只隐藏已挂载行；
- 状态写 `state.json`（300ms 防抖 POST），刷新后恢复；
- 验收：折叠/展开正确；刷新保持；搜索仍能命中被折叠会话；点击按钮不打开会话。

**R2.6 同级手动排序**
- 用 `ctx.contextMenus.register({ target: 'session', order })` 注册「同级上移 / 同级下移」两项（同一 target 同时出现在会话「…」菜单与右键菜单；不用 legacy 插槽、不写 React 组件）；
- `resolve` 按当前兄弟序列算 disabled（首/尾置灰；无同父兄弟不显示）；
- 移动 = 交换 `state.order` 中相邻位置 → 本地立即重应用 → 防抖保存；
- 验收：上移/下移生效并持久化；不影响 DSH 原生排序（`workspace.sessionIds` 不被改）。

**R2.7 静默降级**
- DOM 结构不符、行拿不到、接口失败、`contextMenus` 不可用 → 不动作，console.warn，不破坏原生 UI；
- 禁用/卸载 → `ctx.effect` 统一还原：删 `<style>`、断 observer、清定时器、复原所有行内 `order`/`--dsl-indent`/`data-dsl-hidden`、移除按钮；
- 验收：去掉插件后侧栏与原生完全一致（含原生顺序）。

**R2.8 client 打包与开发循环**
- 入口 id 必须等于包名；`dsh.client.platform: 'web'` 与 `exports["./client"]` 同时存在；
- 验收：client 被浏览器加载（console 有插件日志）、改 `lib/client.js` 后 HMR 生效、无样式/监听泄漏。

**阶段 2 验收结果（2026-11-29，已完成）**
- **client 加载与接口正向响应**：client 半区经页面刷新加载成功；同源 `fetch` 拉谱系全部 200，各工作区 `treeSize` 与实际一致（22/18/17/9/…，含折叠分组只返回 0 行的预期情况）。
- **排序 + 缩进**：当前工作区实测 5 行（3 根 + 2 个 depth=1 子会话），`order` 10–14 连续、子树紧跟父级；计安_20261111 实测 17 行、深度最多 3 层，截图确认缩进正常。
- **折叠**：`▾/▸` 按钮插在有子分支的行；点击可收起/展开；状态写入 `state.json` 的 `collapsed`，HMR/重载后仍按状态隐藏。
- **同级手动排序**：「…」/右键菜单出现「同级上移 / 同级下移」；实际点击后 `state.json` 写入 `order.root`（以及子会话组），刷新后保持；首尾禁用由 `resolve` 计算。
- **state 持久化**：`$DSH_HOME/storages/session-lineage/state.json` 正常写入 `order` + `collapsed`；并发/损坏/上限等 IO 行为阶段 1 已验收。
- **拖拽**：确认 DSH 原生拖拽只改 `workspace.sessionIds`，被插件 `order` 覆盖 → **v1 明确不支持拖拽排序（方案 A）**，排序走菜单；README 已写明。
- **临时诊断清理**：host 的 dev 报告路由、client 的报告/菜单探针代码与 `_dev_*.json` 全部删除，重载后无残留；单测 11/11 仍通过。
- **层级区分（2026-11-29 追加 C/D/E）**：折叠按钮增大 + 主题色、悬停祖先链高亮、每层淡导轨均已实现；同级无子分支的行用占位块对齐（修复过"有的有图案有的没有导致不在一列"）。

## 7. 阶段 3：打包、安装与联调

**R3.1 bundle 结构**（已完成）
- `dsh.bundle.patch`、`engines.dsh >=0.2.2-rc.1 <0.3.0`；client 字段（`exports["./client"]` + `dsh.client.platform/immediately`）阶段 2 已补；locale 元数据（`locale/en.json`、`locale/zh.json`）与 `exports["./locale/*.json"]` 阶段 4 已补；
- client 入口 `window.__ModuleLoader__.load({ id: 包名 })`，id 等于包名；
- 验收：已被 DSH 插件管理器识别并加载（安装时 `application: applied`、无 warnings）。

**R3.2 本地安装**（已完成）
- 通过 `install_bundle` 链接安装到 desktop profile；刷新页面生效（host 改动停用/启用 bundle，client 改走 HMR）；
- 验收：安装后行缩进生效、菜单出现。

**R3.3 与现有插件共存**（已完成，菜单共存目视通过）
- `dsh-session-relocate` 的「移动到」、`@michengai/dsh-archive-manager` 的「移动到工作区」照常可用，与我方菜单共存；
- `dsh-session-groups` 保持停用（避免同时用 CSS order 重排）；
- `dsh-session-fork-tree` 不安装；
- 验收：会话菜单中原生项（固定/重命名/分叉/归档）与我方两项共存；移动后谱系按新工作区重算（数据层按 workspaceRegistry 成员重算，属机制保证）。

**R3.4 卸载验证**（已完成）
- 停用 bundle 后侧栏完全恢复原生：无缩进、无导轨、无折叠按钮、无祖先高亮、菜单无插件项，顺序回到原生；
- 重新启用后树恢复，`state.json` 中 `order`/`collapsed` 完好；
- 验收：卸载后刷新与原生一致（2026-11-29 用户目视确认）。

## 8. 阶段 4：文档与收尾

- **R4.1** `README.md`（已完成）：功能、安装、使用、卸载、已知限制、实现摘要；
- **R4.2** 配置开关（已完成）：默认开启；在 **Plugins** 页停用本 bundle 即关闭（插件行即开关，无需额外 Config）；
- **R4.3** 已知限制（已完成）：依赖侧栏 DOM 与 `sessionQuery` 接口、首次推断耗时、歧义不缩进、不处理跨工作区、显示层级不区分“从第几轮分叉”、`origin==='subagent'` 会话不参与推断、前缀超过 8192 事件的会话按根处理、每工作区默认只渲染 5 行（只处理已挂载行）、只支持「按工作区 / 工作区树」视图、**拖拽排序不生效（v1 非目标）**；
- **R4.4** 许可（已完成）：阶段 2 自写 client、未复用第三方代码，无声明要求。

## 8.5 阶段 5：后续交付记录（v1.0.2–v1.2.0，已完成）

这些版本在 v1 交付后按用户反馈迭代，均已发布到 npm 与 GitHub Release。

- **R5.1 v1.0.2 纯优化（已完成）**：侧栏收起/展开重建修复（observer 改挂 `document.body` + 侧栏相关性过滤）；删除/归档/移走父会话后的陈旧缓存刷新（移除行触发重拉 + 可见性兜底）；host 指纹复用（live 会话只更新计数）；菜单/aria 中英文案；样式写入 diff；state 修剪已删除会话。
- **R5.2 v1.0.3 体验项（已完成）**：菜单「移到最前 / 移到最后」；「打开父会话」（`ctx.uiWorkspace.openSession`，服务不可用时隐藏）；英文 README；host 指纹磁盘缓存（`fingerprints.json`，缓存过期按需重读，上限 8/请求）；CI 与 Trusted Publisher 发布 workflow。
- **R5.3 v1.1.0 层级编号（已完成）**：每行显示 `1.` / `3.1` / `3.1.1`（根级也编号）；随同级上移/下移、移到最前/最后实时重排；菜单「显示层级编号 / 隐藏层级编号」（默认显示，`state.display.numbers`）；移除 v1.0.3 的子分支数量徽标（折叠按钮恢复纯箭头）。
- **R5.4 v1.1.2 发布链路（已完成）**：npm Trusted Publisher（GitHub Actions + OIDC，无需长期 token）验证通过；推 tag 自动测试 → npm 发布（provenance）→ 自动建 GitHub Release 并上传 tarball；后续版本沿用。
- **R5.5 v1.2.0 手动显示树（已完成）**：会话菜单「与父级并列显示 / 恢复为子会话」；`state.detached` 记录显示层提升；提升后子树整体上移一级（`1.1.1` → `1.2`，子为 `1.2.1`），编号/排序/悬停祖先链按显示树重算；状态修剪清理无效 id。
- **R5.6 市场收录（已完成，2026-11-30 合并）**：awesome-dsh-plugin PR #20019 由维护者 `fkysly` 合并（merge commit `5a86a8f`）；条目 `data/plugins/yangt16__dsh-session-lineage.yml`（`category: session`，tarball 指向 v1.2.0）；`awesome-dsh-plugin.com/plugins.json` 已包含本插件。

**阶段 5 验收**：各版本 tag 后 GitHub Actions 全绿、npm 与 GitHub Release 的 tarball 均可下载；v1.2 手动显示树经用户真机确认。

## 8.6 阶段 6：后续排期（v1.3–v1.5，未开始）

详细内容、来源与估算见 `docs/ROADMAP.md`「排期（对标竞品后的路线）」，需求要点：

- **R6.1 v1.3.0 血缘正确性**：`parentSession` header + 继承前缀**双路径兜底**（覆盖老 DSH 建的 fork、前缀超过 8192 事件的会话）；fork 子代 vs handoff 种子判定（末位 `session/end-seed` 带 `inherited:true` 才算 fork）；排序模式切换（创建时间 / 最近更新）；README 补「DSH 版本 × 能力」矩阵。
- **R6.2 v1.3.1 视觉与状态**：圆角肘形连接线；父行扇出徽标 / 运行状态点（先调研 client 状态源，拿不到只做静态扇出数）；折叠父行的后代状态上浮。
- **R6.3 v1.4.0 手动指定父级**：`state.mounts`（任意父级挂载 / 根）与 v1.2 `state.detached` 的优先级与交互；菜单「定位 / 跳到最近活动轮次」。
- **R6.4 v1.5.0 大日志与工程化**：冷会话增量扫描（stat + 只解新增事件）；client 纯函数抽取 + 单测/压测（树构造、`displayParents`、编号）；冲突/共存矩阵文档化。

阶段 6 每个版本沿用现有发布链路（tag → Actions → npm OIDC → Release），并更新 CHANGELOG、README 与市场条目 tarball。
## 9. 总验收清单

- [x] 计安_20261104 五分支父子关系与 N 经接口/日志核对一致（180/208/205/324/324）；同一渲染机制在 `计安_20261111` 等 17 行、3 层工作区目视通过（20261104 界面未单独目视）；
- [x] 未知 workspaceId 返回空表；未认证请求被拒（401/403）；
- [x] 同级排序：默认创建时间；菜单上移/下移后写 `state.json` 并刷新保持；首尾禁用；新建分支默认末尾；
- [x] 折叠/展开正确；刷新后折叠状态恢复；只隐藏不删；
- [x] 无父级/歧义时不缩进、不报错（单测覆盖）；
- [x] 停用插件后侧栏与原生完全一致（含原生顺序，2026-11-29 目视确认）；重新启用后树恢复；
- [x] 层级区分：每层淡导轨、悬停祖先链高亮、折叠按钮增强（2026-11-29 追加并目视通过）；
- [x] 会话「…」/右键菜单中原生项与我方「同级上移/下移」共存；
- [x] 日常使用中会话打开、搜索、归档、工作区树未受影响（未做单独系统化回归测试）；
- [x] 三种入口（工具栏分叉 / dsh-synapse 分支 / Ctrl+Alt+F）各建测试分支逐一验证——机制上与入口无关（只看继承前缀）；实测 Ctrl+Alt+F 分叉（`测试对话功能 (2)(3)(4)`）自动归位（2026-11-29 用户确认）；
- [x] 「移动到」「移动到工作区」后谱系按新工作区重算——三场景实测通过：只移子会话 → 在新工作区按根显示；父子都移到同一新工作区 → 父为根、子自动恢复缩进；只移父 → 留在原工作区的子变根、不报错（2026-11-29 用户确认）。
- [x] v1.0.2 优化项（侧栏重建修复、陈旧缓存刷新、指纹复用、i18n、样式 diff、state 修剪）已发布并验证；
- [x] v1.0.3 体验项（移到最前/最后、打开父会话、英文 README、指纹磁盘缓存、CI/自动发布）已发布；
- [x] v1.1.0 层级编号：默认显示、菜单开关、随排序实时重排、移除数量徽标（用户真机确认）；
- [x] v1.1.2 发布链路：npm Trusted Publisher（OIDC）与 tag 自动建 Release/tarball 实测通过；
- [x] v1.2.0 手动显示树：与父级并列/恢复、子树跟随、编号/排序/悬停联动、`state.detached` 持久化（用户真机确认）；
- [x] 市场收录：awesome-dsh-plugin PR #20019 已合并（merge `5a86a8f`），官方目录 `plugins.json` 已包含本插件。

## 10. 风险与依赖

- 依赖非公开契约：侧栏行 `data-row-key`（含 HoverCard wrapper 结构）、`sessionQuery.observeSession`（含 dispose 租约）、`connection.fetch.register`、`workspaceRegistry.sessionIds`；DSH 升级可能失效（静默降级）。
- 侧栏 DOM 是事实契约而非承诺 API：每工作区默认只渲染 5 行（其余在"显示更多"后、不在 DOM）、section 直接子元素必须逐个设 `order`（漏设会错乱）、行被 wrapper 包裹 → 只处理已挂载行，找不到结构就跳过并 warn。
- 菜单/插槽契约：`sidebar.workspaces.session.menu.item` 属 legacy（未来可能移除），当前推荐 `ctx.contextMenus.register({ target:'session' })`；阶段 2 用后者，降级时不出菜单项即可。
- 不再依赖 `session/end-seed` 语义（继承长度由 `inheritedEventCount` 直接提供）。
- 不读 dsh-synapse 数据；dsh-synapse 地图自己的重复行问题与本插件无关。
- 与其它重排类插件冲突：session-groups（已停用）、fork-tree（不装，且其数据源对普通分叉为空）。
- client 改走 HMR（存盘即热替换）；host 改动仍需停用/启用 bundle 或重启 DSH。
- 性能：每个工作区首次推断要整篇解码该工作区的冷会话（几百毫秒到几秒）；之后命中插件缓存；内存每会话约 32KB（8192 个哈希上限）。
- 发布链路：依赖 npm Trusted Publisher（已 Validated）；npm `latest` 与 tarball 有数分钟传播延迟，以 `dist.tarball` 可下载为准；npmmirror 可 `PUT /sync` 触发同步。
- 竞品与市场：`dsh-session-fork-tree`、`dsh-branch-workspace-folders` 依赖 `parentSession`，新版 DSH 普通 fork 无效（我们的差异化）；侧栏重排/分组类与我们冲突（见 PLAN「与现有插件的关系」）；独立面板类可共存。
- v1.3.1 的运行状态点依赖 client 状态源（未调研前不承诺）；v1.4.0 的 `state.mounts` 与 `state.detached` 优先级待定。
- 推断歧义：不缩进兜底。

## 11. 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-11-29 | v1 草案 | 按 PLAN.md 拆阶段；连接线已剔除；折叠默认展开并记忆；同级默认创建时间 |
| 2026-11-29 | v1.1 | 按 DSH 0.2.2-rc.5 源码核对修订：冷会话改 `sessionQuery.observeSession` 且不直读日志；N 直接取 `inheritedEventCount`（删推导）；接口改 `connection.fetch.register` + `/api/session-lineage`（自动认证）；state 改 `$DSH_HOME/storages/session-lineage/`；推断排除 subagent 与已有 `parentSession` 会话；缓存改为按 sessionId 的前缀指纹；阶段 1 不加 client 字段；新增文件拆分与 8 步实现顺序；阶段 0 不再单独建 VERIFY.md |
| 2026-11-29 | v1.2 | 阶段 1 实现完成并验收：状态改为「阶段 0/1 已完成、阶段 2 待开始」；回填阶段 1 验收结果（骨架/成员/读取/N/推断/缓存/接口认证/state IO/单测）；`/api` 正向响应留到阶段 2 浏览器联调 |
| 2026-11-29 | v1.3 | 阶段 2 契约调研完成并定稿：R0.3（fork-tree 改造档、数据源对普通分叉为空、不搬代码）与 R0.4（侧栏 DOM 事实契约、wrapper、缩进变量）回填；阶段 2 细化为可直接实现的设计（自写 client ~350–450 行、contextMenus 菜单、折叠 DOM 注入、5 步顺序、R2.1–R2.8）；阶段 3 简化为联调/共存/卸载；风险补 DOM 与菜单契约 |
| 2026-11-29 | v1.4 | 阶段 2 实现并验收：排序/缩进/折叠/同级菜单/state 持久化/静默降级全部落地，临时诊断清理；拖拽排序确定为 v1 非目标（方案 A，原生拖拽不改变显示顺序）；阶段 3 R3.1/R3.2 完成、R3.3/R3.4 待目视；阶段 4 文档/locale/README/开关完成 |
| 2026-11-29 | v1.5 | 按用户要求补层级区分（C/D/E）：折叠按钮增强、悬停祖先链高亮、每层淡导轨（推翻原「不做连接线」决定）；修复同级"有无按钮"导致的文字不对齐（占位块）；样式改动已验收，进入卸载还原收尾 |
| 2026-11-29 | v1.6 | v1 交付验收：R3.3 共存/R3.4 卸载还原完成（停用后侧栏完全原生、启用后树恢复）；总验收清单勾选并标注未单独复测项（三种入口、移动后重算）；清理调研产物；状态改为 v1 已交付 |
| 2026-11-29 | v1.7 | 两项补充验收通过：三种分叉入口自动归位；跨工作区移动三场景谱系按新成员重算；总验收清单全部勾选（仅 20261104 界面未单独目视，数据层已核对）；v1 开发完成 |
| 2026-12-01 | v1.8 | 新增阶段 5（v1.0.2–v1.2.0 交付记录）与阶段 6（v1.3–v1.5 排期）；总验收清单补 v1.1/v1.2/发布链路/市场收录；风险补发布与竞品；状态更新为 v1.2.0 已发布、市场已收录 |
