# dsh-session-lineage 需求文档（按阶段）

- 版本：v1.2（2026-11-29 阶段 1 实现并验收后回填）
- 关联方案：`PLAN.md`（总体方案，本文件只拆阶段与验收）
- 状态：**阶段 0 / 阶段 1 已完成（2026-11-29）**；阶段 2 待开始
- v1.2 回填：阶段 0 实测结论（22 成员首次全量 785ms、五分支 N 与父级、重载方式）已记入 `PLAN.md`「阶段 0 / 1 实测结论」；R1.1–R1.8 全部通过，其中 `/api` 正向响应留到阶段 2 用真实浏览器确认。
- v1.1 修订要点：冷会话读事件改 `sessionQuery.observeSession`（不直读日志）；继承长度 N 直接取 `inheritedEventCount`（删掉从 `session/end-seed` 推导）；接口改 `connection.fetch.register` + `/api/session-lineage`（认证由 DSH 自动处理）；state 改到 `$DSH_HOME/storages/session-lineage/`；推断排除 subagent 会话；缓存改为按 sessionId 的前缀指纹；新增阶段 1 文件拆分与实现顺序。

## 1. 背景与目标

DSH 原生分叉不记录父会话，侧栏会话平铺。本插件在**只改显示**的前提下，让同一工作区内的会话按分叉父子关系排序、缩进、可折叠。

目标：
- 自动推断父级（日志继承前缀反推，入口无关：原生分叉 / synapse 分支 / Ctrl+Alt+F）；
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
| 阶段 2 | Client：侧栏渲染 | `lib/client.js` 可运行 |
| 阶段 3 | 打包、安装、联调 | 可安装的 bundle（此时补 client 字段） |
| 阶段 4 | 文档与收尾 | `README.md`、卸载验证 |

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

**R0.3 fork-tree 客户端复用评估**（阶段 2 前）
- 读 `dsh-session-fork-tree` 的 `client.js`，确认排序/缩进/折叠/观察器能否只换数据源复用；连线不启用。

**R0.4 工作区 id 的 DOM 读取**（阶段 2 前）
- 确认 `data-row-key="workspace:<id>"` / `data-row-key="session:<id>"` 在「按工作区」「工作区树」两种视图都稳定。

**阶段 0 验收**
- R0.1 / R0.2 的实测数据（五分支 N + 首次加载耗时）回填本文件与 `PLAN.md`；**已于 2026-11-29 完成**（结论见 `PLAN.md`「阶段 0 / 1 实测结论」：22 成员首次全量 785ms、二次 0ms；五分支 N=180/208/205/324/324 与父级全部一致）；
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

**R2.1 行与工作区识别**
- 通过官方槽位拿行 `sessionId`；`data-row-key="session:<id>"` 定位；
- 从 `data-row-key="workspace:<id>"` 拿工作区 id；
- 验收：在「按工作区」「工作区树」两种视图都能拿到。

**R2.2 谱系拉取与刷新**
- 对可见工作区请求一次谱系：同源 `fetch('/api/session-lineage?workspaceId=…')`（`/api` 路由自动带 cookie 认证，不需要 `connection.rpc` 信封）；
- `MutationObserver` 防抖 + 工作区切换时刷新；
- 拉取失败不改变现有显示；
- 验收：新建分支后数秒内出现在正确位置。

**R2.3 排序**
- 优先级：`state.json` 的手动顺序 → 默认按 `createdAt` → 原生顺序；
- 仅在同一工作区节内用 CSS `order` 重排；子树连续（先序）；
- 验收：父行在前、子树连续；不搬 DOM、不改 DOM 结构。

**R2.4 缩进**
- 按深度加 `padding-left`；**不画连接线**；
- 验收：层级一眼可见；行点击、菜单、快捷键行为不变。

**R2.5 折叠**
- 有子分支的行显示 `▸ / ▾` 按钮；点击递归收起/展开；
- 默认全部展开；折叠状态写 `state.json`，刷新后恢复；
- 只隐藏显示，不删会话、不影响搜索/打开；
- 验收：折叠/展开正确；刷新保持；搜索仍能命中被折叠会话。

**R2.6 同级手动排序**
- 会话「…」菜单注册「同级上移 / 同级下移」（官方插槽 `sidebar.workspaces.session.menu.item`）；
- 仅当存在同父兄弟时可用/显示；首尾禁用；
- 写 `state.json` 后立即刷新；
- 验收：上移/下移生效并持久化；不影响 DSH 原生排序。

**R2.7 静默降级**
- DOM 结构不符、行拿不到、接口失败 → 不动作，Console 警告，不破坏原生 UI；
- 验收：去掉插件后侧栏与原生完全一致。

## 7. 阶段 3：打包、安装与联调

**R3.1 bundle 结构**
- 此时补 `exports["./client"]` 与 `dsh.client.platform: "web"`；`dsh.bundle.patch`、`engines.dsh >=0.2.2-rc.1 <0.3.0`；
- client 入口 `window.__ModuleLoader__.load({ id: 包名 })`，id 必须等于包名；
- 验收：可被 DSH 插件管理器识别并加载。

**R3.2 本地安装**
- 通过 `link:` 或插件管理器安装到 desktop profile；刷新页面生效；
- host 代码改动需停用/启用 bundle 或重启 DSH；
- 验收：安装后菜单出现、行缩进生效。

**R3.3 与现有插件共存**
- `dsh-session-relocate` 的「移动到」、`@michengai/dsh-archive-manager` 的「移动到工作区」照常可用，与我方菜单共存；
- `dsh-session-groups` 保持停用（避免同时用 CSS order 重排）；
- `dsh-session-fork-tree` 不安装；
- 验收：移动后谱系按新工作区重算（留下的子变根；都搬过去则恢复缩进）。

**R3.4 卸载验证**
- 停用/卸载后侧栏恢复原生：无缩进、无折叠按钮、无额外菜单项；`state.json` 不影响 DSH；
- 验收：卸载后刷新，行为与原生一致。

## 8. 阶段 4：文档与收尾

- **R4.1** `README.md`：功能、安装、使用、卸载、已知限制；
- **R4.2** 配置开关：profile 里可关闭（默认开启）；
- **R4.3** 已知限制：依赖侧栏 DOM 与 `sessionQuery` 接口、首次推断耗时、歧义不缩进、不处理跨工作区、显示层级不区分“从第几轮分叉”、`origin==='subagent'` 会话不参与推断、前缀超过 8192 事件的会话按根处理；
- **R4.4** 许可：若复用 fork-tree 客户端代码，保留其 MIT 声明。

## 9. 总验收清单

- [ ] 计安_20261104：讲解 → AES流程 → ECB/CBC/CTR/GCM 自动缩进，无手动步骤；
- [ ] `debug=1` 接口对计安_20261104 输出与已知父子关系、N（180/208/205/324/324）完全一致；
- [ ] 未知 workspaceId 返回空表；未认证请求被拒（401/403）；
- [ ] 三种入口（工具栏分叉 / synapse 分支 / Ctrl+Alt+F）各建测试分支，数秒内归位；
- [ ] 同一父下多支：默认按创建时间；手动上移/下移后刷新保持；新分支默认末尾；
- [ ] 折叠/展开正确；刷新后折叠状态恢复；
- [ ] 无父级/歧义时不缩进、不报错；
- [ ] 停用插件后侧栏与原生完全一致（含原生顺序）；
- [ ] 不影响会话打开、搜索、归档、工作区树；
- [ ] 「移动到」「移动到工作区」与「同级上移/下移」三者共存、互不覆盖。

## 10. 风险与依赖

- 依赖非公开契约：侧栏行 `data-row-key`、`sessionQuery.observeSession`（含 dispose 租约）、`connection.fetch.register`、`workspaceRegistry.sessionIds`；DSH 升级可能失效（静默降级）。
- 不再依赖 `session/end-seed` 语义（继承长度由 `inheritedEventCount` 直接提供）。
- 不读 synapse 数据；synapse 地图自己的重复行问题与本插件无关。
- 与其它重排类插件冲突：session-groups（已停用）、fork-tree（不装）。
- 性能：每个工作区首次推断要整篇解码该工作区的冷会话（几百毫秒到几秒）；之后命中插件缓存；内存每会话约 32KB（8192 个哈希上限）。
- 推断歧义：不缩进兜底。

## 11. 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-11-29 | v1 草案 | 按 PLAN.md 拆阶段；连接线已剔除；折叠默认展开并记忆；同级默认创建时间 |
| 2026-11-29 | v1.1 | 按 DSH 0.2.2-rc.5 源码核对修订：冷会话改 `sessionQuery.observeSession` 且不直读日志；N 直接取 `inheritedEventCount`（删推导）；接口改 `connection.fetch.register` + `/api/session-lineage`（自动认证）；state 改 `$DSH_HOME/storages/session-lineage/`；推断排除 subagent 与已有 `parentSession` 会话；缓存改为按 sessionId 的前缀指纹；阶段 1 不加 client 字段；新增文件拆分与 8 步实现顺序；阶段 0 不再单独建 VERIFY.md |
| 2026-11-29 | v1.2 | 阶段 1 实现完成并验收：状态改为「阶段 0/1 已完成、阶段 2 待开始」；回填阶段 1 验收结果（骨架/成员/读取/N/推断/缓存/接口认证/state IO/单测）；`/api` 正向响应留到阶段 2 浏览器联调 |
