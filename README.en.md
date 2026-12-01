# dsh-session-lineage

[中文](README.md) | English

Indent forked sessions under their parent in the DSH sidebar: a lineage tree with collapsible branches, sibling reordering and ancestor highlighting. Display-only — it never modifies session data or workspace membership.

## What it solves

DSH does not record the parent session of an ordinary conversation fork, so a parent and its fork sit as unrelated rows in the sidebar. This plugin does not depend on whether DSH recorded a parent field: when a **new fork has none**, it compares the **inherited event prefix** that the fork copies from its parent — whichever session explains the child's first N events is its parent; when an **older fork kept `parentSession`**, that parent is used directly. Every fork entry point works (toolbar fork, `Ctrl+Alt+F`, `dsh-synapse` branches), with no manual linking.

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
  dsh plugin --profile desktop add https://github.com/yangt16/dsh-session-lineage/releases/download/v1.2.3/dsh-session-lineage-1.2.3.tgz
  ```
- **npm**: `dsh plugin --profile desktop add dsh-session-lineage@1.2.3`
- Local development: install the repository directory through Plugin Manager, then refresh the page once.

## Compatibility (DSH version × capability)

Lineage evidence depends on the DSH version that created the session:

- **an ordinary fork made by current DSH (the 0.2.2 line)** — it copies the parent's event prefix but does not write `parentSession`, so only the inherited prefix identifies it;
- **forks created by older versions** — the header may keep `parentSession` (DSH calls these "historical ordinary forks"); since v1.2.1 the plugin uses that parent id directly and falls back to the prefix only when the parent cannot be read;
- **native subagent children** (`origin: 'subagent'`) — DSH's own sidebar hides these rows and renders their lineage; the plugin leaves them alone and they never consume a display number.

| DSH version | New fork (no parent id) | Old fork (with parent id) | Native subagent rows | Numbers / collapse / ordering / detach / open parent |
|---|---|---|---|---|
| `>=0.2.2-rc.1 <0.3.0` (supported range, tested on `0.2.2-rc.5`) | ✅ prefix-hash inference | ✅ parent id used directly, prefix fallback when unreadable (v1.2.1+) | hidden by DSH's sidebar, not handled here | ✅ |
| `<0.2.2-rc.1` or `>=0.3.0` | ❌ unsupported: `engines.dsh` blocks install/activation | — | — | — |

Notes:

- Versions in the supported range other than `0.2.2-rc.5` were not tested individually;
- A new fork's inherited prefix is compared up to 8192 events (`HASH_CAP`); longer prefixes cannot be inferred, while an old fork's parent id is not subject to that cap;
- A deleted parent, a parent moved out of the workspace, or ambiguous candidates render the branch as roots;
- The plugin only changes display; a DSH upgrade that changes the sidebar's `data-row-key` contract can break it (it degrades silently).

## Usage

- Forks indent automatically, nothing to configure;
- Reorder siblings from the session 「…」 menu;
- To show one fork next to its parent instead of nested under it, use 「…」 → Detach from parent; use Attach to parent to undo;
- Collapse a branch with the `▾` toggle.

## Why only this plugin recognizes ordinary forks in the sidebar tree

Current DSH (the 0.2.2 line) pins two facts:

- An ordinary fork does **not** write `parentSession`, and the sidebar does not indent such rows itself — DSH's indentation applies only to `origin: 'subagent'` child rows, which the sidebar hides anyway;
- So any scheme that reads a parent field sees nothing for ordinary forks; only comparing the **event prefix copied at fork time** identifies the parent.

That is where this plugin differs:

| Approach | Basis | Ordinary fork on current DSH |
|---|---|---|
| Read `parentSessionId` from the summary or `parentSession` from the header | The parent id DSH recorded | Ordinary forks have no such field → not recognized |
| Read branch relations recorded by a client or plugin | That entry point's own data | Covers only its own entry point; another fork entry breaks the chain |
| **This plugin** | The copied event prefix (cumulative hash) plus an old fork's `parentSession` | Recognized from any entry point: old forks use the parent id, new forks use the prefix |

The cost is stated up front: prefixes are compared up to 8192 events, and ambiguous candidates render as roots (see "Known limitations") — which is also why this stays a display layer rather than an exact lineage database.

## Known limitations

- Depends on the sidebar `data-row-key` DOM contract and the session event API; a DSH upgrade may break it (it degrades silently);
- Only mounted rows are handled (5 per workspace by default, the rest behind "show more");
- Grouped sidebar views (workspaces and Ungrouped) are handled; the flat list and search are not;
- No automatic renaming, no drag ordering (the native drag only changes DSH's own order, display order is owned by this plugin), no cross-workspace parent lines, no arbitrary manual parent override (detach only lifts one level and can be undone);
- Conflicts and coexistence with other sidebar plugins are listed in the next section;
- Ambiguous candidates, a deleted parent or a parent moved out of the workspace render as roots.

## Coexisting with other sidebar plugins

| Plugin | Conflict | Advice |
|---|---|---|
| `dsh-session-groups` | reorders the same sidebar region through CSS `order` | pick one |
| `dsh-better-workspace`, `dsh-workspace-plus`, `dsh-best-workspace`, `dsh-section`, `dsh-grouped-sessions`, `dsh-branch-workspace-folders`, `dsh-session-fork-tree` | rewrite sidebar order or DOM and write the native order back | do not enable together |
| `dsh-session-timeline`, `dsh-conversation-map`, `dsh-agent-tree`, `dsh-synapse` | separate panels/canvas; they do not touch sidebar row order | can coexist |

Based on the 2026-11 competitor survey and local testing; not re-tested against every plugin version. This plugin writes only its own `state.json`, never session data or workspace membership.

## Uninstall

Disable or uninstall the plugin and refresh the page: the sidebar returns to native. Display state lives only in `$DSH_HOME/storages/session-lineage/state.json`.

## Implementation

- **Host** (`lib/index.js`, `trail.js`, `lineage.js`, `fingerprint-store.js`): workspace membership from `workspaceRegistry`, live sessions from `sessions`, cold sessions from `sessionQuery.observeSession`; an old ordinary fork's `parentSession` is used directly while the rest are inferred from inherited prefixes (capped at 8192 events), cached in memory and on disk; native subagent rows never enter the lineage data; owner-only `GET /api/session-lineage` and `GET/POST /api/session-lineage.state`;
- **Client** (`lib/client.js`): same-origin fetch, CSS `order` for sorting, `--dsl-indent` for indentation, injected `▾/▸` toggles, `contextMenus` for sibling ordering and parent navigation;
- **Data**: `$DSH_HOME/storages/session-lineage/` (`state.json` with `order`, `collapsed`, `detached`, `display.numbers`; `fingerprints.json`).

## Update plan

See [docs/ROADMAP.md](docs/ROADMAP.md). Released: v1.0.2, v1.0.3, v1.1.x, v1.2.0 (2026-11-30), v1.2.1 (2026-12-01 — dual-path lineage: old-fork `parentSession` with prefix fallback, plus the DSH version/capability matrix above), v1.2.2 (2026-12-01 — fingerprint-cache truncation fix, numbering only for rendered rows, Ungrouped support), v1.2.3 (2026-12-01 — pure display helpers with unit tests and a stress run, sidebar coexistence matrix; the planned cold-log incremental scan was dropped because DSH already caches cold logs and exposes no ranged read). Next: v1.2.4 visuals/status is queued. v1.3.0 (arbitrary manual parent override) is deferred until there is real feedback.
