# Changelog

## 1.0.3 — 2026-11-29

体验向更新。

### 新增

- **子分支数量徽标**：每个有子分支的行在折叠箭头旁显示直接子分支数量（如 `▾3`、单子分支 `▾1`），折叠槽统一加宽到 28px，同级文字仍对齐；无子分支的行只保留同宽占位、不显示数字；
- **菜单「移到最前 / 移到最后」**：在原有「同级上移/下移」之外增加两个动作，同样写入 `state.order` 并持久化；
- **菜单「打开父会话」**：从子会话一键跳转到父会话（使用 DSH 的 `uiWorkspace.openSession`；服务不可用时该菜单项自动隐藏）；
- **English README**（`README.en.md`），中文 README 顶部可切换；
- **host 指纹磁盘缓存**：前缀哈希持久化到 `$DSH_HOME/storages/session-lineage/fingerprints.json`，DSH 重启后不必重新解码所有冷会话；缓存条目被新分叉"超过"时会按需重读（有上限），保证推断正确；
- **CI 与自动发布**：`.github/workflows/ci.yml`（语法 + 单测）与 `publish.yml`（tag 触发，npm Trusted Publisher / OIDC，无需长期 token）。

## 1.0.2 — 2026-11-29

纯优化版本，无新功能。

### 修复

- **侧栏收起再展开后插件效果消失**：DSH 在收起/展开侧栏时会重建整棵侧栏 DOM，原来的 `MutationObserver` 绑在旧的 `[role="tree"]` 节点上，节点被替换后不再触发，缩进/导轨/折叠按钮/菜单全部失效，只能重载插件恢复。现在改为观察稳定的 `document.body`，并只对「触及当前侧栏树」的变动（树内变化，或包含树的重建）重新应用，聊天流式输出等其它 DOM 变化不会再触发无用的 apply。
- **删除/归档/移出父会话后的陈旧缩进**：缓存只在「出现新会话」时刷新，父会话被删除/归档/移走后子会话可能继续按旧深度缩进。现在监听「缓存树认识的 session 行被移除」并重拉该工作区；另外页面从后台恢复可见时（60 秒节流）做一次兜底刷新。

### 优化

- **host 指纹复用**：live 会话只有事件数增长时不再重算整段前缀哈希（继承前缀创建后不可变），只更新计数。
- **i18n 文案**：会话菜单的「同级上移/下移」与折叠按钮的 `aria-label` 按界面语言显示中/英文。
- **样式写入 diff**：`order` / `display` / 缩进变量写入前先比较，值不变就跳过，减少无谓的样式重算。
- **状态修剪**：所有工作区树加载完成后，清理 `state.json` 中已不存在的 session 的顺序/折叠条目。

## 1.0.1 — 2026-11-29

发布准备（无功能变更）：

- 新增 `icon.svg`（36×36 透明树形图标），导出 `./icon`；
- `package.json` 补 `keywords`（dsh-plugin / dsh-bundle / deepseek-harness 等）、`repository` / `homepage` / `bugs` / `author` / `license: MIT`，新增 `LICENSE`；
- README 增加效果截图与「与 dsh-synapse（非线性会话地图）的关系」说明，写明三种分叉入口都支持；
- 移除 `private`，准备发布到 npm。

## 1.0.0 — 2026-11-29

首个正式版本。把 DSH 侧栏里分叉出来的会话缩进到父会话下面，只改显示、不写会话数据。

### 功能

- **自动推断父子**：不读 DSH 父级字段（普通分叉没有），而是比较会话日志开头的继承前缀（`isSeeded` + `inheritedEventCount` + 前缀哈希）；三种分叉入口——工具栏「分叉」、`Ctrl+Alt+F`、**dsh-synapse（非线性会话地图）的「分支」**——都能识别，且不读 dsh-synapse 数据，可与它共存/共存拆卸；
- **排序 + 缩进**：同一工作区内父在前、子树连续；同级默认按创建时间升序（新分支在末尾）；按深度缩进并画层级导轨；
- **折叠 / 展开**：有子分支的行显示 `▾/▸`，默认全部展开，状态持久化（刷新恢复），只隐藏显示；
- **同级手动排序**：会话「…」/右键菜单里的「同级上移 / 同级下移」，顺序持久化；
- **层级区分**：每层淡导轨、悬停子会话高亮祖先链、折叠按钮增强；同级无子分支的行用占位块保持文字对齐；
- **静默降级**：DOM 结构认不出或接口失败时不动作，仅 Console 警告；停用/卸载后侧栏完全恢复原生。

### 技术

- Host：`ctx.workspaceRegistry` 取成员，live 用 `ctx.sessions`、冷会话用 `ctx.sessionQuery.observeSession`（不直读 zstd 日志），前缀累计哈希缓存（每会话上限 8192 事件），`/api/session-lineage` + `/api/session-lineage.state` 由 Connection 自动认证；
- Client：官方 `data-row-key` 契约定位行、CSS `order` 重排（不搬 DOM）、`--dsl-indent` 缩进、`contextMenus` 注册同级排序、`MutationObserver` + 新分叉缓存失效；
- 状态：`$DSH_HOME/storages/session-lineage/state.json`（`order` + `collapsed`），串行原子写 + `.bak`；
- 单测：`node --test test/lineage.test.mjs`（11 项）。

### 已知限制

- 不支持拖拽排序（DSH 原生拖拽只改 `workspace.sessionIds`，显示顺序由插件控制，排序走菜单）；
- 只处理已挂载行（每个工作区默认渲染 5 行，展开后自动补排）；只处理「按工作区 / 工作区树」视图；
- 不做自动改名、跨工作区父子线、手动改父级；
- 依赖侧栏 DOM 与会话事件接口，DSH 升级可能失效（静默降级）。

### 说明

- 原 v1 计划里列为「不做」的连接线与悬停高亮，已按用户要求补上（层级导轨 + 悬停祖先链高亮）。
