(function () {
  "use strict";
  const model = window.Pinboard;
  // The manifest launches ?mode=app. The standalone fallback also supports
  // installation flows that launch the original page instead of start_url.
  const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const workspaceKey = model.workspaceKeyForMode(new URLSearchParams(location.search).get("mode"), standalone);
  const isPwa = workspaceKey === model.PWA_WORKSPACE_KEY;
  const workspaceLabel = isPwa ? "installed app" : "browser";
  const board = document.getElementById("board");
  const viewport = document.getElementById("board-viewport");
  const surface = document.getElementById("cork-surface");
  const status = document.getElementById("save-status");
  const message = document.getElementById("save-message");
  const source = document.querySelector(".paper-choice");
  const zoomIn = document.getElementById("zoom-in");
  const zoomOut = document.getElementById("zoom-out");
  const zoomReset = document.getElementById("zoom-reset");
  const exportButton = document.getElementById("export-board");
  const importButton = document.getElementById("import-board");
  const backupFile = document.getElementById("backup-file");
  const homeButton = document.getElementById("home-view");
  const pageButton = document.getElementById("page-button");
  const pageName = document.getElementById("page-name");
  const pagePanel = document.getElementById("page-panel");
  const pageList = document.getElementById("page-list");
  const pageForm = document.getElementById("page-form");
  const pageInput = document.getElementById("page-input");
  const deletePageButton = document.getElementById("delete-page");
  const cards = new Map();
  let workspace = model.workspaceFromBoard();
  let notes = model.activePage(workspace).notes;
  let view = model.activePage(workspace).view;
  let pageAction = null;
  let storage;
  let loadFailed = false;
  let needsMigration = false;
  let fallbackId = 0;
  let statusTimer;

  function report(text = "", kind = "error") {
    clearTimeout(statusTimer);
    if (message.textContent !== text) message.textContent = text;
    status.dataset.kind = kind;
    status.hidden = !text;
    if (text && kind === "success") statusTimer = setTimeout(() => report(), 3500);
  }
  try {
    storage = window.localStorage;
    needsMigration = storage.getItem(workspaceKey) === null;
    workspace = model.readWorkspace(storage, workspaceKey);
    notes = model.activePage(workspace).notes;
    view = model.activePage(workspace).view;
  } catch {
    loadFailed = true;
    report("Saved board unavailable; changes stay in this tab.");
  }

  function syncActivePage() {
    const page = model.activePage(workspace);
    page.notes = notes;
    page.view = view;
  }

  function save() {
    syncActivePage();
    if (loadFailed) return;
    try {
      model.writeWorkspace(storage, workspace, workspaceKey);
      report();
    } catch {
      report("Not saved — browser storage is unavailable. Export a backup to keep your changes.");
    }
  }

  function saveView() { save(); }

  function makeId() {
    return window.crypto?.randomUUID?.() || Date.now().toString(36) + "-" + (++fallbackId) + "-" + Math.random().toString(36).slice(2);
  }

  function renderPages() {
    const active = model.activePage(workspace);
    pageName.textContent = active.name;
    pageButton.setAttribute("aria-label", "Pages — " + active.name);
    const canDelete = !!model.planPageDeletion(workspace, active.id).nextWorkspace && !loadFailed;
    deletePageButton.disabled = !canDelete;
    deletePageButton.title = loadFailed ? "Saved workspace unavailable" : canDelete ? "Delete current page and its subpages" : "Keep at least one page";
    pageList.replaceChildren();
    for (const { page, depth } of model.pageTree(workspace)) {
      const button = document.createElement("button");
      button.className = "page-row";
      button.type = "button";
      button.dataset.pageId = page.id;
      button.style.paddingLeft = 8 + Math.min(depth, 8) * 13 + "px";
      if (page.id === active.id) button.setAttribute("aria-current", "page");
      button.setAttribute("aria-label", page.name + (depth ? ", nested page, level " + (depth + 1) : ", top-level page"));
      const mark = document.createElement("span");
      mark.textContent = depth ? "↳" : "▪";
      mark.setAttribute("aria-hidden", "true");
      const name = document.createElement("span");
      name.textContent = page.name;
      button.append(mark, name);
      button.addEventListener("click", () => {
        if (interactionBusy()) return;
        activatePage(page.id);
        pagePanel.hidePopover();
      });
      pageList.append(button);
    }
  }

  function interactionBusy() {
    return drag || pointers.size || board.querySelector(".is-moving");
  }

  function renderActivePage() {
    for (const card of cards.values()) card.remove();
    cards.clear();
    const page = model.activePage(workspace);
    notes = page.notes;
    view = page.view;
    notes.forEach(makeCard);
    updateLayers();
    renderView();
    renderPages();
  }

  function activatePage(id) {
    syncActivePage();
    workspace.activePageId = id;
    renderActivePage();
    save();
  }

  function closePageForm() {
    pageAction = null;
    pageForm.hidden = true;
    pageInput.value = "";
  }

  function showPageForm(action) {
    if (interactionBusy()) return;
    pageAction = action;
    const active = model.activePage(workspace);
    document.getElementById("page-form-label").textContent = action === "rename" ? "Rename page" : action === "child" ? "Subpage of " + active.name : "New page name";
    pageInput.value = action === "rename" ? active.name : "";
    pageInput.setCustomValidity("");
    pageForm.hidden = false;
    pageInput.focus();
    pageInput.select();
  }
  document.getElementById("new-page").addEventListener("click", () => showPageForm("root"));
  document.getElementById("new-subpage").addEventListener("click", () => showPageForm("child"));
  document.getElementById("rename-page").addEventListener("click", () => showPageForm("rename"));
  deletePageButton.addEventListener("click", () => {
    if (interactionBusy() || loadFailed) return;
    syncActivePage();
    const page = model.activePage(workspace);
    const plan = model.planPageDeletion(workspace, page.id);
    if (!plan.nextWorkspace) return; // Never delete the only remaining tree.
    const subpages = plan.pageCount - 1;
    const descendants = subpages ? " and its " + subpages + " subpage(s)" : "";
    if (!window.confirm("Delete \"" + page.name + "\"" + descendants + "?\n\n" +
      "This permanently removes " + plan.pageCount + " page(s) and " + plan.noteCount + " note(s). Export a backup first if you want to keep them.")) return;
    try { model.writeWorkspace(storage, plan.nextWorkspace, workspaceKey); }
    catch {
      report("Page could not be deleted — your current pages are unchanged.");
      return;
    }
    workspace = plan.nextWorkspace;
    closePageForm();
    renderActivePage();
    pagePanel.hidePopover();
    report("Deleted " + plan.pageCount + " page(s).", "success");
  });
  document.getElementById("cancel-page").addEventListener("click", closePageForm);
  pageInput.addEventListener("input", () => pageInput.setCustomValidity(""));
  pagePanel.addEventListener("toggle", event => { if (event.newState === "closed") closePageForm(); });
  pageForm.addEventListener("submit", event => {
    event.preventDefault();
    if (!pageAction || interactionBusy()) return;
    const name = pageInput.value.trim();
    if (!model.validPageName(name)) {
      pageInput.setCustomValidity("Enter a page name (1–100 characters).");
      pageInput.reportValidity();
      return;
    }
    if (pageAction === "rename") {
      model.activePage(workspace).name = name;
      renderPages();
      save();
    } else {
      const parentId = pageAction === "child" ? workspace.activePageId : null;
      const page = model.addPage(workspace, makeId(), name, parentId);
      activatePage(page.id);
    }
    closePageForm();
    pagePanel.hidePopover();
  });

  function updatePosition(note, card) {
    const screen = model.boardToScreen(view, note);
    card.hidden = !card.classList.contains("is-moving") && !model.visible(view, note, viewport.clientWidth, viewport.clientHeight);
    if (!card.hidden) {
      card.style.left = screen.x + "px";
      card.style.top = screen.y + "px";
      card.style.transform = "scale(" + model.scaleOf(view) + ")";
    }
  }

  function renderView() {
    // Loop the texture, not the DOM: the viewport never needs to grow physically.
    const zoom = model.scaleOf(view);
    board.style.backgroundSize = 680 * zoom + "px " + 680 * zoom + "px";
    board.style.backgroundPosition = (-view.x % 680) * zoom + "px " + (-view.y % 680) * zoom + "px";
    notes.forEach(note => updatePosition(note, cards.get(note.id)));
    zoomReset.textContent = Math.round(zoom * 100) + "%";
    zoomReset.setAttribute("aria-label", "Reset zoom to 100 percent. Current zoom " + Math.round(zoom * 100) + " percent");
    zoomIn.disabled = zoom >= model.MAX_ZOOM;
    zoomOut.disabled = zoom <= model.MIN_ZOOM;
  }

  function setView(next, persist = true) {
    view = next;
    renderView();
    if (persist) saveView();
  }

  function pointerOnBoard(event) {
    const rect = viewport.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function centerOfBoard() {
    return { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 };
  }

  function changeZoom(zoom, anchor = centerOfBoard()) {
    if (!interactionBusy()) setView(model.zoomAt(view, zoom, anchor));
  }

  homeButton.addEventListener("click", () => { if (!interactionBusy()) setView(model.homeView(view)); });
  zoomIn.addEventListener("click", () => changeZoom(model.scaleOf(view) * 1.25));
  zoomOut.addEventListener("click", () => changeZoom(model.scaleOf(view) / 1.25));
  zoomReset.addEventListener("click", () => changeZoom(1));

  function updateLayers() {
    notes.forEach((note, i) => { cards.get(note.id).style.zIndex = i + 1; });
  }

  function raise(note) {
    if (model.raise(notes, note.id)) {
      updateLayers();
      save();
    }
  }

  function makeCard(note) {
    const card = document.createElement("article");
    card.className = "note paper-" + note.color;
    card.setAttribute("aria-label", note.color + " note");
    const head = document.createElement("div");
    head.className = "note-head";
    const grab = document.createElement("button");
    grab.className = "grab";
    grab.type = "button";
    grab.setAttribute("aria-label", "Move " + note.color + " note with arrow keys or drag");
    grab.title = "Drag to move · Arrow keys to nudge";
    const pin = document.createElement("span");
    pin.className = "pin";
    pin.setAttribute("aria-hidden", "true");
    grab.append(pin);
    const remove = document.createElement("button");
    remove.className = "delete-note";
    remove.type = "button";
    const tear = document.createElement("span");
    tear.className = "tear-icon";
    tear.setAttribute("aria-hidden", "true");
    remove.append(tear);
    remove.title = "Tear off note";
    remove.setAttribute("aria-label", "Tear off " + note.color + " note");
    head.append(grab, remove);
    const text = document.createElement("textarea");
    text.className = "note-text";
    text.setAttribute("aria-label", "Text of " + note.color + " note");
    text.placeholder = "Write something…";
    text.value = note.text;
    card.append(head, text);
    cards.set(note.id, card);
    board.append(card);
    updatePosition(note, card);

    card.addEventListener("focusin", () => raise(note));
    text.addEventListener("input", () => { note.text = text.value; save(); });
    remove.addEventListener("click", () => {
      if (note.text.trim() && !window.confirm("Tear off this note?")) return;
      notes = notes.filter(n => n.id !== note.id);
      cards.delete(note.id);
      card.remove();
      updateLayers();
      save();
      source.focus({ preventScroll: true });
    });

    let move = null;
    grab.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0 || move || pointers.size || drag) return;
      event.preventDefault();
      grab.focus({ preventScroll: true });
      raise(note);
      grab.setPointerCapture(event.pointerId);
      const pointer = model.screenToBoard(view, pointerOnBoard(event));
      move = { pointerId: event.pointerId, offsetX: note.x - pointer.x, offsetY: note.y - pointer.y };
      card.classList.add("is-moving");
    });
    function moveTo(event) {
      if (!move || event.pointerId !== move.pointerId) return;
      const pointer = model.screenToBoard(view, pointerOnBoard(event));
      note.x = pointer.x + move.offsetX;
      note.y = pointer.y + move.offsetY;
      // Do not hide a captured note while the user is still dragging it.
      const screen = model.boardToScreen(view, note);
      card.style.left = screen.x + "px";
      card.style.top = screen.y + "px";
    }
    grab.addEventListener("pointermove", moveTo);
    function endMove(event) {
      if (!move || event.pointerId !== move.pointerId) return;
      if (event.type === "pointerup") moveTo(event);
      move = null;
      card.classList.remove("is-moving");
      // Even if released outside the viewport, keep the note reachable.
      view = model.reveal(view, note, viewport.clientWidth, viewport.clientHeight);
      renderView();
      save();
    }
    grab.addEventListener("pointerup", endMove);
    grab.addEventListener("pointercancel", endMove);
    grab.addEventListener("lostpointercapture", endMove);
    grab.addEventListener("keydown", event => {
      const deltas = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (!deltas[event.key]) return;
      event.preventDefault();
      const step = event.shiftKey ? 40 : 10;
      const [dx, dy] = deltas[event.key];
      note.x += dx * step / model.scaleOf(view);
      note.y += dy * step / model.scaleOf(view);
      view = model.reveal(view, note, viewport.clientWidth, viewport.clientHeight);
      renderView();
      save();
    });
    return text;
  }

  function addNote(color, position, revealNote = true) {
    const note = {
      id: makeId(),
      color, text: "", ...position
    };
    notes.push(note);
    if (revealNote) view = model.reveal(view, note, viewport.clientWidth, viewport.clientHeight);
    const text = makeCard(note);
    renderView();
    updateLayers();
    save();
    text.focus({ preventScroll: true });
  }
  function visibleBoard() {
    const zoom = model.scaleOf(view);
    return { left: view.x, top: view.y, width: viewport.clientWidth / zoom, height: viewport.clientHeight / zoom };
  }

  let drag = null;
  let suppressClick = false;
  const color = source.dataset.color;
  source.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0 || drag || pointers.size || board.querySelector(".is-moving")) return;
    event.preventDefault();
    source.focus({ preventScroll: true });
    suppressClick = false;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, ghost: null };
    source.setPointerCapture(event.pointerId);
  });
  source.addEventListener("pointermove", event => {
    if (!drag || drag.id !== event.pointerId) return;
    if (!drag.ghost && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) >= 6) {
      const ghost = document.createElement("div");
      ghost.className = "drag-ghost note paper-" + color;
      ghost.setAttribute("aria-hidden", "true");
      const pin = document.createElement("span");
      pin.className = "pin";
      ghost.append(pin);
      document.body.append(ghost);
      drag.ghost = ghost;
    }
    if (drag.ghost) {
      const zoom = model.scaleOf(view);
      drag.ghost.style.left = event.clientX - model.NOTE_WIDTH * zoom / 2 + "px";
      drag.ghost.style.top = event.clientY - 28 * zoom + "px";
      drag.ghost.style.transform = "scale(" + zoom + ") rotate(-3deg)";
    }
  });
  function finishDrag(event) {
    if (!drag || drag.id !== event.pointerId) return;
    const wasDragging = !!drag.ghost || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) >= 6;
    drag.ghost?.remove();
    drag = null;
    if (!wasDragging) return;
    suppressClick = true;
    if (event.type !== "pointerup") return;
    const rect = viewport.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom) return;
    if (document.elementFromPoint(event.clientX, event.clientY)?.closest(".paper-choice, .zoom-controls, .backup-controls, .info-button, .info-panel, .page-button, .page-panel")) return;
    const zoom = model.scaleOf(view);
    addNote(color, model.screenToBoard(view, { x: event.clientX - rect.left - model.NOTE_WIDTH * zoom / 2,
      y: event.clientY - rect.top - 28 * zoom }), false);
  }
  source.addEventListener("pointerup", finishDrag);
  source.addEventListener("pointercancel", finishDrag);
  source.addEventListener("lostpointercapture", finishDrag);
  source.addEventListener("click", event => {
    if (suppressClick && event.detail !== 0) { suppressClick = false; return; }
    addNote(color, model.nextPosition(notes, visibleBoard()));
  });

  // Wheel/trackpad and grabbing bare cork move a virtual camera, never the notes.
  viewport.addEventListener("wheel", event => {
    if (pointers.size || drag || board.querySelector(".is-moving")) { event.preventDefault(); return; }
    const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
    // Chromium trackpad pinch arrives as a modified wheel event.
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const delta = (event.deltaY || event.deltaX) * factor;
      changeZoom(model.scaleOf(view) * Math.exp(-delta * 0.0025), pointerOnBoard(event));
      return;
    }
    const editor = event.target.closest("textarea");
    if (editor && ((event.deltaY > 0 && editor.scrollTop + editor.clientHeight < editor.scrollHeight - 1) ||
      (event.deltaY < 0 && editor.scrollTop > 0))) return;
    event.preventDefault();
    const dx = (event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX) * factor;
    const dy = (event.shiftKey && !event.deltaX ? 0 : event.deltaY) * factor;
    setView(model.offsetView(view, dx, dy));
  }, { passive: false });

  // The cork owns its pointers, never the text editors or the paper controls.
  // Rebase whenever a finger enters/leaves so one-to-two-to-one transitions
  // never snap the camera. Save at gesture boundaries, not on every move.
  const pointers = new Map();
  let pointerKind = null;
  let gesture = null;
  function rebaseGesture() {
    gesture = pointers.size ? { start: { ...view }, points: [...pointers.values()] } : null;
    board.classList.toggle("is-panning", !!gesture);
  }
  surface.addEventListener("pointerdown", event => {
    if (event.button !== 0 || drag || board.querySelector(".is-moving") || pointers.size >= 2 || pointers.has(event.pointerId)) return;
    if (!pointers.size && !event.isPrimary) return;
    if (pointers.size && (pointerKind !== "touch" || event.pointerType !== "touch")) return;
    event.preventDefault();
    if (!pointers.size) {
      viewport.focus({ preventScroll: true });
      pointerKind = event.pointerType;
    }
    surface.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, pointerOnBoard(event));
    rebaseGesture();
  });
  function movePan(event) {
    if (!gesture || !pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, pointerOnBoard(event));
    const points = [...pointers.values()];
    if (points.length === 2) setView(model.pinchView(gesture.start, gesture.points, points), false);
    else setView(model.offsetView(gesture.start, gesture.points[0].x - points[0].x, gesture.points[0].y - points[0].y), false);
  }
  function endPan(event) {
    if (!pointers.has(event.pointerId)) return;
    if (event.type === "pointerup") movePan(event);
    pointers.delete(event.pointerId);
    rebaseGesture();
    if (!pointers.size) pointerKind = null;
    saveView();
  }
  surface.addEventListener("pointermove", movePan);
  surface.addEventListener("pointerup", endPan);
  surface.addEventListener("pointercancel", endPan);
  surface.addEventListener("lostpointercapture", endPan);
  window.addEventListener("pagehide", () => { if (pointers.size) saveView(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && pointers.size) saveView(); });
  viewport.addEventListener("keydown", event => {
    if (event.target !== viewport || event.ctrlKey || event.metaKey || interactionBusy()) return;
    const deltas = { ArrowLeft: [-90, 0], ArrowRight: [90, 0], ArrowUp: [0, -90], ArrowDown: [0, 90],
      PageUp: [0, -viewport.clientHeight], PageDown: [0, viewport.clientHeight] };
    if (event.key === "Home") {
      event.preventDefault();
      setView(model.homeView(view));
    } else if (event.key === "+" || event.key === "=" || event.key === "-" || event.key === "0") {
      event.preventDefault();
      changeZoom(event.key === "0" ? 1 : model.scaleOf(view) * (event.key === "-" ? 0.8 : 1.25));
    } else if (deltas[event.key]) {
      event.preventDefault();
      setView(model.offsetView(view, ...deltas[event.key]));
    }
  });

  exportButton.addEventListener("click", () => {
    try {
      syncActivePage();
      const backup = new Blob([model.createWorkspaceBackup(workspace)], { type: "application/json" });
      const url = URL.createObjectURL(backup);
      const link = document.createElement("a");
      link.href = url;
      link.download = "digital-pinboard-backup-" + (isPwa ? "app-" : "") + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
      document.body.append(link);
      try { link.click(); }
      finally {
        link.remove();
        // Safari and other browsers may read the Blob after the click returns.
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
    } catch { report("Could not export the board. Please try again."); }
  });

  importButton.addEventListener("click", () => backupFile.click());
  backupFile.addEventListener("change", async () => {
    const file = backupFile.files[0];
    backupFile.value = ""; // Permit selecting the same file again.
    if (!file) return;
    importButton.disabled = true;
    try {
      let backup;
      try { backup = model.parseWorkspaceBackup(await file.text()); }
      catch {
        report("Import failed — this is not a valid DigitalPinboard backup.");
        return;
      }
      if (interactionBusy()) {
        report("Finish moving the board or note, then try importing again.");
        return;
      }
      syncActivePage();
      const count = data => data.pages.reduce((total, page) => total + page.notes.length, 0);
      const warning = loadFailed ? " This also replaces any unreadable saved notes." : "";
      if (!window.confirm("Import " + backup.pages.length + " page(s) with " + count(backup) + " note(s)? This replaces ALL current pages in the " + workspaceLabel + " workspace (" +
        workspace.pages.length + " page(s), " + count(workspace) + " note(s))." + warning +
        "\n\nCancel and export a backup first if you want to keep them.")) return;
      try { model.writeWorkspace(storage, backup, workspaceKey); }
      catch {
        report("Import could not be saved — your current pages are unchanged.");
        return;
      }
      loadFailed = false;
      workspace = backup;
      closePageForm();
      renderActivePage();
      report("Backup restored — " + workspace.pages.length + " page(s), " + count(workspace) + " note(s).", "success");
    } finally { importButton.disabled = false; }
  });

  // Small mode label inside the existing information popover (no new chrome).
  const modeInfo = document.getElementById("workspace-mode");
  if (modeInfo) modeInfo.textContent = isPwa ? "Installed app workspace · separate from your browser" : "Browser workspace · separate from the installed app";
  renderActivePage();
  // Materialize the migrated workspace once; legacy keys are never deleted.
  if (!loadFailed && needsMigration) save();
  if ("ResizeObserver" in window) new ResizeObserver(renderView).observe(viewport);
  else window.addEventListener("resize", renderView);
  const workerURL = document.querySelector('link[rel="manifest"]');
  if (workerURL && window.isSecureContext && "serviceWorker" in navigator) {
    const script = new URL("sw.js", workerURL.href);
    navigator.serviceWorker.register(script.href, { scope: new URL("./", script).href })
      .catch(error => console.warn("Offline setup unavailable", error));
  }
})();
