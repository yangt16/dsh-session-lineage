/**
 * `dsh-session-lineage` browser half.
 *
 * Renders the inferred lineage into the sidebar: session rows are ordered with
 * CSS `order` (never moved), indented by depth, collapsible (default expanded,
 * state persisted) and reorderable inside one sibling group from the Session
 * 「…」menu. One session can also be detached from its parent in the display
 * tree (rendered as a sibling of the parent) without touching the inference.
 * Native drag reordering is intentionally not adopted (v1): the sidebar keeps
 * its durable order while this plugin owns the displayed order.
 *
 * Integration surface is the official row-key DOM contract only:
 *   [role="tree"]                    the session list root
 *   [data-row-key="workspace:<id>"]  a workspace header (inside its HoverCard wrapper)
 *   [data-row-key="session:<id>"]    a session row (inside a HoverCard wrapper)
 *   [data-row-key="overflow:<key>"]  the "show more" row
 * Hashed CSS-module class names are never used.
 */

/** Root group key shared by the pure display helpers and the client state. */
const ROOT_KEY = 'root'

/** Register the browser bundle; a no-op when evaluated outside the page (tests). */
const register = typeof window !== 'undefined' && window.__ModuleLoader__ !== undefined
  ? (bundle) => window.__ModuleLoader__.load(bundle)
  : () => {}

register({
  id: 'dsh-session-lineage',
  factory() {
    const MARK = 'dsh-session-lineage'
    const TREE_PATH = '/api/session-lineage'
    const STATE_PATH = '/api/session-lineage.state'
    const INDENT_STEP = 14
    // DSH renders its ungrouped bucket with an empty workspace id; the host
    // accepts this key and takes the loose sessions from the request instead.
    const UNGROUPED_ID = 'ungrouped'
    const OVERFLOW_ORDER = 100000
    const APPLY_DEBOUNCE_MS = 150
    const SAVE_DEBOUNCE_MS = 300
    const REFETCH_DELAY_MS = 600
    const FOCUS_REFRESH_MS = 60000

    /** Localized labels for the controls this plugin adds. */
    const UI_TEXT = {
      zh: {
        moveUp: '同级上移',
        moveDown: '同级下移',
        moveFirst: '移到最前',
        moveLast: '移到最后',
        openParent: '打开父会话',
        detach: '与父级并列显示',
        attach: '恢复为子会话',
        showNumbers: '显示层级编号',
        hideNumbers: '隐藏层级编号',
        expand: '展开分支',
        collapse: '收起分支',
      },
      en: {
        moveUp: 'Move up',
        moveDown: 'Move down',
        moveFirst: 'Move to top',
        moveLast: 'Move to bottom',
        openParent: 'Open parent session',
        detach: 'Detach from parent',
        attach: 'Attach to parent',
        showNumbers: 'Show hierarchy numbers',
        hideNumbers: 'Hide hierarchy numbers',
        expand: 'Expand branch',
        collapse: 'Collapse branch',
      },
    }

    /**
     * Labels for the current interface language.
     *
     * @returns `{ moveUp, moveDown, moveFirst, moveLast, detach, attach, expand, collapse }`.
     */
    function uiText() {
      const language = document.documentElement.lang || navigator.language || 'zh'
      return language.toLowerCase().startsWith('zh') ? UI_TEXT.zh : UI_TEXT.en
    }

    /**
     * Write one inline style only when it actually changes.
     *
     * @param element - target element.
     * @param property - CSS property name.
     * @param value - desired value.
     */
    function setStyle(element, property, value) {
      if (element.style.getPropertyValue(property) !== value) element.style.setProperty(property, value)
    }

    /**
     * Remove one inline style only when it is present.
     *
     * @param element - target element.
     * @param property - CSS property name.
     */
    function removeStyle(element, property) {
      if (element.style.getPropertyValue(property) !== '') element.style.removeProperty(property)
    }

    const CSS = `
[data-dsl-section] { display: flex !important; flex-direction: column; }
[data-row-key^="session:"] {
  padding-inline-start: calc(
    var(--dsh-sidebar-row-padding, 12px) - var(--dsh-sidebar-paint-inset, 3px) +
    var(--dsh-workspace-indent, 0px) + var(--dsl-indent, 0px)
  ) !important;
}
.dsl-toggle {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  margin-inline-end: 2px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #5f6368);
  font: 12px/1 var(--dsw-font-family, system-ui, sans-serif);
  cursor: pointer;
}
.dsl-toggle:hover {
  color: var(--dsw-alias-state-business-primary, #2563eb);
  background: var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,0.06));
}
.dsl-number {
  flex: none;
  margin-inline-end: 4px;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsl-toggle-ghost { visibility: hidden; pointer-events: none; }
/* C: a guide rail for every ancestor level the row is indented through. */
[data-row-key^="session:"] {
  --dsl-rail: color-mix(in srgb, var(--dsw-alias-label-tertiary, #8a8f98) 35%, transparent);
  background-image: repeating-linear-gradient(
    to right,
    transparent 0 13px,
    var(--dsl-rail) 13px 14px
  );
  background-repeat: no-repeat;
  background-origin: border-box;
  background-position-x: calc(var(--dsh-sidebar-row-padding, 12px) + var(--dsh-workspace-indent, 0px));
  background-size: calc(max(0px, (var(--dsl-depth, 0) - 1) * 14px)) 100%;
}
/* D: hovering a descendant lights up its whole ancestor chain. */
.dsl-ancestor {
  background-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #2563eb) 12%, transparent);
}
`

    let disposed = false
    let applying = false
    let queued = false
    let observer = null
    let styleEl = null
    let applyTimer = 0
    let saveTimer = 0
    let stateLoaded = false
    let state = { version: 1, order: {}, collapsed: [], detached: [], display: { numbers: true } }
    let hoveredSession = null
    let highlightedRows = []
    let lastFocusRefresh = 0
    let uiWorkspace = null
    const trees = new Map()
    const refetching = new Set()

    /**
     * Log one degradation without throwing at the caller.
     *
     * @param message - diagnostic text.
     * @param error - optional failure.
     */
    function warn(message, error) {
      console.warn(`[${MARK}] ${message}`, error === undefined ? '' : error)
    }

    /**
     * Discover workspace sections from their header rows.
     *
     * @returns `{ section, header, workspaceId }` per workspace header.
     */
    function workspaceSections() {
      const sections = []
      for (const header of document.querySelectorAll('[data-row-key^="workspace:"]')) {
        // Workspace headers may sit in a HoverCard span while the ungrouped
        // header does not; the section is always the tree/group child that owns
        // the header and its session rows.
        const section = sectionOfElement(header)
        if (section === null) continue
        const rawId = header.getAttribute('data-row-key')?.slice('workspace:'.length) ?? ''
        sections.push({ section, header, workspaceId: rawId === '' ? UNGROUPED_ID : rawId })
      }
      return sections
    }

    /**
     * The section an element belongs to: the node whose parent is the tree or a
     * nested workspace group.
     *
     * @param element - any sidebar element.
     * @returns section element or null.
     */
    function sectionOfElement(element) {
      let node = element.parentElement
      for (let depth = 0; node && depth < 6; depth += 1) {
        const parent = node.parentElement
        if (!parent) return node
        const role = parent.getAttribute('role')
        if (role === 'tree' || role === 'group') return node
        node = parent
      }
      return null
    }

    /**
     * Session rows that belong to exactly this section (nested workspaces excluded).
     *
     * @param section - workspace section element.
     * @returns session row elements in DOM order.
     */
    function sessionRowsIn(section) {
      return Array.from(section.querySelectorAll('[data-row-key^="session:"]')).filter(
        (row) => sectionOfElement(row) === section,
      )
    }

    /**
     * The flex item carrying `order` for one session row.
     *
     * @param row - session row element.
     * @param section - owning section.
     * @returns wrapper element (the row itself when it is a direct child).
     */
    function wrapperOf(row, section) {
      const parent = row.parentElement
      if (!parent || parent === section) return row
      return parent
    }

    /**
     * Session id encoded in a row's data attribute.
     *
     * @param row - session row element.
     * @returns session id or ''.
     */
    function sessionIdOf(row) {
      const key = row.getAttribute('data-row-key') ?? ''
      return key.startsWith('session:') ? key.slice('session:'.length) : ''
    }

    /**
     * Workspace id of one workspace section element.
     *
     * @param section - element carrying `data-dsl-section`.
     * @returns workspace id or null.
     */
    function workspaceIdOfSection(section) {
      const header = section.querySelector('[data-row-key^="workspace:"]')
      const key = header?.getAttribute('data-row-key') ?? ''
      if (!key.startsWith('workspace:')) return null
      const id = key.slice('workspace:'.length)
      return id === '' ? UNGROUPED_ID : id
    }

    /**
     * Session id carried by one removed DOM node, if any.
     *
     * @param node - removed node.
     * @returns session id or null.
     */
    function sessionIdInNode(node) {
      if (!(node instanceof Element)) return null
      const row = node.matches('[data-row-key^="session:"]')
        ? node
        : node.querySelector('[data-row-key^="session:"]')
      return row === null ? null : sessionIdOf(row) || null
    }

    /**
     * Load one section's lineage once and cache it. The ungrouped bucket has no
     * backing workspace, so it carries the loose session ids the caller renders
     * and refetches when that rendered set changes.
     *
     * @param workspaceId - DSH workspace id or the ungrouped key.
     * @param sessionIds - rendered loose ids for the ungrouped bucket.
     * @returns `{ sessions, byId }`.
     */
    async function ensureTree(workspaceId, sessionIds) {
      const cached = trees.get(workspaceId)
      const idsKey = sessionIds === undefined ? null : [...sessionIds].sort().join(',')
      if (cached !== undefined && (cached.idsKey ?? null) === idsKey) return cached
      const params = new URLSearchParams({ workspaceId })
      if (sessionIds !== undefined) params.set('ids', sessionIds.join(','))
      const response = await fetch(`${TREE_PATH}?${params.toString()}`, {
        credentials: 'same-origin',
      })
      if (!response.ok) throw new Error(`lineage HTTP ${response.status}`)
      const body = await response.json()
      const sessions = Array.isArray(body?.sessions) ? body.sessions : []
      const entry = { sessions, byId: new Map(sessions.map((item) => [item.id, item])), idsKey }
      trees.set(workspaceId, entry)
      return entry
    }

    /**
     * Drop one cached tree and apply again after the debounce delay, so a fresh
     * fork (a row the cached tree does not know yet) ends up under its parent.
     *
     * @param workspaceId - workspace whose cache is stale.
     */
    function refetchWorkspace(workspaceId) {
      if (refetching.has(workspaceId)) return
      refetching.add(workspaceId)
      setTimeout(() => {
        trees.delete(workspaceId)
        refetching.delete(workspaceId)
        scheduleApply()
      }, REFETCH_DELAY_MS)
    }

    /**
     * Load the persisted display state once.
     */
    async function ensureState() {
      if (stateLoaded) return
      stateLoaded = true
      try {
        const response = await fetch(STATE_PATH, { credentials: 'same-origin' })
        if (!response.ok) throw new Error(`state HTTP ${response.status}`)
        const body = await response.json()
        if (body && typeof body === 'object') {
          state = {
            version: 1,
            order: body.order && typeof body.order === 'object' ? body.order : {},
            collapsed: Array.isArray(body.collapsed) ? body.collapsed : [],
            detached: Array.isArray(body.detached) ? body.detached : [],
            display: { numbers: body.display?.numbers !== false },
          }
        }
      } catch (error) {
        warn('could not load display state', error)
      }
    }

    /**
     * Persist the display state.
     */
    async function saveState() {
      try {
        const response = await fetch(STATE_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ state }),
        })
        if (!response.ok) throw new Error(`state HTTP ${response.status}`)
      } catch (error) {
        warn('could not save display state', error)
      }
    }

    /**
     * Schedule one debounced state save.
     */
    function scheduleSave() {
      if (disposed) return
      clearTimeout(saveTimer)
      saveTimer = setTimeout(() => void saveState(), SAVE_DEBOUNCE_MS)
    }

    /**
     * Sessions whose edge to their inferred parent is ignored in the display
     * tree (they render one level higher, next to that parent).
     *
     * @returns detached session ids.
     */
    function detachedIds() {
      return new Set(Array.isArray(state.detached) ? state.detached : [])
    }

    /**
     * Ensure the collapse control slot of one row. Every row gets one slot so
     * sibling text starts in the same column; rows without children get an
     * invisible, non-interactive placeholder instead of a toggle.
     *
     * @param row - session row element.
     * @param sessionId - session id.
     * @param hasChildren - whether the lineage gives this session children.
     * @param isCollapsed - whether this session's subtree is collapsed.
     */
    function ensureToggle(row, sessionId, hasChildren, isCollapsed) {
      const labels = uiText()
      const glyph = isCollapsed ? '▸' : '▾'
      let element = row.querySelector(':scope > .dsl-toggle')
      const isButton = element !== null && element !== undefined && element.tagName === 'BUTTON'
      if (element !== null && element !== undefined && hasChildren === isButton) {
        if (hasChildren) {
          element.textContent = glyph
          element.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true')
          element.setAttribute('aria-label', isCollapsed ? labels.expand : labels.collapse)
        }
        return
      }
      element?.remove()
      element = document.createElement(hasChildren ? 'button' : 'span')
      element.className = hasChildren ? 'dsl-toggle' : 'dsl-toggle dsl-toggle-ghost'
      if (hasChildren) {
        element.type = 'button'
        element.textContent = glyph
        element.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true')
        element.setAttribute('aria-label', isCollapsed ? labels.expand : labels.collapse)
        const stop = (event) => {
          event.preventDefault()
          event.stopPropagation()
        }
        element.addEventListener('mousedown', stop)
        element.addEventListener('dblclick', stop)
        element.addEventListener('click', (event) => {
          stop(event)
          toggleCollapsed(sessionId)
        })
      } else {
        element.setAttribute('aria-hidden', 'true')
      }
      const first = row.firstElementChild
      if (first === null) row.append(element)
      else first.after(element)
    }

    /**
     * Whether hierarchy numbers are currently displayed.
     *
     * @returns true when numbers are on (the default).
     */
    function numbersEnabled() {
      return state.display?.numbers !== false
    }

    /**
     * Ensure the hierarchy number prefix of one row (`1.` / `3.1` / `3.1.1`).
     *
     * @param row - session row element.
     * @param number - number to display, or null to remove the prefix.
     */
    function ensureNumber(row, number) {
      let element = row.querySelector(':scope > .dsl-number')
      if (number === null) {
        element?.remove()
        return
      }
      if (element !== null && element !== undefined) {
        if (element.textContent !== number) element.textContent = number
        return
      }
      element = document.createElement('span')
      element.className = 'dsl-number'
      element.textContent = number
      const toggle = row.querySelector(':scope > .dsl-toggle')
      if (toggle !== null && toggle !== undefined) {
        toggle.after(element)
        return
      }
      const first = row.firstElementChild
      if (first === null) row.append(element)
      else first.after(element)
    }

    /**
     * Toggle one session's subtree visibility.
     *
     * @param sessionId - session id.
     */
    function toggleCollapsed(sessionId) {
      const collapsed = new Set(state.collapsed)
      if (collapsed.has(sessionId)) collapsed.delete(sessionId)
      else collapsed.add(sessionId)
      state = { ...state, collapsed: [...collapsed] }
      scheduleSave()
      void applyAll()
    }

    /**
     * Toggle the hierarchy-number prefix for every row.
     */
    function toggleNumbers() {
      state = { ...state, display: { numbers: !numbersEnabled() } }
      scheduleSave()
      void applyAll()
    }

    /**
     * Toggle one session's display-level detachment: detached rows render as a
     * sibling of their parent, and their subtree follows them.
     *
     * @param sessionId - session id.
     */
    function toggleDetached(sessionId) {
      const detached = detachedIds()
      const wasDetached = detached.has(sessionId)
      if (wasDetached) detached.delete(sessionId)
      else detached.add(sessionId)
      let order = state.order
      if (!wasDetached) {
        const placement = detachPlacement(sessionId, detached)
        if (placement !== null) order = { ...state.order, [placement.parentKey]: placement.ids }
      }
      state = { ...state, order, detached: [...detached] }
      scheduleSave()
      void applyAll()
    }

    /**
     * Order every direct child of one section, indent rows, apply collapse and
     * ensure toggles. Hierarchy numbers are assigned from the rows the sidebar
     * actually renders, so an archived (hidden) session leaves no gap.
     *
     * @param sectionEntry - `{ section, header, workspaceId }`.
     * @param plan - display plan for the workspace.
     * @param collapsed - set of collapsed session ids.
     * @returns session ids found in the DOM but missing from the plan.
     */
    function applySection(sectionEntry, plan, collapsed) {
      const { section, header } = sectionEntry
      // A HoverCard wraps real Workspace headers; the ungrouped header is a
      // direct child of the section and orders itself.
      const parent = header.parentElement
      const headerWrapper = parent === null || parent === section ? header : parent
      let fallbackOrder = plan.size + 10
      const unknown = []
      const rendered = []
      for (const child of Array.from(section.children)) {
        if (child === headerWrapper) {
          setStyle(child, 'order', '0')
          continue
        }
        if (child.getAttribute('role') === 'group') {
          setStyle(child, 'order', '1')
          continue
        }
        const row = child.getAttribute('data-row-key')?.startsWith('session:')
          ? child
          : child.querySelector('[data-row-key^="session:"]')
        if (row) {
          const id = sessionIdOf(row)
          const planned = plan.get(id)
          const wrapper = wrapperOf(row, section)
          if (planned === undefined) {
            setStyle(wrapper, 'order', String(fallbackOrder))
            fallbackOrder += 1
            removeStyle(wrapper, 'display')
            removeStyle(row, '--dsl-indent')
            removeStyle(row, '--dsl-depth')
            ensureToggle(row, id, false, false)
            ensureNumber(row, null)
            unknown.push(id)
            continue
          }
          rendered.push({ id, planned, row, wrapper })
          continue
        }
        if (child.querySelector('[data-row-key^="overflow:"]')) {
          setStyle(child, 'order', String(OVERFLOW_ORDER))
          continue
        }
        setStyle(child, 'order', '5')
      }
      const numbers = visibleNumbers(plan, new Set(rendered.map((item) => item.id)))
      for (const { id, planned, row, wrapper } of rendered) {
        setStyle(wrapper, 'order', String(10 + planned.orderIndex))
        setStyle(row, '--dsl-indent', `${planned.depth * INDENT_STEP}px`)
        setStyle(row, '--dsl-depth', String(planned.depth))
        if (planned.hidden) setStyle(wrapper, 'display', 'none')
        else removeStyle(wrapper, 'display')
        ensureToggle(row, id, planned.hasChildren, collapsed.has(id))
        ensureNumber(row, numbersEnabled() ? numbers.get(id) ?? null : null)
      }
      section.setAttribute('data-dsl-section', '')
      return unknown
    }

    /**
     * Find one session's display sibling group across cached trees. The group
     * is keyed by the display parent, so a detached session sits with its
     * parent's siblings.
     *
     * @param sessionId - session id.
     * @param detached - set of detached session ids.
     * @returns `{ entry, node, parentKey, inferredParent, siblings, index }` or null.
     */
    function locateSiblings(sessionId, detached = detachedIds()) {
      for (const entry of trees.values()) {
        const node = entry.byId.get(sessionId)
        if (node === undefined) continue
        const parents = displayParents(entry.sessions, detached)
        const parentKey = parents.get(sessionId) ?? ROOT_KEY
        const siblings = entry.sessions.filter((item) => (parents.get(item.id) ?? ROOT_KEY) === parentKey)
        siblings.sort(siblingComparator(parentKey, new Map(), state.order))
        const index = siblings.findIndex((item) => item.id === sessionId)
        const inferredParent = typeof node.parentId === 'string' && entry.byId.has(node.parentId)
          ? node.parentId
          : null
        return { entry, node, parentKey, inferredParent, siblings, index }
      }
      return null
    }

    /**
     * Sibling order to persist when a session is detached, so it renders
     * directly after the parent it just left even when that group already has
     * a manual order.
     *
     * @param sessionId - session being detached.
     * @param detached - detached set that already contains the session.
     * @returns `{ parentKey, ids }`, or null when the parent is not in the group.
     */
    function detachPlacement(sessionId, detached) {
      const located = locateSiblings(sessionId, detached)
      if (located === null || located.inferredParent === null) return null
      const ids = located.siblings.map((item) => item.id).filter((id) => id !== sessionId)
      const parentIndex = ids.indexOf(located.inferredParent)
      if (parentIndex < 0) return null
      ids.splice(parentIndex + 1, 0, sessionId)
      return { parentKey: located.parentKey, ids }
    }

    /**
     * Move one session one place inside its sibling group.
     *
     * @param sessionId - session id to move.
     * @param delta - -1 for up, +1 for down.
     */
    function moveSibling(sessionId, delta) {
      const located = locateSiblings(sessionId)
      if (located === null) return
      const { parentKey, siblings, index } = located
      const target = index + delta
      if (index < 0 || target < 0 || target >= siblings.length) return
      const ids = siblings.map((item) => item.id)
      const moved = ids[index]
      ids[index] = ids[target]
      ids[target] = moved
      state = { ...state, order: { ...state.order, [parentKey]: ids } }
      scheduleSave()
      void applyAll()
    }

    /**
     * Move one session to a fixed index inside its sibling group.
     *
     * @param sessionId - session id to move.
     * @param targetIndex - destination index in the sibling group.
     */
    function moveSiblingTo(sessionId, targetIndex) {
      const located = locateSiblings(sessionId)
      if (located === null) return
      const { parentKey, siblings, index } = located
      if (index < 0 || targetIndex < 0 || targetIndex >= siblings.length || targetIndex === index) return
      const ids = siblings.map((item) => item.id)
      const [moved] = ids.splice(index, 1)
      ids.splice(targetIndex, 0, moved)
      state = { ...state, order: { ...state.order, [parentKey]: ids } }
      scheduleSave()
      void applyAll()
    }

    /**
     * Actions for the Session 「…」/right-click menu.
     *
     * @param sessionId - clicked session id.
     * @returns menu actions (empty when the session is not in a cached tree).
     */
    function siblingActions(sessionId) {
      const located = locateSiblings(sessionId)
      if (located === null) return []
      const labels = uiText()
      const actions = []
      const parentId = located.inferredParent
      const workspace = uiWorkspace
      if (parentId !== null && workspace !== null && typeof workspace.openSession === 'function') {
        actions.push({
          id: 'lineage.open-parent',
          label: labels.openParent,
          run: () => {
            try {
              workspace.openSession(parentId)
            } catch (error) {
              warn('could not open parent session', error)
            }
          },
        })
      }
      if (located.inferredParent !== null) {
        const isDetached = detachedIds().has(sessionId)
        actions.push({
          id: isDetached ? 'lineage.attach' : 'lineage.detach',
          label: isDetached ? labels.attach : labels.detach,
          run: () => toggleDetached(sessionId),
        })
      }
      const last = located.siblings.length - 1
      if (last >= 1) {
        actions.push(
          {
            id: 'lineage.move-first',
            label: labels.moveFirst,
            disabled: located.index <= 0,
            run: () => moveSiblingTo(sessionId, 0),
          },
          {
            id: 'lineage.move-up',
            label: labels.moveUp,
            disabled: located.index <= 0,
            run: () => moveSibling(sessionId, -1),
          },
          {
            id: 'lineage.move-down',
            label: labels.moveDown,
            disabled: located.index >= last,
            run: () => moveSibling(sessionId, 1),
          },
          {
            id: 'lineage.move-last',
            label: labels.moveLast,
            disabled: located.index >= last,
            run: () => moveSiblingTo(sessionId, last),
          },
        )
      }
      actions.push({
        id: 'lineage.toggle-numbers',
        label: numbersEnabled() ? labels.hideNumbers : labels.showNumbers,
        run: toggleNumbers,
      })
      return actions
    }

    /**
     * Escape one session id for a CSS attribute selector.
     *
     * @param value - raw id.
     * @returns escaped id.
     */
    function cssEscape(value) {
      if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value)
      return String(value).replace(/["\\]/g, '\\$&')
    }

    /**
     * Row element of one session id.
     *
     * @param sessionId - session id.
     * @returns row element or null.
     */
    function rowOfSession(sessionId) {
      return document.querySelector(`[data-row-key="session:${cssEscape(sessionId)}"]`)
    }

    /**
     * Ancestor session ids of one session on the display tree.
     *
     * @param sessionId - session id.
     * @returns ancestor ids from parent upward.
     */
    function ancestorIdsOf(sessionId) {
      const detached = detachedIds()
      for (const entry of trees.values()) {
        if (!entry.byId.has(sessionId)) continue
        const parents = displayParents(entry.sessions, detached)
        const chain = []
        const seen = new Set([sessionId])
        let parentId = parents.get(sessionId) ?? null
        while (typeof parentId === 'string' && !seen.has(parentId)) {
          seen.add(parentId)
          chain.push(parentId)
          parentId = parents.get(parentId) ?? null
        }
        return chain
      }
      return []
    }

    /**
     * Remove the ancestor-chain highlight.
     */
    function clearAncestorHighlight() {
      for (const row of highlightedRows) row.classList.remove('dsl-ancestor')
      highlightedRows = []
      hoveredSession = null
    }

    /**
     * Highlight the ancestor chain of one hovered session row.
     *
     * @param sessionId - hovered session id.
     */
    function updateAncestorHighlight(sessionId) {
      if (sessionId === hoveredSession) return
      for (const row of highlightedRows) row.classList.remove('dsl-ancestor')
      highlightedRows = []
      hoveredSession = sessionId
      for (const id of ancestorIdsOf(sessionId)) {
        const row = rowOfSession(id)
        if (row === null) continue
        row.classList.add('dsl-ancestor')
        highlightedRows.push(row)
      }
    }

    /**
     * Delegated pointerover handler for the ancestor-chain highlight.
     *
     * @param event - pointer event.
     */
    function onPointerOver(event) {
      const row = event.target?.closest?.('[data-row-key^="session:"]')
      if (!row) return
      updateAncestorHighlight(sessionIdOf(row))
    }

    /**
     * Delegated pointerout handler for the ancestor-chain highlight.
     *
     * @param event - pointer event.
     */
    function onPointerOut(event) {
      const row = event.target?.closest?.('[data-row-key^="session:"]')
      if (!row) return
      const next = event.relatedTarget
      if (next && row.contains(next)) return
      clearAncestorHighlight()
    }

    /**
     * Drop manual order/collapse/detach entries for sessions no longer returned
     * by any loaded workspace. Only runs once every mounted workspace tree is
     * loaded, so a slow workspace never loses its saved order.
     */
    function pruneState() {
      const known = new Set()
      for (const entry of trees.values()) {
        for (const item of entry.sessions) known.add(item.id)
      }
      if (known.size === 0) return
      let changed = false
      const nextOrder = {}
      for (const [key, ids] of Object.entries(state.order)) {
        if (key !== ROOT_KEY && !known.has(key)) {
          changed = true
          continue
        }
        const filtered = Array.isArray(ids) ? ids.filter((id) => known.has(id)) : []
        if (!Array.isArray(ids) || filtered.length !== ids.length) changed = true
        nextOrder[key] = filtered
      }
      const nextCollapsed = state.collapsed.filter((id) => known.has(id))
      if (nextCollapsed.length !== state.collapsed.length) changed = true
      const nextDetached = state.detached.filter((id) => known.has(id))
      if (nextDetached.length !== state.detached.length) changed = true
      if (!changed) return
      state = { ...state, order: nextOrder, collapsed: nextCollapsed, detached: nextDetached }
      scheduleSave()
    }

    /**
     * Apply the current lineage to every mounted workspace section.
     */
    async function applyAll() {
      if (disposed || applying) {
        if (applying) queued = true
        return
      }
      applying = true
      try {
        await ensureState()
        const collapsed = new Set(state.collapsed)
        const detached = detachedIds()
        const sections = workspaceSections().map((entry) => ({
          ...entry,
          rows: sessionRowsIn(entry.section),
        }))
        await Promise.all(sections.map(async (entry) => {
          try {
            await ensureTree(
              entry.workspaceId,
              entry.workspaceId === UNGROUPED_ID
                ? entry.rows.map(sessionIdOf).filter((id) => id !== '')
                : undefined,
            )
          } catch (error) {
            warn(`workspace ${entry.workspaceId}: lineage unavailable`, error)
          }
        }))
        let allLoaded = sections.length > 0
        for (const entry of sections) {
          const tree = trees.get(entry.workspaceId)
          if (tree === undefined) allLoaded = false
          const rows = entry.rows
          const nativeRank = new Map(rows.map((row, index) => [sessionIdOf(row), index]))
          const plan = tree === undefined
            ? new Map()
            : computePlan(tree.sessions, { nativeRank, collapsed, detached, order: state.order })
          try {
            const unknown = applySection(entry, plan, collapsed)
            if (tree !== undefined && unknown.length > 0) refetchWorkspace(entry.workspaceId)
          } catch (error) {
            warn(`workspace ${entry.workspaceId}: apply failed`, error)
          }
        }
        if (allLoaded) pruneState()
      } catch (error) {
        warn('apply failed', error)
      } finally {
        applying = false
      }
      if (queued) {
        queued = false
        scheduleApply()
      }
    }

    /**
     * Coalesce DOM mutations into one apply.
     */
    function scheduleApply() {
      if (disposed) return
      clearTimeout(applyTimer)
      applyTimer = setTimeout(() => void applyAll(), APPLY_DEBOUNCE_MS)
    }

    /**
     * Observe the session list for rows React adds or replaces.
     *
     * The observer has to survive the sidebar being collapsed and expanded:
     * DSH unmounts the whole sidebar subtree there, so an observer bound to the
     * `[role="tree"]` element of the previous mount would go silent forever.
     * `document.body` is stable; every batch is filtered down to mutations that
     * touch the current tree (inside it, or on an ancestor that contains it), so
     * unrelated churn such as chat streaming does not trigger a re-apply.
     */
    function observe() {
      if (observer !== null) return
      observer = new MutationObserver((records) => {
        if (disposed) return
        const tree = document.querySelector('[role="tree"]')
        if (tree === null) return
        let relevant = false
        let removed = null
        for (const record of records) {
          if (record.type !== 'childList') continue
          const target = record.target
          const touchesTree = tree.contains(target)
            || (target instanceof Element && target.contains(tree))
          if (!touchesTree) continue
          if (record.addedNodes.length === 0 && record.removedNodes.length === 0) continue
          relevant = true
          if (removed !== null) continue
          for (const node of record.removedNodes) {
            const sessionId = sessionIdInNode(node)
            if (sessionId === null) continue
            const section = target instanceof Element ? target.closest('[data-dsl-section]') : null
            const workspaceId = section === null ? null : workspaceIdOfSection(section)
            if (workspaceId !== null) removed = { workspaceId, sessionId }
            break
          }
        }
        if (removed !== null) {
          const cached = trees.get(removed.workspaceId)
          if (cached !== undefined && cached.byId.has(removed.sessionId)) {
            // A row the cached tree knows disappeared natively (archive, move,
            // delete): the saved lineage may no longer be valid.
            refetchWorkspace(removed.workspaceId)
          }
        }
        if (relevant) scheduleApply()
      })
      observer.observe(document.body, { childList: true, subtree: true })
    }

    /**
     * Refresh cached trees when the page becomes visible again, so changes made
     * while the window was hidden (archive, move, delete) are picked up.
     */
    function onVisibilityRefresh() {
      if (disposed || document.visibilityState !== 'visible') return
      const now = Date.now()
      if (now - lastFocusRefresh < FOCUS_REFRESH_MS) return
      lastFocusRefresh = now
      for (const entry of workspaceSections()) refetchWorkspace(entry.workspaceId)
    }

    /**
     * Inject this plugin's stylesheet once.
     */
    function injectStyle() {
      if (styleEl !== null) return
      styleEl = document.createElement('style')
      styleEl.id = `${MARK}-style`
      styleEl.dataset.plugin = MARK
      styleEl.textContent = CSS
      document.head.append(styleEl)
    }

    /**
     * Remove every trace this plugin left in the page.
     */
    function cleanup() {
      disposed = true
      clearTimeout(applyTimer)
      clearTimeout(saveTimer)
      if (observer !== null) {
        observer.disconnect()
        observer = null
      }
      if (styleEl !== null) {
        styleEl.remove()
        styleEl = null
      }
      for (const toggle of document.querySelectorAll('.dsl-toggle')) toggle.remove()
      for (const number of document.querySelectorAll('.dsl-number')) number.remove()
      for (const section of document.querySelectorAll('[data-dsl-section]')) {
        for (const child of Array.from(section.children)) {
          child.style.removeProperty('order')
          child.style.removeProperty('display')
        }
        section.removeAttribute('data-dsl-section')
      }
      for (const row of document.querySelectorAll('[data-row-key^="session:"]')) {
        row.style.removeProperty('--dsl-indent')
        row.style.removeProperty('--dsl-depth')
        row.classList.remove('dsl-ancestor')
      }
      clearAncestorHighlight()
      uiWorkspace = null
      document.body.removeEventListener('pointerover', onPointerOver)
      document.body.removeEventListener('pointerout', onPointerOut)
      document.removeEventListener('visibilitychange', onVisibilityRefresh)
      if (window.__DSH_SESSION_LINEAGE_INSTANCE__ !== undefined) delete window.__DSH_SESSION_LINEAGE_INSTANCE__
    }

    /**
     * Mount the browser half.
     *
     * @param ctx - browser Cordis context.
     */
    function apply(ctx) {
      if (window.__DSH_SESSION_LINEAGE_INSTANCE__ !== undefined) {
        try {
          window.__DSH_SESSION_LINEAGE_INSTANCE__.dispose()
        } catch {
          /* a stale instance is simply replaced */
        }
      }
      if (!document.body) return
      injectStyle()
      observe()
      document.body.addEventListener('pointerover', onPointerOver)
      document.body.addEventListener('pointerout', onPointerOut)
      document.addEventListener('visibilitychange', onVisibilityRefresh)
      window.__DSH_SESSION_LINEAGE_INSTANCE__ = { dispose: cleanup, applyAll: () => void applyAll() }
      ctx.effect(() => () => cleanup(), `${MARK}: sidebar`)
      try {
        ctx.inject(['uiWorkspace'], (scope) => {
          uiWorkspace = scope.uiWorkspace ?? scope.get?.('uiWorkspace') ?? null
        })
      } catch (error) {
        warn('workspace navigation service unavailable', error)
      }
      try {
        ctx.inject(['contextMenus'], (scope) => {
          try {
            const menus = scope.contextMenus ?? scope.get?.('contextMenus')
            if (!menus || typeof menus.register !== 'function') return
            scope.effect(() => menus.register({
              id: 'lineage.sibling-order',
              target: 'session',
              order: 400,
              resolve: (target) => siblingActions(target?.sessionId),
            }), `${MARK}: session menu`)
          } catch (error) {
            warn('session menu registration failed', error)
          }
        })
      } catch (error) {
        warn('context menu service unavailable', error)
      }
      scheduleApply()
    }

    return { inject: [], apply }
  },
})

/**
 * Build the sibling comparator for one parent group: the saved manual order
 * first, then creation time, then the native DOM index as the last tie-break.
 *
 * @param parentKey - parent id or {@link ROOT_KEY}.
 * @param nativeRank - session id to native DOM index.
 * @param order - saved manual sibling order (`state.order`).
 * @returns comparator over lineage nodes.
 */
function siblingComparator(parentKey, nativeRank, order) {
  const manual = Array.isArray(order[parentKey]) ? order[parentKey] : []
  const manualRank = new Map(manual.map((id, index) => [id, index]))
  return (left, right) => {
    const leftManual = manualRank.get(left.id)
    const rightManual = manualRank.get(right.id)
    if (leftManual !== undefined || rightManual !== undefined) {
      const a = leftManual === undefined ? Number.POSITIVE_INFINITY : leftManual
      const b = rightManual === undefined ? Number.POSITIVE_INFINITY : rightManual
      if (a !== b) return a - b
    }
    const leftCreated = Number(left.createdAt)
    const rightCreated = Number(right.createdAt)
    if (leftCreated !== rightCreated) return leftCreated - rightCreated
    const a = nativeRank.get(left.id) ?? Number.POSITIVE_INFINITY
    const b = nativeRank.get(right.id) ?? Number.POSITIVE_INFINITY
    return a - b
  }
}

/**
 * Display parent of every session: normally the inferred parent, but a
 * detached session skips its parent and hangs under that parent's own display
 * parent instead (one level up, next to the parent). Detaching several sessions
 * composes; ids without a usable inferred parent stay roots.
 *
 * @param sessions - lineage nodes of one workspace or section.
 * @param detached - set of detached session ids.
 * @returns session id to display parent id (null for a root).
 */
function displayParents(sessions, detached) {
  const known = new Set(sessions.map((item) => item.id))
  const inferred = new Map()
  for (const node of sessions) {
    const parentId = typeof node.parentId === 'string' && known.has(node.parentId) ? node.parentId : null
    inferred.set(node.id, parentId)
  }
  const memo = new Map()
  const resolve = (id) => {
    if (memo.has(id)) return memo.get(id)
    const parentId = inferred.get(id) ?? null
    const result = parentId === null ? null : detached.has(id) ? resolve(parentId) : parentId
    memo.set(id, result)
    return result
  }
  const parents = new Map()
  for (const node of sessions) parents.set(node.id, resolve(node.id))
  return parents
}

/**
 * Preorder display plan: `sessionId -> { orderIndex, depth, hasChildren, hidden, parent }`.
 *
 * @param sessions - lineage nodes of one workspace or section.
 * @param options - `nativeRank`, `collapsed`, `detached` and the manual `order`.
 * @returns display plan map.
 */
function computePlan(sessions, { nativeRank, collapsed, detached, order }) {
  const plan = new Map()
  const parents = displayParents(sessions, detached)
  const childrenByParent = new Map()
  for (const node of sessions) {
    const key = parents.get(node.id) ?? ROOT_KEY
    const siblings = childrenByParent.get(key)
    if (siblings === undefined) childrenByParent.set(key, [node])
    else siblings.push(node)
  }
  let orderIndex = 0
  const visit = (node, depth, hidden) => {
    const children = childrenByParent.get(node.id) ?? []
    plan.set(node.id, {
      orderIndex,
      depth,
      hasChildren: children.length > 0,
      hidden,
      parent: parents.get(node.id) ?? null,
    })
    orderIndex += 1
    children.sort(siblingComparator(node.id, nativeRank, order))
    const childHidden = hidden || collapsed.has(node.id)
    for (const child of children) visit(child, depth + 1, childHidden)
  }
  const roots = childrenByParent.get(ROOT_KEY) ?? []
  roots.sort(siblingComparator(ROOT_KEY, nativeRank, order))
  for (const root of roots) visit(root, 0, false)
  return plan
}

/**
 * Hierarchy numbers for the rows actually rendered in one section. A row the
 * sidebar filtered out (an archived row while the archive filter hides it, a
 * row not mounted yet) keeps its display order but does not consume a number;
 * a rendered row whose parent is filtered out numbers as a root.
 *
 * @param plan - display plan for the workspace.
 * @param mounted - ids of the session rows present in the DOM.
 * @returns session id to its `1.` / `2.1` number.
 */
function visibleNumbers(plan, mounted) {
  const ordered = [...plan.entries()].sort((left, right) => left[1].orderIndex - right[1].orderIndex)
  const numbers = new Map()
  const nextOrdinal = new Map()
  for (const [id, node] of ordered) {
    if (!mounted.has(id)) continue
    const parentNumber = node.parent === null ? undefined : numbers.get(node.parent)
    if (parentNumber === undefined) {
      const ordinal = (nextOrdinal.get(null) ?? 0) + 1
      nextOrdinal.set(null, ordinal)
      numbers.set(id, `${ordinal}.`)
      continue
    }
    const ordinal = (nextOrdinal.get(node.parent) ?? 0) + 1
    nextOrdinal.set(node.parent, ordinal)
    const base = parentNumber.endsWith('.') ? parentNumber.slice(0, -1) : parentNumber
    numbers.set(id, `${base}.${ordinal}`)
  }
  return numbers
}

// Node tests import this file directly; the browser never sees this hook.
if (typeof window === 'undefined') {
  globalThis.__DSH_SESSION_LINEAGE_TEST__ = { computePlan, displayParents, siblingComparator, visibleNumbers }
}
