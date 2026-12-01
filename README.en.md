# dsh-session-lineage

[中文](README.md) | English

Indent forked sessions under their parent in the DSH sidebar: a lineage tree with collapsible branches, sibling reordering and ancestor highlighting. Display-only — it never modifies session data or workspace membership.

## What it solves

DSH does not record the parent session of an ordinary conversation fork, so a parent and its fork sit as unrelated rows in the sidebar. This plugin ignores DSH's parent field and compares the **inherited event prefix** that a fork copies from its parent: whichever session explains the child's first N events is its parent. Every fork entry point works (toolbar fork, `Ctrl+Alt+F`, `dsh-synapse` branches), with no manual linking.

## Features

- **Entry-point agnostic** — inferred from the copied session history, so forks from the toolbar, `Ctrl+Alt+F` and `dsh-synapse` are all recognized; no data is read from other plugins, so it coexists with them;
- **Indentation** — children render under their parent by depth, with one guide rail per level;
- **Ancestor highlight** — hovering a child highlights its whole ancestor chain;
- **Ordering** — siblings default to creation time (new forks last); roots too;
- **Manual sibling order** — session 「…」/right-click menu: Move to top / Move up / Move down / Move to bottom, persisted;
- **Detach one session from its parent** — session 「…」 menu: Detach from parent / Attach to parent; the row renders one level higher, next to its parent (its subtree follows), display-only — the inferred tree and session data are untouched;
- **Collapse** — `▾ / ▸` on rows with children, expanded by default, state persisted, display-only;
- **Open parent session** — jump from a child to its parent conversation from the same menu (requires DSH's workspace navigation service);
- **Silent degradation** — unfamiliar DOM or failing API leaves the sidebar untouched; only Console warnings.

## Install

Requires DSH `>=0.2.2-rc.1 <0.3.0`.

- **GitHub Release** (no npm needed):
  ```
  dsh plugin --profile desktop add https://github.com/yangt16/dsh-session-lineage/releases/download/v1.2.0/dsh-session-lineage-1.2.0.tgz
  ```
- **npm**: `dsh plugin --profile desktop add dsh-session-lineage@1.2.0`
- Local development: install the repository directory through Plugin Manager, then refresh the page once.

## Usage

- Forks indent automatically, nothing to configure;
- Reorder siblings from the session 「…」 menu;
- To show one fork next to its parent instead of nested under it, use 「…」 → Detach from parent; use Attach to parent to undo;
- Collapse a branch with the `▾` toggle.

## Known limitations

- Depends on the sidebar `data-row-key` DOM contract and the session event API; a DSH upgrade may break it (it degrades silently);
- Only mounted rows are handled (5 per workspace by default, the rest behind "show more");
- Only the workspace / workspace-tree sidebar views are handled;
- No automatic renaming, no drag ordering (the native drag only changes DSH's own order, display order is owned by this plugin), no cross-workspace parent lines, no arbitrary manual parent override (detach only lifts one level and can be undone);
- `dsh-session-groups` uses the same `order` mechanism — pick one; `dsh-session-fork-tree` should not be installed together;
- Ambiguous candidates, a deleted parent or a parent moved out of the workspace render as roots.

## Uninstall

Disable or uninstall the plugin and refresh the page: the sidebar returns to native. Display state lives only in `$DSH_HOME/storages/session-lineage/state.json`.

## Implementation

- **Host** (`lib/index.js`, `trail.js`, `lineage.js`, `fingerprint-store.js`): workspace membership from `workspaceRegistry`, live sessions from `sessions`, cold sessions from `sessionQuery.observeSession`; prefix hashes (capped at 8192 events) are cached in memory and on disk; owner-only `GET /api/session-lineage` and `GET/POST /api/session-lineage.state`;
- **Client** (`lib/client.js`): same-origin fetch, CSS `order` for sorting, `--dsl-indent` for indentation, injected `▾/▸` toggles, `contextMenus` for sibling ordering and parent navigation;
- **Data**: `$DSH_HOME/storages/session-lineage/` (`state.json` with `order`, `collapsed`, `detached`, `display.numbers`; `fingerprints.json`).

## Update plan

See [docs/ROADMAP.md](docs/ROADMAP.md). Released: v1.0.2, v1.0.3, v1.1.x, v1.2.0 (2026-11-30). Next planned: v1.2.1 lineage correctness, v1.2.2 visuals/status, v1.2.3 large logs & engineering. v1.3.0 (arbitrary manual parent override) is deferred until there is real feedback.
