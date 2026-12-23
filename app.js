(function () {
  "use strict";
  const model = window.Pinboard;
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
  const cards = new Map();
  let notes = [];
  let view = { x: 0, y: 0, zoom: 1 };
  let storage;
  let loadFailed = false;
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
    notes = model.read(storage);
    view = model.readView(storage);
  } catch {
    loadFailed = true;
    report("Saved board unavailable; changes stay in this tab.");
  }

  function save() {
    if (loadFailed) return;
    try {
      model.write(storage, notes);
      model.writeView(storage, view);
      report();
    } catch {
      report("Not saved — browser storage is unavailable.");
    }
  }

  function saveView() {
    if (loadFailed) return;
    try { model.writeView(storage, view); }
    catch { report("Board position could not be saved."); }
  }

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

  function setView(next) {
    view = next;
    renderView();
    saveView();
  }

  function pointerOnBoard(event) {
    const rect = viewport.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function centerOfBoard() {
    return { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 };
  }

  function changeZoom(zoom, anchor = centerOfBoard()) {
    setView(model.zoomAt(view, zoom, anchor));
  }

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
      if (!event.isPrimary || event.button !== 0 || move) return;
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
      id: window.crypto?.randomUUID?.() || Date.now().toString(36) + "-" + (++fallbackId) + "-" + Math.random().toString(36).slice(2),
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
    if (!event.isPrimary || event.button !== 0 || drag) return;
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
    if (document.elementFromPoint(event.clientX, event.clientY)?.closest(".paper-choice, .zoom-controls, .backup-controls, .info-button, .info-panel")) return;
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

  let pan = null;
  surface.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0 || pan) return;
    event.preventDefault();
    viewport.focus({ preventScroll: true });
    surface.setPointerCapture(event.pointerId);
    pan = { id: event.pointerId, x: event.clientX, y: event.clientY, start: { ...view } };
    board.classList.add("is-panning");
  });
  function movePan(event) {
    if (!pan || event.pointerId !== pan.id) return;
    setView(model.offsetView(pan.start, pan.x - event.clientX, pan.y - event.clientY));
  }
  function endPan(event) {
    if (!pan || event.pointerId !== pan.id) return;
    if (event.type === "pointerup") movePan(event);
    pan = null;
    board.classList.remove("is-panning");
  }
  surface.addEventListener("pointermove", movePan);
  surface.addEventListener("pointerup", endPan);
  surface.addEventListener("pointercancel", endPan);
  surface.addEventListener("lostpointercapture", endPan);
  viewport.addEventListener("keydown", event => {
    if (event.target !== viewport || event.ctrlKey || event.metaKey) return;
    const deltas = { ArrowLeft: [-90, 0], ArrowRight: [90, 0], ArrowUp: [0, -90], ArrowDown: [0, 90],
      PageUp: [0, -viewport.clientHeight], PageDown: [0, viewport.clientHeight] };
    if (event.key === "Home") {
      event.preventDefault();
      setView({ x: 0, y: 0, zoom: model.scaleOf(view) });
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
      const backup = new Blob([model.createBackup(notes, view)], { type: "application/json" });
      const url = URL.createObjectURL(backup);
      const link = document.createElement("a");
      link.href = url;
      link.download = "digital-pinboard-backup-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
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
      try { backup = model.parseBackup(await file.text()); }
      catch {
        report("Import failed — this is not a valid DigitalPinboard backup.");
        return;
      }
      if (drag || pan || board.querySelector(".is-moving")) {
        report("Finish moving the board or note, then try importing again.");
        return;
      }
      const warning = loadFailed ? " This also replaces any unreadable saved notes." : "";
      if (!window.confirm("Import backup with " + backup.notes.length + " note(s)? This replaces your entire current board (" +
        notes.length + " visible or off-screen note(s)), not just the visible area." + warning +
        "\n\nCancel and export your current board first if you want to keep it.")) return;
      let viewSaved;
      try { viewSaved = model.restoreBackup(storage, backup); }
      catch {
        report("Import could not be saved — your current notes are unchanged.");
        return;
      }
      loadFailed = false;
      cards.forEach(card => card.remove());
      cards.clear();
      notes = backup.notes;
      view = backup.view;
      notes.forEach(makeCard);
      updateLayers();
      renderView();
      if (viewSaved) report("Board restored — " + notes.length + " note(s).", "success");
      else report("Notes restored, but the board position could not be saved.");
    } finally { importButton.disabled = false; }
  });

  notes.forEach(makeCard);
  updateLayers();
  renderView();
  if ("ResizeObserver" in window) new ResizeObserver(renderView).observe(viewport);
  else window.addEventListener("resize", renderView);
})();
