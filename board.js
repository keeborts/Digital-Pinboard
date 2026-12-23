/* Small, dependency-free board model shared by the UI and tests. */
(function (root) {
  "use strict";
  const KEY = "digital-pinboard.board.v1";
  const COLORS = ["yellow", "cream", "pink", "green", "blue"];
  const NOTE_WIDTH = 240;
  const NOTE_HEIGHT = 232;
  const EDGE = 12;
  const MIN_ZOOM = 0.25;
  const MAX_ZOOM = 3;

  const finite = value => typeof value === "number" && Number.isFinite(value);
  function clampZoom(value) {
    return finite(value) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value)) : 1;
  }

  function scaleOf(view) {
    return finite(view.zoom) && view.zoom > 0 ? clampZoom(view.zoom) : 1;
  }

  // The camera uses world coordinates; input deltas use screen pixels.
  function offsetView(view, dx, dy) {
    const zoom = scaleOf(view);
    return { ...view, x: view.x + dx / zoom, y: view.y + dy / zoom };
  }

  function boardToScreen(view, point) {
    const zoom = scaleOf(view);
    return { x: (point.x - view.x) * zoom, y: (point.y - view.y) * zoom };
  }

  function screenToBoard(view, point) {
    const zoom = scaleOf(view);
    return { x: view.x + point.x / zoom, y: view.y + point.y / zoom };
  }

  // Preserve the world point underneath the cursor (or viewport center).
  function zoomAt(view, newZoom, anchor) {
    const zoom = clampZoom(newZoom);
    const point = screenToBoard(view, anchor);
    return { x: point.x - anchor.x / zoom, y: point.y - anchor.y / zoom, zoom };
  }

  // Keep the world point under the initial midpoint beneath the moving
  // midpoint of the two fingers, even when zoom reaches its limits.
  function pinchView(view, start, current) {
    const midpoint = pair => ({ x: (pair[0].x + pair[1].x) / 2, y: (pair[0].y + pair[1].y) / 2 });
    const distance = pair => Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y);
    const initial = midpoint(start), target = midpoint(current);
    const world = screenToBoard(view, initial);
    const zoom = clampZoom(scaleOf(view) * distance(current) / Math.max(distance(start), 1));
    return { x: world.x - target.x / zoom, y: world.y - target.y / zoom, zoom };
  }

  function homeView(view) {
    return { x: 0, y: 0, zoom: scaleOf(view) };
  }

  function nextPosition(notes, view) {
    const startX = view.left + EDGE + 10;
    const startY = view.top + EDGE + 10;
    const right = Math.max(startX, view.left + view.width - NOTE_WIDTH - EDGE);
    const bottom = view.top + view.height - NOTE_HEIGHT - EDGE;
    const overlaps = (x, y) => notes.some(n => x < n.x + NOTE_WIDTH + EDGE && x + NOTE_WIDTH + EDGE > n.x &&
      y < n.y + NOTE_HEIGHT + EDGE && y + NOTE_HEIGHT + EDGE > n.y);
    for (let y = startY; y <= bottom; y += NOTE_HEIGHT + 22) {
      for (let x = startX; x <= right; x += NOTE_WIDTH + 22) {
        if (!overlaps(x, y)) return { x, y };
      }
    }
    // Search nearby instead of jumping to the bottom of a distant cluster.
    let y = startY;
    while (overlaps(startX, y)) y += NOTE_HEIGHT + 24;
    return { x: startX, y };
  }

  function visible(view, note, width, height) {
    const screen = boardToScreen(view, note);
    const zoom = scaleOf(view);
    return screen.x + NOTE_WIDTH * zoom > 0 && screen.y + NOTE_HEIGHT * zoom > 0 && screen.x < width && screen.y < height;
  }

  function reveal(view, note, width, height) {
    const screen = boardToScreen(view, note);
    const zoom = scaleOf(view);
    const maxX = Math.max(EDGE, width - NOTE_WIDTH * zoom - EDGE);
    const maxY = Math.max(EDGE, height - NOTE_HEIGHT * zoom - EDGE);
    const targetX = Math.max(EDGE, Math.min(screen.x, maxX));
    const targetY = Math.max(EDGE, Math.min(screen.y, maxY));
    return offsetView(view, screen.x - targetX, screen.y - targetY);
  }

  function raise(notes, id) {
    const index = notes.findIndex(n => n.id === id);
    if (index < 0 || index === notes.length - 1) return false;
    notes.push(notes.splice(index, 1)[0]);
    return true;
  }

  function validateNotes(data) {
    if (!data || data.version !== 1 || !Array.isArray(data.notes)) throw new Error("Unrecognized board");
    const seen = new Set();
    return data.notes.map(n => {
      if (!n || typeof n.id !== "string" || !n.id || seen.has(n.id) || !COLORS.includes(n.color) ||
          typeof n.text !== "string" || !finite(n.x) || !finite(n.y)) {
        throw new Error("Invalid note");
      }
      seen.add(n.id);
      return { id: n.id, color: n.color, text: n.text, x: n.x, y: n.y };
    });
  }

  function read(storage) {
    const raw = storage.getItem(KEY);
    return raw === null ? [] : validateNotes(JSON.parse(raw));
  }

  const VIEW_KEY = KEY + ".view";
  function readView(storage) {
    const raw = storage.getItem(VIEW_KEY);
    if (raw === null) return { x: 0, y: 0, zoom: 1 };
    try {
      const view = JSON.parse(raw);
      if (view && finite(view.x) && finite(view.y)) return { x: view.x, y: view.y, zoom: scaleOf(view) };
    } catch { /* Invalid camera data must not prevent notes from loading. */ }
    return { x: 0, y: 0, zoom: 1 };
  }

  function writeView(storage, view) {
    storage.setItem(VIEW_KEY, JSON.stringify(view));
  }

  function write(storage, notes) {
    storage.setItem(KEY, JSON.stringify({ version: 1, notes }));
  }

  const BACKUP_FORMAT = "digital-pinboard-backup";
  function createBackup(notes, view) {
    return JSON.stringify({ format: BACKUP_FORMAT, version: 1, notes, view: { x: view.x, y: view.y, zoom: scaleOf(view) } }, null, 2);
  }

  function parseBackup(raw) {
    const data = JSON.parse(raw);
    if (!data || data.format !== BACKUP_FORMAT) throw new Error("Unrecognized backup");
    const notes = validateNotes(data);
    const view = data.view;
    if (!view || !finite(view.x) || !finite(view.y) || !finite(view.zoom) ||
        view.zoom < MIN_ZOOM || view.zoom > MAX_ZOOM) throw new Error("Invalid backup view");
    return { notes, view: { x: view.x, y: view.y, zoom: view.zoom } };
  }

  // Commit notes first (a failed setItem leaves the previous value unchanged).
  // The independent camera is best-effort, so a failed view write cannot
  // discard the restored notes or make the UI claim the import was not saved.
  function restoreBackup(storage, backup) {
    write(storage, backup.notes);
    try { writeView(storage, backup.view); }
    catch { return false; }
    return true;
  }

  // v2 uses a single atomic record for all pages, cameras and active page.
  // The original v1 keys remain untouched, including after migration.
  const WORKSPACE_KEY = "digital-pinboard.workspace.v2";
  const PWA_WORKSPACE_KEY = "digital-pinboard.pwa.workspace.v2";
  function workspaceKeyForMode(mode, standalone = false) {
    return mode === "app" || standalone ? PWA_WORKSPACE_KEY : WORKSPACE_KEY;
  }
  function assertWorkspaceKey(key) {
    if (key !== WORKSPACE_KEY && key !== PWA_WORKSPACE_KEY) throw new Error("Invalid workspace key");
  }
  const HOME_PAGE_ID = "home";
  const defaultView = () => ({ x: 0, y: 0, zoom: 1 });
  function workspaceFromBoard(notes = [], view = defaultView()) {
    return { version: 2, activePageId: HOME_PAGE_ID, pages: [{ id: HOME_PAGE_ID, parentId: null, name: "Home", notes, view }] };
  }

  function validateView(view) {
    if (!view || !finite(view.x) || !finite(view.y) || !finite(view.zoom) ||
        view.zoom < MIN_ZOOM || view.zoom > MAX_ZOOM) throw new Error("Invalid page view");
    return { x: view.x, y: view.y, zoom: view.zoom };
  }

  function validPageName(name) {
    return typeof name === "string" && !!name.trim() && name.length <= 100;
  }

  function validateWorkspace(data) {
    if (!data || data.version !== 2 || !Array.isArray(data.pages) || !data.pages.length) throw new Error("Invalid workspace");
    const byId = new Map();
    const pages = data.pages.map(page => {
      if (!page || typeof page.id !== "string" || !page.id || byId.has(page.id) ||
          !(page.parentId === null || typeof page.parentId === "string") || !validPageName(page.name)) throw new Error("Invalid page");
      const clean = { id: page.id, parentId: page.parentId, name: page.name.trim(),
        notes: validateNotes({ version: 1, notes: page.notes }), view: validateView(page.view) };
      byId.set(clean.id, clean);
      return clean;
    });
    if (!byId.has(data.activePageId)) throw new Error("Invalid active page");
    // Resolve parent chains iteratively to reject cycles and orphan pages, even
    // when an imported hierarchy is extremely deep. Each page is visited once.
    const resolved = new Set();
    for (const page of pages) {
      let id = page.id;
      const path = new Set();
      while (id !== null && !resolved.has(id)) {
        if (path.has(id) || !byId.has(id)) throw new Error("Invalid page hierarchy");
        path.add(id);
        id = byId.get(id).parentId;
      }
      for (const id of path) resolved.add(id);
    }
    return { version: 2, activePageId: data.activePageId, pages };
  }

  function activePage(workspace) {
    return workspace.pages.find(page => page.id === workspace.activePageId);
  }

  function readWorkspace(storage, key = WORKSPACE_KEY) {
    assertWorkspaceKey(key);
    const raw = storage.getItem(key);
    if (raw !== null) return validateWorkspace(JSON.parse(raw));
    // Only the browser workspace may migrate old single-board data. A newly
    // installed app must start empty, even when it shares the browser profile.
    return key === PWA_WORKSPACE_KEY ? workspaceFromBoard() : workspaceFromBoard(read(storage), readView(storage));
  }

  function writeWorkspace(storage, workspace, key = WORKSPACE_KEY) {
    assertWorkspaceKey(key);
    storage.setItem(key, JSON.stringify(workspace));
  }

  function addPage(workspace, id, name, parentId = null) {
    if (!validPageName(name) || typeof id !== "string" || !id || workspace.pages.some(page => page.id === id) ||
        (parentId !== null && !workspace.pages.some(page => page.id === parentId))) throw new Error("Invalid new page");
    const page = { id, parentId, name: name.trim(), notes: [], view: defaultView() };
    workspace.pages.push(page);
    return page;
  }

  // Preorder tree traversal, in creation order, with no recursive stack limit.
  function pageTree(workspace) {
    const children = new Map();
    for (const page of workspace.pages) {
      if (!children.has(page.parentId)) children.set(page.parentId, []);
      children.get(page.parentId).push(page);
    }
    const result = [], stack = (children.get(null) || []).slice().reverse().map(page => ({ page, depth: 0 }));
    while (stack.length) {
      const item = stack.pop();
      result.push(item);
      const nested = children.get(item.page.id) || [];
      for (let i = nested.length - 1; i >= 0; i--) stack.push({ page: nested[i], depth: item.depth + 1 });
    }
    return result;
  }

  // Deletion is planned without mutating the live workspace. A parent and its
  // descendants are one subtree; preserve an active page outside the subtree.
  function planPageDeletion(workspace, id) {
    const tree = pageTree(workspace);
    const start = tree.findIndex(({ page }) => page.id === id);
    if (start < 0) throw new Error("Unknown page");
    const { page: target, depth } = tree[start];
    const removed = new Set([id]);
    let noteCount = target.notes.length;
    for (let i = start + 1; i < tree.length && tree[i].depth > depth; i++) {
      removed.add(tree[i].page.id);
      noteCount += tree[i].page.notes.length;
    }
    const pages = workspace.pages.filter(page => !removed.has(page.id));
    let nextWorkspace = null;
    if (pages.length) {
      const activePageId = removed.has(workspace.activePageId)
        ? target.parentId ?? pages.find(page => page.parentId === null).id
        : workspace.activePageId;
      nextWorkspace = { ...workspace, activePageId, pages };
    }
    return { pageCount: removed.size, noteCount, nextWorkspace };
  }

  function createWorkspaceBackup(workspace) {
    return JSON.stringify({ format: BACKUP_FORMAT, ...workspace }, null, 2);
  }

  function parseWorkspaceBackup(raw) {
    const data = JSON.parse(raw);
    if (!data || data.format !== BACKUP_FORMAT) throw new Error("Unrecognized backup");
    if (data.version === 1) {
      const legacy = parseBackup(raw);
      return workspaceFromBoard(legacy.notes, legacy.view);
    }
    return validateWorkspace(data);
  }

  root.Pinboard = Object.freeze({ KEY, COLORS, NOTE_WIDTH, NOTE_HEIGHT, EDGE, MIN_ZOOM, MAX_ZOOM, scaleOf, zoomAt, offsetView, boardToScreen, screenToBoard, visible, reveal, nextPosition, raise, read, write, readView, writeView, createBackup, parseBackup, restoreBackup, pinchView, homeView, WORKSPACE_KEY, PWA_WORKSPACE_KEY, workspaceKeyForMode, workspaceFromBoard, validateWorkspace, validPageName, activePage, readWorkspace, writeWorkspace, addPage, pageTree, planPageDeletion, createWorkspaceBackup, parseWorkspaceBackup });
})(globalThis);
