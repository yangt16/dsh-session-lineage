# dsh-session-lineage 更新指南

> 本文记录已发布版本、后续排期与验收约定。基线：`v1.2.3`（npm `latest` = 1.2.3，GitHub Release 带 tarball，市场目录已收录）。
>
> **版本策略**：小更新只递增末位（`v1.2.1`、`v1.2.2`…）；**大更新（新功能 / 交互大项）才递增中间位**（如 `v1.3.0`）。不要为了单个小改动升 minor。
>
> 后续排期见「排期（对标竞品后的路线）」：**v1.2.2 缺陷修复（已发布）→ v1.2.3 大日志与工程化（已发布，②③）→ v1.2.4 视觉与状态（待排期）**；**v1.3.0（手动指定父级）暂缓、先不做，等真实反馈再议**。

## 发布约定

- 版本号：优化 → patch（1.0.2），体验项 → patch（1.0.3），新功能 → minor（1.1.0）；
- 每次发布：改 `package.json` 版本 + 写 `CHANGELOG.md` → 提交 → 打 tag `vX.Y.Z` → 推 tag → GitHub Release（附 `pnpm pack` 出的 tarball）→ npm 发布；
- npm 发布方式：优先 **GitHub Actions Trusted Publisher**（v1.1 搭建后）；在此之前用一次性 token/OTP，发布完立即 revoke；
- 发布前确认 `registry.npmjs.org/<name>` 的 `dist-tags.latest` 指向新版本且 `dist.tarball` 可下载，再算发布完成；
- 发新版本后同步 awesome 条目的可选字段：`tarball:` 指向新 Release 附件（或删掉该字段让市场走 npm/GitHub）；npm 映射自动采集，无需改条目。

---

## v1.0.2 —— 纯优化（无新功能，先做；已实现，2026-11-29）

目标：去掉日常使用中的无用开销和一处陈旧缓存导致的显示边界，行为与视觉保持现状。

### 1. 观察稳定性 + 收窄干扰（client，已修复）

- **现状**：`observe()` 把 observer 绑在当时的 `[role="tree"]` 元素上；DSH 收起/展开侧栏会重建整棵侧栏 DOM，旧节点被替换后 observer 永久失效 → 插件效果消失，只能重载插件恢复。
- **改动（已提交）**：observer 改为观察稳定的 `document.body`；每批 mutation 先取当前 `[role="tree"]`，只处理「target 在树内」或「target 是包含树的祖先（侧栏重建）」的记录，其余（聊天流式输出等）直接忽略。
- **验收**：
  1. 收起侧栏再展开，缩进/导轨/折叠按钮/菜单仍在，无需重载插件；
  2. 切换工作区、展开「显示更多」后自动补排；
  3. 聊天流式输出期间不触发无用的 `applyAll`（Console 临时计数）；
  4. 侧栏被完全卸载（如切到单列表视图）时不报错、恢复后自动生效。
- **风险**：低。body 级观察的回调里只做少量 `contains` 判断，且有 150ms 防抖。

### 2. 陈旧缓存刷新（client）

- **现状**：`trees` 缓存只在「DOM 出现缓存树没有的 session」时重拉；父会话被归档/删除/移出工作区后，子会话可能继续按旧深度缩进（出现没有父行的悬空缩进）。
- **改动**：
  - MutationObserver 记录里若 `removedNodes` 含 session 行，则对其所属工作区 `refetchWorkspace()`（沿用现有去抖/去重）；
  - 兜底：`visibilitychange` 回到前台或窗口 focus 时，对已挂载工作区做一次节流刷新（例如 60s 内最多一次）。
- **验收**：
  1. 展开多层工作区，把父会话归档 → 子会话回到根层，不悬空缩进；
  2. 把父会话移到别的工区 → 旧工区子会话变根；
  3. 折叠/展开会话只改变可见性，不引起重复请求风暴（Console/Network 观察）。
- **风险**：中。移除节点也发生在折叠、切工区时，需限定「移除的节点里确实有 `data-row-key^="session:"`」才刷新，并保留现有 `refetching` 去重。

### 3. 指纹复用（host）

- **现状**：`LineageIndex.#ensure()` 在 live 会话 `seq` 变化时重算整段前缀哈希（`snapshotEvents()` + `prefixHashes`）。
- **改动**：缓存里已有 entry 且 `header.isSeeded / inheritedEventCount / createdAt` 未变时，只更新 `eventCount`（live 的 `seq`），不重算哈希——前缀在会话创建后不可变。
- **验收**：`node --test` 通过；`/api/session-lineage?debug=1` 的 `n`/`eventCount` 与实际一致；连续对话后请求耗时不变差。
- **风险**：低。前提是「前缀不可变」成立（已验证：fork 只复制前缀，不修改）。

### 4. i18n 文案（client）

- **现状**：菜单项「同级上移/下移」、折叠按钮 `aria-label`、`aria-expanded` 说明均为硬编码中文。
- **改动**：按界面语言（`document.documentElement.lang` 或 DSH 语言设置）提供中/英文案；英文：`Move up` / `Move down` / `Expand branch` / `Collapse branch`。
- **验收**：中文界面文案不变；英文界面菜单与 aria 显示英文；不影响 `contextMenus` 的 id 与顺序。
- **风险**：低。文案表放 client 内常量即可，不需要动 host locale。

### 5. 样式写入 diff（client）

- **现状**：每轮 `applyAll` 无条件写 `order` / `display` / `--dsl-indent` / `--dsl-depth`。
- **改动**：写入前比较当前值，相同则跳过（`wrapper.style.order !== value` 等）。
- **验收**：视觉与现在完全一致；临时计数显示重复 apply 的样式写入减少。
- **风险**：低。

### 6. 状态修剪（client，可选）

- **改动**：加载 `state.json` 后，把不属于任何已缓存树的 `order`/`collapsed` 条目清掉后再保存（防长年累积）。
- **验收**：删除不存在的 session 后状态文件仍可正常加载；不影响现有顺序。
- **风险**：低。注意别在树未加载完时误删——只在至少一个工作区树加载成功后才修剪。

**v1.0.2 发布清单**：改版本 1.0.2 → CHANGELOG → 单测 11+ 通过 → 提交推送 → tag `v1.0.2` → Release + tarball → npm 发布（1.0.2，顺带同步 README 里的 `dsh-synapse` 名称到 npm 页面）→ 同步 awesome 条目 `tarball:`（如需要）。

---

## v1.0.3 —— 体验向（已实现，2026-11-29）

目标：补齐日常最常想要的几个小交互，并把发布流程自动化。

### 1. 子分支数量徽标

- **内容**：每个有子分支的会话行在折叠按钮旁显示直接子数（如 `▾3`、单子分支 `▾1`），让用户不展开也能感知分支规模；无子分支的行只保留同宽占位、不显示数字。
- **改动**：`applySection` 把 `childCount` 传给 `ensureToggle`，按钮文本变成「箭头 + 数量」（>9 显示 `9+`）；折叠槽宽度统一为 28px，所有行一致。
- **注意**：不占额外行宽、长标题截断不回归；占位块（无子行）不加计数。
- **验收**：单/多子分支显示正确；折叠后计数保留；同级对齐不受影响。

### 2. 菜单「移到最前 / 移到最后」

- **内容**：在「同级上移/下移」基础上增加两个 action（`lineage.move-first` / `lineage.move-last`），写入同一份 `state.order[parentKey]`。
- **改动**：`siblingActions()` 增加两条；首尾时对应禁用。
- **验收**：多子分支下点「移到最前/最后」顺序正确并持久化；首尾禁用状态正确。

### 3. 菜单「打开父会话」

- **内容**：右键/「…」菜单里增加「打开父会话」，直接跳到父会话（没有父级时禁用）。
- **改动**：需要在 client 侧调用 DSH 的打开会话入口（`ctx.inject` 的 session/workspace 控制器或路由）；**先调研官方 client API**（`dsh-api-session-controller` / `dsh-client-ui-conversation` 暴露的方法），再决定用菜单 action 还是 `contextMenus` 的 `run`。
- **验收**：有父级时点击打开父会话；根会话该 action 禁用；打开后侧栏状态正常。
- **风险**：中。依赖官方 client API，若没有公开入口则降级为「复制父会话标题/ID」或暂缓。

### 4. 英文 README（`README.en.md`）

- **内容**：README 顶部切换中英；英文版覆盖功能、安装（npm/GitHub tarball）、使用、限制、卸载、实现摘要。
- **验收**：两个 README 内容一致；市场详情页与 GitHub 首页显示正常。

### 5. host 指纹磁盘缓存

- **内容**：`LineageIndex` 把指纹持久化到 `$DSH_HOME/storages/session-lineage/fingerprints.json`，重启后直接加载，冷会话不再重解码。
- **实现要点**：
  - 键：sessionId；值：`{ createdAt, n, eventCount, hashes }`；
  - `hashes` 用 base64 存 `Uint32Array`（4 字节紧凑），上限 `HASH_CAP`；文件设上限（如 2 MiB），超限按最近使用裁剪；
  - 失效：sessionId 不存在 / `createdAt` 不匹配 / 哈希长度 < `n` 时重读；写盘防抖；损坏时静默重建。
- **验收**：重启 DSH 后首次打开侧栏，树在 1 秒内出现；删除缓存文件后行为与现在一致；单测覆盖序列化/反序列化。

### 6. GitHub Actions CI + 自动发布

- **内容**：
  - `.github/workflows/ci.yml`：push/PR 跑 `node --test`、`node --check`（用仓库内声明版本的 Node）；
  - `.github/workflows/publish.yml`：推送 `v*` tag 时跑测试 → `pnpm pack` → 上传 Release 资产 → 用 **npm Trusted Publisher（OIDC）** 发布（不再需要长期 token）。
- **外部配置**：npm 包设置页配置 Trusted Publisher（仓库 `yangt16/dsh-session-lineage`、workflow 文件名、环境名）；GitHub 仓库开启 Actions 写权限。
- **验收**：打一个测试 tag 能自动跑通（先 dry-run 或 prerelease）；发布后 npm `latest` 更新、Release 有 tarball。
- **风险**：中。npm 对 OIDC 发布有版本要求（npm ≥ 11.5），需确认 Actions 环境 npm 版本；首次失败需人工核对配置。

**v1.0.3 发布清单**：以上功能完成 → 版本 1.0.3 → CHANGELOG → 单测/手动验收 → tag `v1.0.3` → Release + tarball → 自动或手动 npm 发布 → 更新 awesome 条目 `tarball:`。

---

## v1.1.0 —— 层级编号（新功能，可开关；已实现，2026-11-29）

目标：在侧栏标题前显示按树位置算出的层级编号（`1.` / `3.1` / `3.1.1` / `3.1.1.1`…），方便把 DSH 当分层目录用；**纯显示，不改会话真名**。

> 实现结果：默认**显示**（原计划默认关闭，按用户实测反馈改为默认显示）；1.0.3 的「子分支数量徽标」已移除，折叠按钮恢复为纯箭头，避免与编号混淆。

### 1. 编号显示

- **内容**：
  ```
  1.     讲解攻击类型部分
  2.     Types of cryptosystems
  3.     数字签名与手写签名
         3.1    send purchase order
                3.1.1  receiver purchase order
         3.2    Valid, invalid and ...
  4.     Signature algorithms
         4.1    RSA Signatures
                4.1.1  RSA example
                       4.1.1.1  chosen-message...
  ```
- **改动**：
  - `computePlan` 输出每行的编号路径（父路径 + 同层序号，序号用**当前显示顺序**：手动 order → createdAt → 原生顺序）；
  - `applySection` 在折叠按钮之后插入 `<span class="dsl-number">3.1</span>`（无子行也要保持占位对齐，与折叠按钮同套路）；
  - CSS：编号用主题次级色、等宽数字、`font-variant-numeric: tabular-nums`，不参与标题截断逻辑（标题仍按原宽度规则省略）；
  - 编号随同级上移/下移、折叠、缓存刷新自动重算；节点丢失时每轮 re-ensure。
  - **编号是派生值，不写进 `state.json`**：每次 `applyAll` 都从「当前显示顺序」重新计算；菜单上移/下移本身会立即触发一次 apply，所以编号与顺序在同一轮里更新（不会出现编号滞后或需要刷新）。
- **边界**：
  - 深链过长（如 `4.1.1.1.1`）时可配置「最多显示 N 段」或只显示最后一段，默认显示完整；
  - 编号与标题里手写的前缀可能重复（用户责任，文档里说明）；
  - 推断歧义的分支按根编号，可能和手动预期不一致；
  - 折叠的子会话仍分配编号（展开后不变），不跳号。

### 2. 开关（默认显示）

- **内容**：用户可自行开启/关闭编号，默认**显示**。
- **入口**：会话右键/「…」菜单里加「显示层级编号 / 隐藏层级编号」一项（`contextMenus` 的 `target:'session'` 即可，不需要新 UI）；也可后续并入设置页。
- **持久化**：写进 `$DSH_HOME/storages/session-lineage/state.json`，例如 `display: { numbers: false }`；与 `order`/`collapsed` 同文件、同原子写机制。
- **改动**：`state-store.js` 的 `normalizeState` 增加 `display` 归一化（缺省 false）；client `applyAll`/`applySection` 按开关决定是否渲染编号节点；菜单 action 写状态并触发一次 apply。
- **验收**：
  1. 默认关闭，界面与 v1.0.3 无差别；
  2. 菜单开启后编号立即出现并能持久化，刷新后保持；
  3. 关闭后编号节点被移除、行宽恢复；
  4. 手动上移/下移后编号重排；折叠/展开不影响编号值；
  5. 长标题截断、悬停祖先高亮、折叠、菜单等功能不受影响；
  6. 停用插件后完全无残留（编号节点随 cleanup 移除）。

**v1.1.0 发布清单**：以上完成 → 版本 1.1.0 → CHANGELOG（新功能 + 开关默认关闭说明）→ 单测/手动验收 → tag `v1.1.0` → Release + tarball → npm 发布 → 更新 awesome 条目 `tarball:`、README/截图（如展示编号需补一张开关开启后的截图）。

---

## v1.2.0 —— 手动显示树：单会话与父级并列 / 恢复（已实现并发布 v1.2.0，2026-11-30）

目标：部分子会话希望缩进在父级下面，另一部分希望**和父级并列**显示。实现为**按会话的显示层覆写**：不修改会话数据、不改推断结果，只在显示树上忽略该会话与父级的边（相当于把它提升一级）。

### 1. 语义

- 会话菜单增加一项：
  - 推断父级存在且未提升时：**「与父级并列显示」**；
  - 已在提升集合中：**「恢复为子会话」**（即使提升后已经是根级，也要保留可恢复的入口）；
  - 没有可用推断父级（真正的根级会话）不显示该项。
- 「与父级并列」= **提升一级**：挂到父级的父级下面，与父级同级（如 `1.1.1` → `1.2`），其子树整体跟着上移；再次提升重复该规则，可组合。
- 纯显示：推断树、`parentSession`、会话日志、工作区归属都不改；卸载插件后恢复原生。
- 实现细节：提升时把目标同级组的顺序写入 `state.order`（该会话紧跟父级），保证编号立即是父级下一号；「打开父会话」仍打开**推断父级**（真实分叉源），不随显示位置改变。

### 2. 数据模型

`state.json` 增加集合（与 `order`/`collapsed`/`display` 同文件、同原子写）：

```json
{ "detached": ["session-xxx", "session-yyy"] }
```

- `state-store.js` 的 `normalizeState` 增加 `detached`：只保留非空字符串、去重；`emptyState()` 带 `detached: []`；
- client `ensureState` 读取（缺省 `[]`）；
- 状态修剪：所有工作区树加载完成后，清掉不在任何树里的 id（与现有 `pruneState` 同一处）。

### 3. 显示算法

**effective parent（显示父级）**：

> 实现里这个函数叫 `displayParents(entry, detached)`，位于 `lib/client.js`（返回 `sessionId -> 显示父级` 的 Map；`detached` 是 `Set`）。

```js
// 在 computePlan 前构建：id -> 显示父级（null = 根）
function effectiveParents(entry) {
  const inferred = new Map(entry.sessions.map((s) => [s.id, s.parentId]))  // 推断父级
  const memo = new Map()
  const resolve = (id) => {
    if (memo.has(id)) return memo.get(id)
    const parent = inferred.get(id) ?? null
    if (parent === null) { memo.set(id, null); return null }
    const result = detached.has(id) ? resolve(parent) : parent
    memo.set(id, result)
    return result
  }
  ...
}
```

- `computePlan` 用显示父级分组（而不是推断父级）：排序组、编号、`depth`、`hasChildren`、折叠后代关系全部基于显示树；
- **编号自动重排**：`1.1.1` 提升后变成 `1.2`、它的子变成 `1.2.1`，无需额外逻辑；
- `locateSiblings` / `moveSibling` / `moveSiblingTo` 的"同级组"改用显示父级：提升后的会话和父级的兄弟一起手动排序；
- `ancestorIdsOf`（悬停祖先链高亮）改用显示树链：高亮跟随用户看到的层级，而不是推断层级；
- 折叠状态按 session id 存，不受影响（被提升的子树仍可折叠）。

### 4. 客户端改动点（`lib/client.js`）

1. `state` 增加 `detached: []`；`ensureState` 读取；`normalize`/prune 同步；
2. 新增 `detached` 集合 + `effectiveParents` 计算（在 `computePlan` 内或前置构建后传入）；
3. `computePlan(entry, nativeRank, collapsed)` 改为基于显示父级分组；
4. `locateSiblings` 返回的 `parentKey`/`siblings` 按显示父级计算；
5. `siblingActions` 增加 `lineage.detach` / `lineage.attach`：
   - 没有可用推断父级（`located.inferredParent === null`）时不显示；
   - 有推断父级时，未提升显示「与父级并列显示」、已提升显示「恢复为子会话」；
   - `run`：切换 `state.detached` → 提升时同时写 `state.order[显示父级]`（把该会话插到父级之后）→ `scheduleSave()` + `void applyAll()`；
6. `ancestorIdsOf` 按显示链递归；
7. 可选视觉提示：提升行左侧导轨断开或加一个小圆点（`.dsl-detached`），避免用户忘记是手动扁平化的；v1.2 未做，见文末「后续 / 暂不做」；
8. i18n：`UI_TEXT` 增加 `detach: '与父级并列显示' / 'Detach from parent'`、`attach: '恢复为子会话' / 'Attach to parent'`。

### 5. 边界

- 根会话提升：该项不显示；对根强制写入 `detached` 也无效（`effectiveParents` 只在有父级时生效）；
- 父级被删除/移出工作区：本来就会显示为根，`detached` 标记无害，修剪时清理；
- 多次提升：递归解析父级，天然可组合；不会成环（只沿推断父链向上走）；
- 推断歧义的分支本身就是根，不显示该项；
- 与手动排序、层级编号、折叠、悬停高亮、打开父会话全部正交（各自读显示树或 id 状态）。

### 6. 验收清单

1. 在一个三层结构里把叶子「与父级并列显示」→ 它移到父级的兄弟位置，编号变成父级编号的下一号，其子编号跟随；
2. 再点「恢复为子会话」→ 回到原缩进位置与编号；
3. 刷新页面 / 收起展开侧栏 → 状态保持；
4. 提升后与父级的兄弟做「移到最前/上移/下移/移到最后」→ 排序正确并持久化；
5. 悬停被提升会话 → 高亮的祖先链是**显示树**上的祖先；
6. 折叠/展开被提升会话的子树正常；
7. 状态修剪不会误删 `detached` 里的有效 id；停用插件后无残留；
8. 中文/英文界面菜单文案正确。

### 7. 测试与验证方式

- 客户端逻辑仍内联在 `client.js`（ModuleLoader 工厂内），不能直接被 node:test 导入；v1.2 采用上面的**手动验收**清单；
- 实现时另用一次性脚本从 `client.js` 抽取 `displayParents` / `computePlan` / `locateSiblings` / `detachPlacement`，对合成树校验「提升、连续提升、根级提升、编号、折叠、排序落点、悬空父级」（脚本不入库）；`normalizeState` 的 `detached` 归一化有单测覆盖；
- 可选增强（记入后续）：把 `effectiveParents`/`computePlan` 抽成纯模块 `lib/display-tree.js`，client 内联同逻辑并用测试覆盖——若抽出需同步修改 client 与测试，避免两份实现漂移；
- 单测 14 项全绿（本机沙箱用 `node --test --test-isolation=none`，CI 用普通 `node --test`），发版前再跑一次。

### 8. 发布

- 版本 **1.2.0**（新功能 → minor）；
- CHANGELOG 记录：手动显示树（单会话与父级并列/恢复）、数据模型 `state.detached`；
- README（中英）增加使用说明与截图（可选）；
- 打 tag 后由 `publish.yml` 自动发布 npm + 自动建 Release/tarball；
- 可选：把 awesome 条目的 `tarball:` 更新到 v1.2.0（或保留，市场卡片会读 npm 最新版）。

**当前状态（2026-11-30）**：v1.2.0 已发布（npm `latest` = 1.2.0、GitHub Release v1.2.0 + tarball、awesome 条目 tarball 已更新到 v1.2.0）。

### 9. 工作量估计

- 显示算法 + 菜单 + 状态：约 **1.5–2 小时**（含手动验证）；
- 若加视觉提示/截图/文档补充：+0.5 小时。

---

## 排期（对标竞品后的路线）

原则：**先正确性 → 再体验 → 后交互 → 最后工程化**；每个版本都能独立发布，不阻塞市场维护。

| 版本 | 目标 | 内容 | 主要借鉴来源 | 估算 |
|---|---|---|---|---|
| **v1.2.1** | 血缘正确性与一致性（小更新） | ①**双路径血缘兜底**（**已发布**）：普通旧 fork 的 `parentSession` header 直接采用，失效时回退继承前缀（覆盖老 DSH 建的 fork、前缀超过 8192 事件的会话）；附带 origin 判定、隐藏 subagent 成员过滤、防环；②fork/handoff 种子判定（**不做**：调研确认 DSH 无 handoff 种子概念，`buildForkSeed` 必带 `inherited:true`，当前格式下该规则恒真）；③排序模式切换（**本次不做**，保留 backlog）；④README「DSH 版本 × 能力」矩阵（**已发布**，中英文） | session-timeline | 已发布（①④，2026-12-01） |
| **v1.2.2** | 缺陷修复与一致性（小更新） | ①**指纹缓存截断修复**（**已发布**）：活会话增长增量补算哈希、磁盘截断条目自动重读、过期判定改看哈希覆盖长度，修复分叉识别失败；②**编号只统计当前渲染行**（归档隐藏/未挂载行不占号）；③**未分组支持**（松散会话桶缩进/编号/折叠/排序） | 用户反馈 | 已发布（2026-12-01） |
| **v1.2.3** | 大日志与工程化（小更新） | ①冷会话**增量扫描**（**不做**：DSH 的 `observeSession` 已按 stat revision 缓存冷日志，且持久化层没有暴露按偏移读取的接口；自研 zstd 帧级增量会绑死存储实现，收益小于维护风险）；②client 纯函数抽取 + 单测/压测（**已发布**：`displayParents`/`computePlan`/排序/编号提到顶层，11 个用例 + 4000 会话压测）；③冲突/共存矩阵文档化（**已发布**，README 中英） | session-timeline、branch-workspace-folders | 已发布（②③，2026-12-01） |
| **v1.2.4** | 视觉与状态（小更新，待排期） | ①圆角肘形连接线（可选，默认保留现导轨）；②父行**扇出徽标 `⑂N`** / 运行状态点（先调研 client 状态源，拿不到就只做静态扇出数）；③折叠父行的**后代状态上浮**（依赖状态源） | fork-tree、branch-workspace-folders、agent-tree | 1–2 天（含半天状态源调研） |
| **v1.3.0** | 手动调整显示树（**暂缓，先不做**） | ①**手动指定父级**（显示层，可挂到任意会话下/根下，是 v1.2 `detached` 的通用化）；②「定位 / 跳到最近活动轮次」菜单项。两项先留在 backlog，等真实反馈（推断歧义、用户主动要求手动挂载）再启动 | session-timeline（手工连线）、conversation-map | 暂不估 |
| **持续（无版本号）** | 分发与转化 | ①Demo GIF 录屏进 README；②提交 dshbase、dshmarket.com 等其它目录；③README 增加「为什么普通 fork 只有我们能识别」对比段；④发版后更新 awesome 条目 tarball | fork-tree、branch-workspace-folders | 碎片时间 |
| **不排期（明确不做）** | — | vendor 官方侧栏组件重写；物理删除会话；只依赖 `parentSession`；思维导图/画布视图；会话内容分支（历史节点 fork） | — | — |

### 优先级说明

- **v1.2.2 已发布（2026-12-01）**：修复用户实际踩到的分叉识别失败（指纹缓存截断）、编号跳号（归档隐藏行占号）与未分组不处理三项；仍是 patch；
- **v1.2.3 已发布（2026-12-01）**：②纯函数抽取 + 单测/压测、③共存矩阵完成；①冷会话增量扫描经调研不做（DSH 自带冷日志缓存、无偏移读取接口）；
- **v1.2.4 依赖状态源**：先调研 client 侧是否有公开的 session 运行状态；没有就降级为「静态扇出数字」，不做假状态点；
- **v1.3.0 暂缓（先不做）**：手动指定父级属于交互大项，但与核心场景（自动推断 + 侧栏树）关系不大、收益不确定；等真实反馈再启动。如届时启动，按版本策略升 minor（`v1.3.0`），并需定义 `state.mounts` 与 `state.detached` 的优先级；
- **持续项**：每发一版顺手更新市场条目与 README 素材，成本低、转化收益最大。

### 发布约定（沿用）

版本策略：小更新只加末位（`v1.2.1`、`v1.2.2`…），大更新才升中间位（`v1.3.0`）。每个版本：改版本号 + CHANGELOG → 提交 → 打 tag → GitHub Actions 自动测试/npm(OIDC)/建 Release；市场条目 tarball 按需更新（或依赖 npm latest 自动映射）。发布前后跑 `node --test` 与手动验收清单（收侧栏/展开、归档父会话、编号、v1.2 提升/恢复）。
## 后续 / 暂不做

- **自动重命名会话标题**（写会话数据，与"只读显示"定位冲突；标题歧义、用户手动名覆盖、失败回滚都难处理）——用户 2026-11-29 决定不做，用显示编号代替视觉需求；
- 拖拽排序 / 拖拽缩进（DSH 原生拖拽只改 `workspace.sessionIds`，与插件 CSS order 冲突；要做需先设计"采纳原生顺序"的交互，且跨父级拖拽会被树结构纠正）；
- 手动指定**任意**父级（v1.2 只做"提升一级/恢复"；任选父级 = v1.3.0，**已暂缓、先不做**，等真实反馈再议）；
- 跨工作区父级提示/连线；
- 提升行的视觉提示（`.dsl-detached`，v1.2 的可选项未做）；
- `effectiveParents`/`computePlan` 抽成可单测的纯模块（v1.2 的可选增强）。

## 验收记录

| 版本 | 日期 | 结果 |
|---|---|---|
| v1.0.2 | 2026-11-29 | 已实现（含侧栏重建修复），已发布 v1.0.2 |
| v1.0.3 | 2026-11-29 | 已实现并发布 v1.0.3（徽标、移到最前/最后、打开父会话、英文 README、指纹磁盘缓存、CI/自动发布）；其中子分支徽标已在 v1.1.0 移除 |
| v1.1.0（层级编号） | 2026-11-29 | 已实现并发布 v1.1.0（层级编号 + 显示开关，默认显示） |
| v1.1.1 / v1.1.2 | 2026-11-29 | 发布链路验证：npm Trusted Publisher（OIDC）自动发布 + tag 触发自动建 GitHub Release/传 tarball，均已实测通过 |
| v1.2.0 | 2026-11-30 | 已实现并发布（npm latest=1.2.0；单测 14 项通过，手动显示树经用户确认） |
| v1.2.1 | 2026-12-01 | 已实现并发布（双路径兜底 + 隐藏 subagent 过滤 + 防环 + README 兼容矩阵；单测 20 项通过；npm latest=1.2.1、GitHub Release 带 tarball） |
| v1.2.2 | 2026-12-01 | 已实现并发布（指纹缓存截断修复 + 编号按渲染行 + 未分组支持；单测 23 项通过） |
| v1.2.3 | 2026-12-01 | 已实现并发布（client 纯函数抽取 + 11 个显示树单测/压测 + 共存矩阵；①冷会话增量扫描调研后不做；单测 34 项通过） |
