# dsh-session-lineage（会话谱系）

在 DSH 侧栏里，把**分叉出来的会话缩进到父会话下面**：同一工作区内按父子关系排成树、可折叠、可在「…」菜单里同级上移/下移。**只改显示**，不写会话数据、不搬会话、不改工作区归属。

## 它解决什么问题

DSH 原生分叉不会记录父会话 id，所以侧栏里父会话和分叉子会话是两条互不相干的平行行。本插件不看 DSH 的父级字段，而是比较会话日志开头的**继承前缀**（分叉时会原样复制父会话历史）：谁能解释子会话的前 N 个事件，谁就是父会话。因此**任何入口分叉**（工具栏分叉、dsh-synapse 分支、Ctrl+Alt+F）都会自动识别，无需手动补关系。

## 功能

- **入口无关**：DSH 的三种分叉方式都能自动识别——消息工具栏的「分叉」、`Ctrl+Alt+F`、以及 **dsh-synapse（非线性会话地图）里的「分支」**。原因是本插件只看子会话日志开头的继承前缀，不读任何第三方插件的数据，所以从 dsh-synapse 建的分支一样能缩进，装上、升级或卸掉 dsh-synapse 都不影响识别；
- **缩进**：子会话缩进到父会话下面，按深度逐级缩进；
- **层级区分**：每层一条淡导轨，鼠标悬停在子会话上会高亮它的整条祖先链；
- **排序**：同一父下的子会话默认按创建时间升序（新分叉排在末尾）；根级会话同样按创建时间排序；
- **同级手动排序**：会话「…」菜单（或右键菜单）里的「同级上移 / 同级下移」，顺序持久化；
- **折叠**：有子分支的行左侧显示 `▾ / ▸`，默认全部展开；折叠状态持久化，刷新后恢复；只隐藏显示，不删会话；
- **静默降级**：DOM 结构认不出、接口失败时不做任何改动，只在 Console 警告。

## 效果

![侧栏会话谱系：父会话下的分叉缩进成树](docs/images/sidebar-tree.png)

父会话 `Grandparents' Conversation` 下面缩进挂着 `Parents1`，`Parents1` 下面再缩进 `son1` / `son2`；`parents2` 是同级兄弟，排在后面。行首的 `▾ / ▸` 可以折叠分支，左侧每层一条淡导轨、悬停子会话时祖先链会高亮，同级没有子分支的行也保持文字对齐。

## 安装

要求 DSH `>=0.2.2-rc.1 <0.3.0`。

- **从 GitHub Release 安装**（不依赖 npm）：
  ```
  dsh plugin --profile desktop add https://github.com/yangt16/dsh-session-lineage/releases/download/v1.0.1/dsh-session-lineage-1.0.1.tgz
  ```
- **从 npm 安装**（发布后可用）：`dsh plugin --profile desktop add dsh-session-lineage@1.0.1`
- 本地开发：通过插件管理器指向本仓库目录安装（`install_bundle`），或在 **Plugins** 页选择本目录；
- 安装后刷新一次页面（client 半区需要重新引导）；
- 停用/重新启用 bundle 可重载宿主半区；修改 `lib/client.js` 后刷新页面即可生效。

## 使用

- 侧栏分叉会自动缩进，没有开关，也不用手动整理；
- 想调整同父会话的顺序：打开该会话的「…」菜单 →「同级上移 / 同级下移」；
- 想临时收起某个分支：点该行左侧的 `▾`，再点 `▸` 展开。

## 与 dsh-synapse（非线性会话地图）的关系

- **可以同时装**：本插件不读 dsh-synapse 的 `workspaces.json`，也不调用它的任何接口；
- **dsh-synapse 的「分支」同样自动缩进**：识别看的是会话日志开头的继承前缀，与分支从哪个入口创建无关；
- dsh-synapse 升级、重装、卸载都不影响本插件；反过来本插件也不修改 dsh-synapse 的数据（dsh-synapse 地图自身的显示问题另说）。

## 已知限制

- 依赖侧栏 DOM 的 `data-row-key` 约定与会话事件接口，DSH 升级可能失效（失效时静默不动）；
- 只处理**已挂载**的会话行：每个工作区默认只渲染 5 行，其余在「显示更多」后面；展开后会自动补排；
- 只处理「按工作区 / 工作区树」视图，单列表和搜索结果不处理；
- 不做：自动改名、拖拽排序、跨工作区父子线、手动改父级；
- **原生拖拽不会改变显示顺序**：插件用 CSS `order` 控制显示排序（v1 明确不做拖拽），拖拽只影响 DSH 原生持久顺序，显示仍以插件的排序为准；
- 与 `dsh-session-groups`（同区域 `order` 重排）二选一；与 `dsh-session-fork-tree` 不要同时安装；
- 歧义（多个候选分不清）、父会话被移出工作区或删除时，该分支按根显示、不缩进。

## 卸载

停用或卸载本插件后刷新页面，侧栏恢复原生（无缩进、无折叠按钮、无额外菜单项）；插件数据只在自己的 `state.json` 里，不影响 DSH。

## 实现摘要

- **Host 半区**（`lib/index.js` / `trail.js` / `lineage.js`）：经 `workspaceRegistry` 取工作区会话，比较继承前缀（前缀累计哈希），推断父级并缓存；提供 `GET /api/session-lineage?workspaceId=…` 与 `GET/POST /api/session-lineage.state`（owner-only 自动认证）。
- **Client 半区**（`lib/client.js`）：同源拉取谱系，用 CSS `order` 排序、`--dsl-indent` 缩进、行内 `▾/▸` 按钮折叠、「…」菜单注册同级上移/下移。
- **数据**：`$DSH_HOME/storages/session-lineage/state.json`（`order` 手动顺序 + `collapsed` 折叠状态）。
- **第三方代码**：未复用其它插件代码（仅借鉴了 `dsh-session-fork-tree` 与 `dsh-session-groups` 的实现思路与踩坑结论）。

## 更新计划

后续优化（v1.0.2）与体验更新（v1.1.0）的详细计划、改动点与验收方式见 [docs/ROADMAP.md](docs/ROADMAP.md)。
