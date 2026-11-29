# Changelog

## Unreleased

### 修复

- **侧栏收起再展开后插件效果消失**：DSH 在收起/展开侧栏时会重建整棵侧栏 DOM，原来的 `MutationObserver` 绑在旧的 `[role="tree"]` 节点上，节点被替换后不再触发，缩进/导轨/折叠按钮/菜单全部失效，只能重载插件恢复。现在改为观察稳定的 `document.body`，并只对「触及当前侧栏树」的变动（树内变化，或包含树的重建）重新应用，聊天流式输出等其它 DOM 变化不会再触发无用的 apply。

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
