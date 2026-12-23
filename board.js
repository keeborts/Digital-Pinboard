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

  root.Pinboard = Object.freeze({ KEY, COLORS, NOTE_WIDTH, NOTE_HEIGHT, EDGE, MIN_ZOOM, MAX_ZOOM, scaleOf, zoomAt, offsetView, boardToScreen, screenToBoard, visible, reveal, nextPosition, raise, read, write, readView, writeView, createBackup, parseBackup, restoreBackup });
})(globalThis);
