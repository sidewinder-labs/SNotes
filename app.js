/**
 * FlowNotes - Application Controller
 * Handles state management, zoom/pan canvas, n8n-style node connections,
 * infinite vector sketching (with eraser, shapes, undo/redo, pan/zoom),
 * syntax highlighting (Python, SQL, Bash, TypeScript, Markdown with Edit/Preview),
 * HTML5 drag-and-drop Kanban columns, and moving notes between Sprints, Backlog, and Archive.
 */

// --- Default State ---
const DEFAULT_FLOW_ID = 'default-flow';

let state = {
  flows: [
    {
      id: DEFAULT_FLOW_ID,
      name: 'Default Workspace',
      notes: [],
      connections: [],
      sprints: []
    }
  ],
  activeFlowId: DEFAULT_FLOW_ID,
  currentView: 'canvas',
  canvasSubView: 'backlog',
  canvasGroupFilter: 'all',
  canvasStatusFilter: 'all',
  canvasPriorityFilter: 'all',
  canvasTagFilter: 'all',
  kanbanActiveView: 'backlog',
  kanbanPriorityFilter: 'all',
  kanbanTagFilter: 'all',
  panX: window.innerWidth / 2 - 450,
  panY: window.innerHeight / 2 - 250,
  zoom: 1.0,
  sidebarOpen: false,
  theme: 'dark',
  deletedFlowIds: {},
  reminders: { enabled: false, hour: 9 }
};

// Curated pastel/dark colors for note backgrounds
const STICKY_COLORS = [
  { name: 'Purple', bg: 'hsla(270, 65%, 25%, 0.6)' },
  { name: 'Blue', bg: 'hsla(210, 70%, 25%, 0.6)' },
  { name: 'Mint', bg: 'hsla(140, 60%, 22%, 0.6)' },
  { name: 'Amber', bg: 'hsla(25, 75%, 25%, 0.6)' },
  { name: 'Coral', bg: 'hsla(350, 70%, 25%, 0.6)' },
  { name: 'Yellow', bg: 'hsla(45, 70%, 25%, 0.6)' },
  { name: 'Slate', bg: 'hsla(220, 15%, 15%, 0.6)' },
  { name: 'Rose', bg: 'hsla(320, 60%, 25%, 0.6)' }
];

const CONTENT_TYPES = [
  { value: 'text', label: 'Plain Text' },
  { value: 'markdown', label: 'Markdown (.md)' },
  { value: 'python', label: 'Python (.py)' },
  { value: 'sql', label: 'SQL (.sql)' },
  { value: 'bash', label: 'Bash (.sh)' },
  { value: 'typescript', label: 'TypeScript (.ts)' }
];

// Drawing context options
const BRUSH_COLORS = ['#f0f6fc', '#58a6ff', '#3fb950', '#d29922', '#f85149', '#d2a8ff', '#ffa657'];
const BRUSH_SIZES = [1, 2, 4, 8, 14];

// Active dragging states
let dragNode = null;
let dragNodeOffset = { x: 0, y: 0 };
let pendingDragNode = null;
let isPanning = false;
let panStart = { x: 0, y: 0 };
let panOffset = { x: 0, y: 0 };
let isCanvasPinching = false;
let canvasPinchState = null;

// Active connection drawing states
let activePortSrc = null;
let currentDraftConnection = null;

// Kanban Task Selection state
let selectedNoteIds = new Set();

// Sprint modal editing state (null = creating new sprint, string = editing existing sprint id)
let editingSprintId = null;

// --- Utilities ---
function genId(prefix = 'id') {
  let rnd = '';
  if (window.crypto && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    rnd = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  } else {
    rnd = Math.random().toString(16).slice(2, 14);
  }
  return `${prefix}-${Date.now().toString(36)}-${rnd}`;
}

// Local calendar date (YYYY-MM-DD). toISOString() would give the UTC date instead.
function todayLocalISO(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,160}$/;
const SAFE_COLOR_RE = /^(#[0-9a-fA-F]{3,8}|(?:rgb|rgba|hsl|hsla)\(\s*[0-9.,%\s-]+\))$/;
const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/;
const NOTE_STATUSES = ['open', 'in-progress', 'completed'];
const NOTE_PRIORITIES = ['none', 'low', 'medium', 'high', 'critical'];
const CONN_STYLES = ['solid', 'dashed', 'animated'];
const CODE_CONTENT_TYPES = ['python', 'sql', 'bash', 'typescript'];

function safeColor(c, fallback) {
  return (typeof c === 'string' && SAFE_COLOR_RE.test(c.trim())) ? c.trim() : fallback;
}
function finiteOr(v, fallback) {
  return (typeof v === 'number' && Number.isFinite(v)) ? v : fallback;
}

// --- Toasts & Save-Error Banner ---
function getToastHost() {
  let host = document.getElementById('snotes-toast-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'snotes-toast-host';
    host.setAttribute('role', 'status');
    host.setAttribute('aria-live', 'polite');
    document.body.appendChild(host);
  }
  return host;
}

function showToast(message, { type = 'info', actionLabel = '', onAction = null, duration = 5000 } = {}) {
  const host = getToastHost();
  const toast = document.createElement('div');
  toast.className = `snotes-toast snotes-toast-${type}`;
  const text = document.createElement('span');
  text.textContent = message;
  toast.appendChild(text);
  let timer = null;
  const dismiss = () => {
    if (timer) clearTimeout(timer);
    toast.remove();
  };
  if (actionLabel && typeof onAction === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'snotes-toast-action';
    btn.textContent = actionLabel;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      dismiss();
      onAction();
    });
    toast.appendChild(btn);
  }
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'snotes-toast-close';
  closeBtn.setAttribute('aria-label', 'Dismiss');
  closeBtn.textContent = '✕';
  closeBtn.addEventListener('click', (e) => { e.stopPropagation(); dismiss(); });
  toast.appendChild(closeBtn);
  host.appendChild(toast);
  if (duration > 0) timer = setTimeout(dismiss, duration);
  return dismiss;
}

function setSaveErrorBanner(message) {
  let banner = document.getElementById('snotes-save-error');
  if (!message) {
    if (banner) banner.remove();
    return;
  }
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'snotes-save-error';
    banner.setAttribute('role', 'alert');
    const text = document.createElement('span');
    text.className = 'snotes-save-error-text';
    banner.appendChild(text);
    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.textContent = 'Export backup now';
    exportBtn.addEventListener('click', () => exportWorkspaceJSON());
    banner.appendChild(exportBtn);
    document.body.appendChild(banner);
  }
  banner.querySelector('.snotes-save-error-text').textContent = message;
}

// --- Normalization (applied to everything loaded, imported or pulled) ---
function normalizeNote(raw, idRemap) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const note = Object.assign({}, src);
  const oldId = src.id;
  note.id = (typeof oldId === 'string' && SAFE_ID_RE.test(oldId)) ? oldId : genId('note');
  if (idRemap && oldId !== undefined && oldId !== note.id) idRemap[String(oldId)] = note.id;

  note.title = typeof src.title === 'string' ? src.title : 'Untitled';
  note.content = typeof src.content === 'string' ? src.content : '';
  note.contentType = CONTENT_TYPES.some(ct => ct.value === src.contentType) ? src.contentType : 'text';
  note.mdViewMode = src.mdViewMode === 'preview' ? 'preview' : 'edit';
  note.bgColor = safeColor(src.bgColor, STICKY_COLORS[1].bg);
  note.fontColor = safeColor(src.fontColor, '#f0f6fc');
  note.fontSize = (typeof src.fontSize === 'string' && /^\d{1,2}px$/.test(src.fontSize)) ? src.fontSize : '14px';
  note.status = NOTE_STATUSES.includes(src.status) ? src.status : 'open';
  note.priority = NOTE_PRIORITIES.includes(src.priority) ? src.priority : 'none';
  note.dueDate = (typeof src.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(src.dueDate)) ? src.dueDate : '';
  note.tags = Array.isArray(src.tags)
    ? src.tags.map(t => String(t || '').trim().replace(/^#+/, '').toLowerCase().replace(/[^a-z0-9_-]/g, '')).filter(Boolean)
    : [];
  note.attachments = Array.isArray(src.attachments)
    ? src.attachments
      .filter(a => a && typeof a.dataUrl === 'string' && SAFE_IMAGE_DATA_URL_RE.test(a.dataUrl))
      .map(a => Object.assign({}, a, { name: typeof a.name === 'string' ? a.name : 'Attachment' }))
    : [];
  note.width = finiteOr(src.width, 300);
  note.height = finiteOr(src.height, 340);
  note.x = finiteOr(src.x, 100);
  note.y = finiteOr(src.y, 100);
  note.collapsed = Boolean(src.collapsed);
  const drawing = (src.drawing && typeof src.drawing === 'object') ? src.drawing : {};
  note.drawing = {
    strokes: Array.isArray(drawing.strokes)
      ? drawing.strokes.filter(s => s && Array.isArray(s.points)).map(s => Object.assign({}, s, {
        color: safeColor(s.color, '#f0f6fc'),
        points: s.points.filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.y))
      }))
      : [],
    zoom: finiteOr(drawing.zoom, 1),
    panX: finiteOr(drawing.panX, 0),
    panY: finiteOr(drawing.panY, 0)
  };
  if (note.brushColor !== undefined) note.brushColor = safeColor(note.brushColor, '#f0f6fc');
  note.activeTab = src.activeTab === 'sketch' ? 'sketch' : 'text';
  if (src.updatedAt !== undefined) note.updatedAt = finiteOr(src.updatedAt, 0);
  if (src.deletedAt !== undefined) note.deletedAt = finiteOr(src.deletedAt, Date.now());
  Object.keys(note).forEach(k => { if (k.startsWith('_')) delete note[k]; });
  return note;
}

function normalizeFlow(raw, idx) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const idRemap = {};
  const flow = Object.assign({}, src);
  flow.id = (typeof src.id === 'string' && SAFE_ID_RE.test(src.id)) ? src.id : genId('flow');
  flow.name = typeof src.name === 'string' && src.name.trim() ? src.name : `Workspace ${idx + 1}`;

  const seen = new Set();
  const dedupe = (n) => {
    if (seen.has(n.id)) {
      const fresh = genId('note');
      idRemap[n.id] = fresh;
      n.id = fresh;
    }
    seen.add(n.id);
    return n;
  };
  flow.notes = (Array.isArray(src.notes) ? src.notes : []).map(n => dedupe(normalizeNote(n, idRemap)));
  flow.trash = (Array.isArray(src.trash) ? src.trash : []).map(n => {
    const t = dedupe(normalizeNote(n, idRemap));
    if (!t.deletedAt) t.deletedAt = Date.now();
    if (n && n.trashMeta && typeof n.trashMeta === 'object') t.trashMeta = n.trashMeta;
    return t;
  });
  const remap = (id) => idRemap[id] || id;
  flow.connections = (Array.isArray(src.connections) ? src.connections : [])
    .filter(c => c && typeof c.from === 'string' && typeof c.to === 'string')
    .map(c => ({
      id: (typeof c.id === 'string' && SAFE_ID_RE.test(c.id)) ? c.id : genId('conn'),
      from: remap(c.from),
      to: remap(c.to),
      label: typeof c.label === 'string' ? c.label : '',
      style: CONN_STYLES.includes(c.style) ? c.style : 'solid',
      color: safeColor(c.color, '#58a6ff')
    }))
    .filter(c => seen.has(c.from) && seen.has(c.to));
  flow.sprints = (Array.isArray(src.sprints) ? src.sprints : [])
    .filter(s => s && typeof s === 'object')
    .map(s => Object.assign({}, s, {
      id: (typeof s.id === 'string' && SAFE_ID_RE.test(s.id)) ? s.id : genId('sprint'),
      name: typeof s.name === 'string' ? s.name : 'Sprint',
      category: typeof s.category === 'string' ? s.category : 'General',
      explicitNoteIds: Array.isArray(s.explicitNoteIds) ? s.explicitNoteIds.map(id => remap(String(id))) : []
    }));
  flow.purgedIds = {};
  if (src.purgedIds && typeof src.purgedIds === 'object') {
    Object.entries(src.purgedIds).forEach(([id, ts]) => {
      if (SAFE_ID_RE.test(id) && Number.isFinite(ts)) flow.purgedIds[id] = ts;
    });
  }
  if (src.metaUpdatedAt !== undefined) flow.metaUpdatedAt = finiteOr(src.metaUpdatedAt, 0);
  return flow;
}

function normalizeFlows(flows) {
  const seen = new Set();
  return (Array.isArray(flows) ? flows : []).map((f, i) => {
    const flow = normalizeFlow(f, i);
    if (seen.has(flow.id)) flow.id = genId('flow');
    seen.add(flow.id);
    return flow;
  });
}

function normalizeTombstones(obj) {
  const out = {};
  if (obj && typeof obj === 'object') {
    Object.entries(obj).forEach(([id, ts]) => {
      if (SAFE_ID_RE.test(id) && Number.isFinite(ts)) out[id] = ts;
    });
  }
  return out;
}

// --- Change Tracking (per-note updatedAt, tombstones) & Undo/Redo History ---
// Each note's JSON is cached; unchanged notes reuse the same string, so history
// snapshots share memory and only changed notes get a new updatedAt stamp.
const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const TOMBSTONE_RETENTION_MS = 120 * 24 * 60 * 60 * 1000;
const HISTORY_LIMIT = 60;
const HISTORY_COALESCE_MS = 1200;

const noteJsonCache = new Map(); // `${flowId}|${noteId}` -> { h, full }
const knownNoteIds = new Map();  // flowId -> Set(noteIds in notes + trash)
let knownFlowIds = new Set();
const undoStack = [];
const redoStack = [];
let currentSnapshot = null;
let lastHistoryChangeAt = 0;
let suppressHistoryPush = false;

function jsonWithoutRuntimeFields(obj, dropUpdatedAt) {
  return JSON.stringify(obj, (k, v) => {
    if (k && k.charCodeAt(0) === 95) return undefined; // keys starting with "_"
    if (dropUpdatedAt && k === 'updatedAt') return undefined;
    return v;
  });
}

function flowMetaJSON(flow) {
  return jsonWithoutRuntimeFields(Object.assign({}, flow, { notes: undefined }), false);
}

function flowMetaHash(flow) {
  return jsonWithoutRuntimeFields({ name: flow.name, connections: flow.connections, sprints: flow.sprints }, false);
}
const flowMetaHashCache = new Map();

// Stamps updatedAt / tombstones and returns a snapshot of the flows.
function trackChanges(stamp = true) {
  const now = Date.now();
  const snapshotFlows = [];
  const currentFlowIds = new Set();
  let noteCount = 0;
  let connCount = 0;
  let trashCount = 0;

  state.flows.forEach(flow => {
    currentFlowIds.add(flow.id);
    if (!Array.isArray(flow.notes)) flow.notes = [];
    if (!Array.isArray(flow.trash)) flow.trash = [];
    if (!Array.isArray(flow.connections)) flow.connections = [];
    if (!Array.isArray(flow.sprints)) flow.sprints = [];
    if (!flow.purgedIds || typeof flow.purgedIds !== 'object') flow.purgedIds = {};

    const presentIds = new Set();
    const noteStrings = flow.notes.map(note => {
      presentIds.add(note.id);
      const key = `${flow.id}|${note.id}`;
      const h = jsonWithoutRuntimeFields(note, true);
      const cached = noteJsonCache.get(key);
      if (cached && cached.h === h) return cached.full;
      if (stamp && (cached || !note.updatedAt)) note.updatedAt = now;
      if (flow.purgedIds[note.id] && stamp) delete flow.purgedIds[note.id];
      const full = jsonWithoutRuntimeFields(note, false);
      noteJsonCache.set(key, { h, full });
      return full;
    });
    flow.trash.forEach(t => presentIds.add(t.id));

    const known = knownNoteIds.get(flow.id);
    if (known && stamp) {
      known.forEach(id => {
        if (!presentIds.has(id)) {
          flow.purgedIds[id] = now;
          noteJsonCache.delete(`${flow.id}|${id}`);
        }
      });
    }
    knownNoteIds.set(flow.id, presentIds);

    const mh = flowMetaHash(flow);
    const prevMh = flowMetaHashCache.get(flow.id);
    if (stamp && prevMh !== mh && (prevMh !== undefined || !flow.metaUpdatedAt)) flow.metaUpdatedAt = now;
    flowMetaHashCache.set(flow.id, mh);

    noteCount += flow.notes.length;
    connCount += flow.connections.length;
    trashCount += flow.trash.length;
    snapshotFlows.push({ meta: flowMetaJSON(flow), notes: noteStrings });
  });

  if (!state.deletedFlowIds || typeof state.deletedFlowIds !== 'object') state.deletedFlowIds = {};
  if (stamp) {
    knownFlowIds.forEach(id => {
      if (!currentFlowIds.has(id)) {
        state.deletedFlowIds[id] = now;
        knownNoteIds.delete(id);
        flowMetaHashCache.delete(id);
      }
    });
    currentFlowIds.forEach(id => { delete state.deletedFlowIds[id]; });
  }
  knownFlowIds = currentFlowIds;

  return {
    flows: snapshotFlows,
    activeFlowId: state.activeFlowId,
    counts: `${state.flows.length}/${noteCount}/${connCount}/${trashCount}`
  };
}

function snapshotsEqual(a, b) {
  if (!a || !b || a.flows.length !== b.flows.length) return false;
  for (let i = 0; i < a.flows.length; i++) {
    const fa = a.flows[i];
    const fb = b.flows[i];
    if (fa.meta !== fb.meta || fa.notes.length !== fb.notes.length) return false;
    for (let j = 0; j < fa.notes.length; j++) {
      if (fa.notes[j] !== fb.notes[j]) return false;
    }
  }
  return true;
}

function recordHistory(snapshot) {
  if (!currentSnapshot) {
    currentSnapshot = snapshot;
    return;
  }
  if (snapshotsEqual(currentSnapshot, snapshot)) {
    currentSnapshot = snapshot;
    return;
  }
  if (!suppressHistoryPush) {
    const now = Date.now();
    const structural = currentSnapshot.counts !== snapshot.counts;
    if (structural || now - lastHistoryChangeAt > HISTORY_COALESCE_MS || undoStack.length === 0) {
      undoStack.push(currentSnapshot);
      if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    }
    lastHistoryChangeAt = now;
    redoStack.length = 0;
  }
  currentSnapshot = snapshot;
  updateHistoryButtons();
}

function serializeStateForStorage(snapshot) {
  const flowsJSON = '[' + snapshot.flows.map(f => {
    const meta = f.meta;
    const notesPart = '"notes":[' + f.notes.join(',') + ']';
    return meta === '{}' ? `{${notesPart}}` : `{${notesPart},${meta.slice(1)}`;
  }).join(',') + ']';
  const rest = JSON.stringify({
    activeFlowId: state.activeFlowId,
    deletedFlowIds: state.deletedFlowIds || {},
    currentView: state.currentView,
    canvasSubView: state.canvasSubView,
    canvasGroupFilter: state.canvasGroupFilter,
    canvasStatusFilter: state.canvasStatusFilter,
    canvasPriorityFilter: state.canvasPriorityFilter,
    canvasTagFilter: state.canvasTagFilter,
    kanbanActiveView: state.kanbanActiveView,
    kanbanPriorityFilter: state.kanbanPriorityFilter,
    kanbanTagFilter: state.kanbanTagFilter,
    panX: state.panX,
    panY: state.panY,
    zoom: state.zoom,
    sidebarOpen: state.sidebarOpen,
    theme: state.theme || 'dark',
    reminders: state.reminders
  });
  return `{"flows":${flowsJSON},${rest.slice(1)}`;
}

function restoreSnapshot(snapshot) {
  const prevIdsByFlow = new Map();
  state.flows.forEach(f => {
    prevIdsByFlow.set(f.id, new Set([...(f.notes || []), ...(f.trash || [])].map(n => n.id)));
  });
  const now = Date.now();
  state.flows = snapshot.flows.map(f => {
    const flow = JSON.parse(f.meta);
    flow.notes = f.notes.map(s => JSON.parse(s));
    if (!flow.purgedIds) flow.purgedIds = {};
    // Notes that reappear through undo/redo must beat any tombstone during sync.
    const prev = prevIdsByFlow.get(flow.id) || new Set();
    flow.notes.forEach(n => {
      if (!prev.has(n.id)) {
        n.updatedAt = now;
        delete flow.purgedIds[n.id];
      }
    });
    (flow.trash || []).forEach(t => {
      if (!prev.has(t.id)) {
        t.deletedAt = now;
        delete flow.purgedIds[t.id];
      }
    });
    return flow;
  });
  if (snapshot.activeFlowId && state.flows.some(f => f.id === snapshot.activeFlowId)) {
    state.activeFlowId = snapshot.activeFlowId;
  } else if (!state.flows.some(f => f.id === state.activeFlowId) && state.flows[0]) {
    state.activeFlowId = state.flows[0].id;
  }
}

function afterHistoryJump() {
  selectedNoteIds.clear();
  const editorModal = document.getElementById('note-editor-modal');
  if (editorModal) editorModal.classList.add('hidden');
  populateFlowSelector();
  renderSidebarFlows();
  if (state.currentView === 'canvas') renderCanvas();
  else renderKanban();
  updateFloatingSelectBar();
  updateHistoryButtons();
}

function undoLastChange() {
  flushToLocalStorage();
  if (undoStack.length === 0) {
    showToast('Nothing to undo');
    return;
  }
  redoStack.push(currentSnapshot);
  const target = undoStack.pop();
  restoreSnapshot(target);
  suppressHistoryPush = true;
  try { flushToLocalStorage(); } finally { suppressHistoryPush = false; }
  afterHistoryJump();
}

function redoLastChange() {
  flushToLocalStorage();
  if (redoStack.length === 0) {
    showToast('Nothing to redo');
    return;
  }
  undoStack.push(currentSnapshot);
  const target = redoStack.pop();
  restoreSnapshot(target);
  suppressHistoryPush = true;
  try { flushToLocalStorage(); } finally { suppressHistoryPush = false; }
  afterHistoryJump();
}

function resetHistory() {
  undoStack.length = 0;
  redoStack.length = 0;
  currentSnapshot = trackChanges(false);
  updateHistoryButtons();
}

function updateHistoryButtons() {
  const u = document.getElementById('undo-btn');
  const r = document.getElementById('redo-btn');
  if (u) u.disabled = undoStack.length === 0;
  if (r) r.disabled = redoStack.length === 0;
  const trashBtnCount = document.getElementById('trash-count');
  if (trashBtnCount) {
    const flow = getActiveFlow();
    const n = flow && Array.isArray(flow.trash) ? flow.trash.length : 0;
    trashBtnCount.textContent = n > 0 ? String(n) : '';
  }
}

// --- Persistence (IndexedDB primary, localStorage fallback) ---
const STATE_STORAGE_KEY = 'flow_notes_state';
const IDB_NAME = 'snotes';
const IDB_STORE = 'kv';
let idbPromise = null;
let saveTimeout = null;
let writeChain = Promise.resolve();
let storageBackend = 'idb';
let persistenceDisabled = false;

function openIDB() {
  if (!('indexedDB' in window) || !window.indexedDB) {
    return Promise.reject(new Error('IndexedDB is not available'));
  }
  if (!idbPromise) {
    idbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
      req.onblocked = () => reject(new Error('IndexedDB open blocked'));
    });
    idbPromise.catch(() => { idbPromise = null; });
  }
  return idbPromise;
}

async function idbGet(key) {
  const db = await openIDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, value) {
  const db = await openIDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted (storage full?)'));
  });
}

function describeStorageError(err) {
  const name = err && err.name ? err.name : '';
  if (name === 'QuotaExceededError' || /quota/i.test(String(err && err.message))) {
    return 'Storage is full — your latest changes are NOT saved. Remove large images or export a backup.';
  }
  return `Saving failed (${(err && err.message) || name || 'unknown error'}) — your latest changes are NOT saved.`;
}

function writePersisted(json) {
  if (persistenceDisabled) return Promise.resolve();
  writeChain = writeChain.then(async () => {
    if (storageBackend === 'idb') {
      try {
        await idbSet(STATE_STORAGE_KEY, json);
        setSaveErrorBanner(null);
        return;
      } catch (err) {
        console.error('IndexedDB save failed, falling back to localStorage:', err);
        storageBackend = 'local';
      }
    }
    try {
      localStorage.setItem(STATE_STORAGE_KEY, json);
      setSaveErrorBanner(null);
    } catch (err) {
      console.error('Failed to save state:', err);
      setSaveErrorBanner(describeStorageError(err));
    }
  });
  return writeChain;
}

function flushToLocalStorage() {
  if (saveTimeout) {
    clearTimeout(saveTimeout);
    saveTimeout = null;
  }
  let snapshot;
  try {
    snapshot = trackChanges(true);
    recordHistory(snapshot);
  } catch (err) {
    console.error('Change tracking failed:', err);
    setSaveErrorBanner(`Saving failed (${err.message}) — your latest changes are NOT saved.`);
    return;
  }
  writePersisted(serializeStateForStorage(snapshot));
  scheduleGoogleDriveAutoSync();
  scheduleReminderRefresh();
}

function saveToLocalStorage(immediate = false) {
  if (immediate) {
    flushToLocalStorage();
    return;
  }
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(flushToLocalStorage, 250);
}

window.addEventListener('beforeunload', () => {
  if (saveTimeout) flushToLocalStorage();
});
window.addEventListener('pagehide', () => {
  if (saveTimeout) flushToLocalStorage();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && saveTimeout) flushToLocalStorage();
});

const LEGACY_DEMO_NOTE_TITLES = {
  'note-1': 'Design Wireframes',
  'note-2': 'Implement Canvas Mode',
  'note-3': 'Implement Kanban Mode',
  'note-4': 'Review and Polish App',
  'note-5': 'Backlog Item A'
};
const LEGACY_DEMO_CONN_IDS = new Set(['conn-1', 'conn-2', 'conn-3', 'conn-4']);

function purgeExpiredTrash() {
  const cutoff = Date.now() - TRASH_RETENTION_MS;
  const tombCutoff = Date.now() - TOMBSTONE_RETENTION_MS;
  let changed = false;
  state.flows.forEach(flow => {
    if (Array.isArray(flow.trash)) {
      const before = flow.trash.length;
      flow.trash = flow.trash.filter(t => (t.deletedAt || 0) >= cutoff);
      if (flow.trash.length !== before) changed = true;
    }
    if (flow.purgedIds) {
      Object.keys(flow.purgedIds).forEach(id => {
        if (flow.purgedIds[id] < tombCutoff) delete flow.purgedIds[id];
      });
    }
  });
  if (state.deletedFlowIds) {
    Object.keys(state.deletedFlowIds).forEach(id => {
      if (state.deletedFlowIds[id] < tombCutoff) delete state.deletedFlowIds[id];
    });
  }
  return changed;
}

function applyLoadedState(parsed) {
  if (Array.isArray(parsed.flows) && parsed.flows.length > 0) {
    parsed.flows.forEach(flow => {
      if (!flow || typeof flow !== 'object') return;
      if (Array.isArray(flow.notes)) {
        flow.notes = flow.notes.filter(n => !(n && LEGACY_DEMO_NOTE_TITLES[n.id] === n.title));
      }
      if (Array.isArray(flow.connections)) {
        flow.connections = flow.connections.filter(c => c && !LEGACY_DEMO_CONN_IDS.has(c.id));
      }
      if (Array.isArray(flow.sprints)) {
        flow.sprints = flow.sprints.filter(s => s && s.id !== 'sprint-demo-1');
      }
    });
    const flows = normalizeFlows(parsed.flows);
    if (flows.length > 0) state.flows = flows;
  }
  state.deletedFlowIds = normalizeTombstones(parsed.deletedFlowIds);
  state.activeFlowId = parsed.activeFlowId || state.activeFlowId;
  if (!state.flows.some(f => f.id === state.activeFlowId)) state.activeFlowId = state.flows[0].id;
  state.currentView = parsed.currentView === 'kanban' ? 'kanban' : 'canvas';
  state.canvasSubView = parsed.canvasSubView || 'backlog';
  state.canvasGroupFilter = parsed.canvasGroupFilter || 'all';
  state.canvasStatusFilter = parsed.canvasStatusFilter || 'all';
  state.canvasPriorityFilter = parsed.canvasPriorityFilter || 'all';
  state.canvasTagFilter = parsed.canvasTagFilter || 'all';
  state.kanbanPriorityFilter = parsed.kanbanPriorityFilter || 'all';
  state.kanbanTagFilter = parsed.kanbanTagFilter || 'all';
  state.kanbanActiveView = (!parsed.kanbanActiveView || parsed.kanbanActiveView === 'sprint-sprint-demo-1')
    ? 'backlog'
    : parsed.kanbanActiveView;
  state.panX = Number.isFinite(parsed.panX) ? parsed.panX : state.panX;
  state.panY = Number.isFinite(parsed.panY) ? parsed.panY : state.panY;
  state.zoom = Number.isFinite(parsed.zoom) && parsed.zoom > 0 ? parsed.zoom : state.zoom;
  state.sidebarOpen = parsed.sidebarOpen !== undefined ? Boolean(parsed.sidebarOpen) : state.sidebarOpen;
  if (['dark', 'light', 'warm'].includes(parsed.theme)) {
    state.theme = parsed.theme;
  }
  if (parsed.reminders && typeof parsed.reminders === 'object') {
    state.reminders = {
      enabled: Boolean(parsed.reminders.enabled),
      hour: Number.isInteger(parsed.reminders.hour) && parsed.reminders.hour >= 0 && parsed.reminders.hour <= 23
        ? parsed.reminders.hour
        : 9
    };
  }

  const activeFlow = getActiveFlow();
  if (activeFlow && (!activeFlow.sprints || activeFlow.sprints.length === 0) && state.canvasSubView === 'sprints') {
    state.canvasSubView = 'backlog';
  }
}

async function loadPersistedState() {
  let raw = null;
  let fromLegacy = false;
  try {
    raw = await idbGet(STATE_STORAGE_KEY);
  } catch (err) {
    console.warn('IndexedDB unavailable, using localStorage:', err);
    storageBackend = 'local';
  }
  if (!raw) {
    try {
      raw = localStorage.getItem(STATE_STORAGE_KEY);
      fromLegacy = Boolean(raw) && storageBackend === 'idb';
    } catch (_) {}
  }

  if (raw) {
    try {
      applyLoadedState(JSON.parse(raw));
    } catch (e) {
      console.error('Failed to parse saved state:', e);
      setSaveErrorBanner('Saved data could not be read. Nothing was overwritten — export or inspect your backup before editing.');
      // Keep the unreadable data safe: do not save over it this session.
      persistenceDisabled = true;
    }
  }

  const purged = purgeExpiredTrash();
  // Prime change tracking without stamping so loading doesn't look like an edit.
  resetHistory();

  if (navigator.storage && typeof navigator.storage.persist === 'function') {
    navigator.storage.persist().catch(() => {});
  }

  if (fromLegacy) {
    try {
      await writePersisted(serializeStateForStorage(currentSnapshot));
      if (storageBackend === 'idb') localStorage.removeItem(STATE_STORAGE_KEY);
    } catch (_) {}
  } else if (purged) {
    flushToLocalStorage();
  }
}

function getActiveFlow() {
  return state.flows.find(f => f.id === state.activeFlowId) || state.flows[0];
}

// --- Syntax Highlighting & Markdown Engine (Zero-Dependency, Offline-Ready) ---
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const SYNTAX_RULES = {
  python: new RegExp([
    '(?<com>#[^\\n]*)',
    '(?<str>"""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\')',
    '\\b(?<kw>def|class|return|if|elif|else|for|while|in|import|from|as|try|except|finally|with|yield|async|await|lambda|pass|break|continue|True|False|None|and|or|not|is|raise|global|nonlocal|assert|del)\\b',
    '\\b(?<type>int|str|float|bool|list|dict|set|tuple|Optional|Any|List|Dict|Set|Tuple|self|cls)\\b',
    '\\b(?<fn>[a-zA-Z_][a-zA-Z0-9_]*)(?=\\s*\\()',
    '\\b(?<num>\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?)\\b'
  ].join('|'), 'gm'),

  sql: new RegExp([
    '(?<com>--[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/)',
    '(?<str>\'(?:\'\'|[^\'\\n])*\'|"(?:\\\\.|[^"\\\\\\n])*")',
    '\\b(?<kw>SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|DROP|ALTER|TABLE|VIEW|INDEX|JOIN|INNER|LEFT|RIGHT|FULL|OUTER|CROSS|ON|AS|AND|OR|NOT|NULL|IS|IN|EXISTS|BETWEEN|LIKE|ILIKE|GROUP|BY|ORDER|ASC|DESC|HAVING|LIMIT|OFFSET|UNION|ALL|DISTINCT|CASE|WHEN|THEN|ELSE|END|WITH|PRIMARY|KEY|FOREIGN|REFERENCES|DEFAULT|CONSTRAINT|BEGIN|COMMIT|ROLLBACK|TRANSACTION|RETURNING)\\b',
    '\\b(?<type>INT|INTEGER|BIGINT|SMALLINT|TEXT|VARCHAR|CHAR|BOOLEAN|BOOL|DATE|TIMESTAMP|TIMESTAMPTZ|NUMERIC|DECIMAL|FLOAT|REAL|DOUBLE|SERIAL|UUID|JSON|JSONB|BYTEA)\\b',
    '\\b(?<fn>COUNT|SUM|AVG|MIN|MAX|COALESCE|NULLIF|CAST|CONCAT|SUBSTRING|TRIM|UPPER|LOWER|NOW|DATE_TRUNC|EXTRACT|ROW_NUMBER|RANK|DENSE_RANK|LEAD|LAG|OVER|PARTITION)\\b',
    '\\b(?<num>\\d+(?:\\.\\d+)?)\\b'
  ].join('|'), 'gim'),

  bash: new RegExp([
    '(?<com>#[^\\n]*)',
    '(?<str>"(?:\\\\.|[^"\\\\])*?"|\'[^\'\\n]*\')',
    '(?<var>\\$(?:\\{[a-zA-Z0-9_@#?*!-]+\\}|[a-zA-Z0-9_@#?*!-]+))',
    '\\b(?<kw>if|then|else|elif|fi|for|in|do|done|while|until|case|esac|function|return|exit|local|export|readonly|declare|set|unset|shift|source|alias)\\b',
    '\\b(?<fn>echo|printf|read|cd|pwd|ls|cp|mv|rm|mkdir|rmdir|touch|cat|grep|sed|awk|find|xargs|sort|uniq|wc|head|tail|cut|tr|chmod|chown|curl|wget|tar|gzip|git|docker|npm|node|python|python3|pip|cargo|flatpak|sudo|apt|apt-get|pacman|systemctl)\\b',
    '\\b(?<num>\\d+)\\b'
  ].join('|'), 'gm'),

  typescript: new RegExp([
    '(?<com>\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/)',
    '(?<str>`(?:\\\\.|[^`\\\\])*`|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\')',
    '\\b(?<kw>const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|default|try|catch|finally|throw|new|class|extends|implements|interface|type|enum|import|export|from|as|async|await|yield|typeof|instanceof|in|of|keyof|readonly|private|protected|public|static|abstract|true|false|null|undefined|void|this|super)\\b',
    '\\b(?<type>string|number|boolean|any|unknown|never|object|symbol|bigint|Record|Partial|Required|Readonly|Pick|Omit|Promise|Array|Map|Set|Date|Error|RegExp|HTMLElement|Document|Window)\\b',
    '\\b(?<fn>[a-zA-Z_$][a-zA-Z0-9_$]*)(?=\\s*\\()',
    '\\b(?<num>0x[0-9a-fA-F]+|\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?)\\b'
  ].join('|'), 'gm'),

  markdown: new RegExp([
    '(?<md_h>^#{1,6}\\s+[^\\n]*)',
    '(?<md_code>```[\\s\\S]*?```|`[^`\\n]+`)',
    '(?<md_quote>^>\\s+[^\\n]*)',
    '(?<md_list>^\\s*(?:[-*+]|\\d+\\.)\\s+(?:\\[[ xX]\\]\\s+)?)',
    '(?<md_bold>\\*\\*[^*\\n]+\\*\\*|__[^_\\n]+__)',
    '(?<md_link>\\[[^\\]\\n]+\\]\\([^)\\n]+\\))'
  ].join('|'), 'gm')
};

function highlightSyntax(code, lang) {
  const text = String(code || '');
  const regex = SYNTAX_RULES[lang];
  if (!regex) {
    return escapeHtml(text) + (text.endsWith('\n') ? ' ' : '');
  }

  regex.lastIndex = 0;
  let result = '';
  let lastIdx = 0;
  let match;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      result += escapeHtml(text.slice(lastIdx, match.index));
    }
    const groups = match.groups || {};
    let cls = 'tok-kw';
    if (groups.com !== undefined) cls = 'tok-com';
    else if (groups.str !== undefined) cls = 'tok-str';
    else if (groups.kw !== undefined) cls = 'tok-kw';
    else if (groups.type !== undefined) cls = 'tok-type';
    else if (groups.fn !== undefined) cls = 'tok-fn';
    else if (groups.num !== undefined) cls = 'tok-num';
    else if (groups.var !== undefined) cls = 'tok-var';
    else if (groups.md_h !== undefined) cls = 'tok-md-h';
    else if (groups.md_code !== undefined) cls = 'tok-md-code';
    else if (groups.md_quote !== undefined) cls = 'tok-md-quote';
    else if (groups.md_list !== undefined) cls = 'tok-md-list';
    else if (groups.md_bold !== undefined) cls = 'tok-md-bold';
    else if (groups.md_link !== undefined) cls = 'tok-md-link';

    result += `<span class="${cls}">${escapeHtml(match[0])}</span>`;
    lastIdx = regex.lastIndex;
    if (match[0].length === 0) regex.lastIndex++;
  }

  if (lastIdx < text.length) {
    result += escapeHtml(text.slice(lastIdx));
  }

  return result + (text.endsWith('\n') ? ' ' : '');
}

function renderInlineMarkdown(line) {
  let html = escapeHtml(line);

  // Inline code
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Bold
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  // Italic
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  // Strikethrough
  html = html.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  // Links
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  // [[Wiki Links]] to other notes (title already HTML-escaped above)
  html = html.replace(/\[\[([^\]\n]{1,120})\]\]/g, (m, title) =>
    `<a href="#" class="wiki-link" data-wiki="${title.replace(/<[^>]*>/g, '')}">${title}</a>`);
  return html;
}

function renderMarkdownHTML(md) {
  const raw = String(md || '');
  if (!raw.trim()) {
    return '<p style="color: var(--text-muted); font-style: italic;">Empty Markdown note. Switch to Edit mode to write content.</p>';
  }

  const lines = raw.split('\n');
  let html = '';
  let inCodeBlock = false;
  let codeBlockLang = '';
  let codeBuffer = [];
  let inList = null; // 'ul' | 'ol'

  const closeList = () => {
    if (inList) {
      html += `</${inList}>`;
      inList = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.trim().startsWith('```')) {
      closeList();
      if (!inCodeBlock) {
        inCodeBlock = true;
        codeBlockLang = line.trim().slice(3).trim().toLowerCase();
        if (codeBlockLang === 'py') codeBlockLang = 'python';
        if (codeBlockLang === 'sh' || codeBlockLang === 'shell') codeBlockLang = 'bash';
        if (codeBlockLang === 'ts' || codeBlockLang === 'js' || codeBlockLang === 'javascript') codeBlockLang = 'typescript';
        codeBuffer = [];
      } else {
        const highlighted = highlightSyntax(codeBuffer.join('\n'), codeBlockLang);
        html += `<pre><code>${highlighted}</code></pre>`;
        inCodeBlock = false;
        codeBlockLang = '';
        codeBuffer = [];
      }
      continue;
    }

    if (inCodeBlock) {
      codeBuffer.push(line);
      continue;
    }

    // Horizontal Rule
    if (/^\s*([-*_]){3,}\s*$/.test(line)) {
      closeList();
      html += '<hr>';
      continue;
    }

    // Headings
    const hMatch = line.match(/^(#{1,4})\s+(.*)$/);
    if (hMatch) {
      closeList();
      const level = hMatch[1].length;
      html += `<h${level}>${renderInlineMarkdown(hMatch[2])}</h${level}>`;
      continue;
    }

    // Blockquote
    const qMatch = line.match(/^>\s?(.*)$/);
    if (qMatch) {
      closeList();
      html += `<blockquote>${renderInlineMarkdown(qMatch[1])}</blockquote>`;
      continue;
    }

    // Unordered list or Task list
    const ulMatch = line.match(/^\s*[-*+]\s+(.*)$/);
    if (ulMatch) {
      if (inList !== 'ul') {
        closeList();
        inList = 'ul';
        html += '<ul>';
      }
      const itemContent = ulMatch[1];
      const taskMatch = itemContent.match(/^\[([ xX])\]\s+(.*)$/);
      if (taskMatch) {
        const checked = taskMatch[1].toLowerCase() === 'x' ? 'checked' : '';
        html += `<li class="md-task-item"><input type="checkbox" class="md-task-checkbox" data-line-index="${i}" ${checked}> <span>${renderInlineMarkdown(taskMatch[2])}</span></li>`;
      } else {
        html += `<li>${renderInlineMarkdown(itemContent)}</li>`;
      }
      continue;
    }

    // Ordered list
    const olMatch = line.match(/^\s*\d+\.\s+(.*)$/);
    if (olMatch) {
      if (inList !== 'ol') {
        closeList();
        inList = 'ol';
        html += '<ol>';
      }
      html += `<li>${renderInlineMarkdown(olMatch[1])}</li>`;
      continue;
    }

    if (!line.trim()) {
      closeList();
      continue;
    }

    closeList();
    html += `<p>${renderInlineMarkdown(line)}</p>`;
  }

  closeList();
  if (inCodeBlock) {
    html += `<pre><code>${highlightSyntax(codeBuffer.join('\n'), codeBlockLang)}</code></pre>`;
  }

  return html;
}

// --- Note Placement Movement (Sprint <-> Backlog <-> Archive) ---
function getNoteCurrentPlacement(note, computed) {
  const flow = getActiveFlow();
  const manualSprint = (flow.sprints || []).find(s => (s.explicitNoteIds || []).includes(note.id));
  if (manualSprint) {
    return `sprint-${manualSprint.id}`;
  }
  const autoSprint = computed.sprints.find(s => s.isAuto && s.noteIds.has(note.id));
  if (autoSprint) {
    return `sprint-${autoSprint.id}`;
  }
  if (note.status === 'completed') {
    return 'archive';
  }
  return 'backlog';
}

function moveNotesToDestination(noteIds, destinationValue) {
  const flow = getActiveFlow();
  if (!flow.sprints) flow.sprints = [];
  if (!flow.connections) flow.connections = [];

  const ids = Array.isArray(noteIds) ? noteIds : Array.from(noteIds);
  if (ids.length === 0 || !destinationValue) return;

  if (destinationValue.startsWith('copyflow-')) {
    const targetFlowId = destinationValue.replace('copyflow-', '');
    copyOrMoveNotesToFlow(ids, targetFlowId, false);
    return;
  }
  if (destinationValue.startsWith('moveflow-')) {
    const targetFlowId = destinationValue.replace('moveflow-', '');
    copyOrMoveNotesToFlow(ids, targetFlowId, true);
    return;
  }

  const idSet = new Set(ids);

  if (destinationValue === 'backlog') {
    // Remove from all explicit sprints
    flow.sprints.forEach(s => {
      if (s.explicitNoteIds) {
        s.explicitNoteIds = s.explicitNoteIds.filter(nid => !idSet.has(nid));
      }
    });
    // Disconnect from graph links so it is isolated in Backlog
    flow.connections = flow.connections.filter(c => !idSet.has(c.from) && !idSet.has(c.to));
    ids.forEach(id => {
      const n = flow.notes.find(note => note.id === id);
      if (n && n.status === 'completed') {
        n.status = 'open';
      }
    });
  } else if (destinationValue === 'archive') {
    // Remove from active sprints and connections, mark completed so it resides in Archive
    flow.sprints.forEach(s => {
      if (s.explicitNoteIds) {
        s.explicitNoteIds = s.explicitNoteIds.filter(nid => !idSet.has(nid));
      }
    });
    flow.connections = flow.connections.filter(c => !idSet.has(c.from) && !idSet.has(c.to));
    ids.forEach(id => {
      const n = flow.notes.find(note => note.id === id);
      if (n) {
        n.status = 'completed';
      }
    });
  } else if (destinationValue && destinationValue.startsWith('sprint-')) {
    const sprintId = destinationValue.replace('sprint-', '');
    // Remove from other manual sprints first
    flow.sprints.forEach(s => {
      if (s.id !== sprintId && s.explicitNoteIds) {
        s.explicitNoteIds = s.explicitNoteIds.filter(nid => !idSet.has(nid));
      }
    });

    let targetSprint = flow.sprints.find(s => s.id === sprintId);
    if (!targetSprint) {
      // Promote auto-sprint to manual sprint if selected
      const computed = computeSprintsAndMembership(flow);
      const autoSprint = computed.sprints.find(s => s.id === sprintId);
      if (autoSprint) {
        targetSprint = {
          id: genId('sprint'),
          name: autoSprint.name,
          category: autoSprint.category || 'Flow Sprints',
          explicitNoteIds: [...autoSprint.explicitNoteIds]
        };
        flow.sprints.push(targetSprint);
      }
    }

    if (targetSprint) {
      if (!targetSprint.explicitNoteIds) targetSprint.explicitNoteIds = [];
      ids.forEach(id => {
        if (!targetSprint.explicitNoteIds.includes(id)) {
          targetSprint.explicitNoteIds.push(id);
        }
        const n = flow.notes.find(note => note.id === id);
        // If moving an archived note into an active sprint, reopen it if the sprint would otherwise immediately archive
        const sprintNotes = flow.notes.filter(nt => targetSprint.explicitNoteIds.includes(nt.id));
        if (n && n.status === 'completed' && sprintNotes.every(nt => nt.status === 'completed')) {
          n.status = 'open';
        }
      });
    }
  }

  saveToLocalStorage();
}

// --- DOM Cache ---
const canvasContainer = document.getElementById('canvas-container');
const canvasContent = document.getElementById('canvas-content');
const canvasGrid = document.getElementById('canvas-grid');
const connectionsSvg = document.getElementById('connections-svg');
const flowSelect = document.getElementById('flow-select');
const flowsSidebar = document.getElementById('flows-sidebar');
const flowList = document.getElementById('flow-list');
const newFlowInput = document.getElementById('new-flow-input');

// Views
const canvasView = document.getElementById('canvas-view');
const kanbanView = document.getElementById('kanban-view');

// --- Initialization ---
document.addEventListener('DOMContentLoaded', async () => {
  await loadPersistedState();
  initThemeSwitcher();
  initViewToggle();
  initSidebar();
  initGoogleDriveSync();
  initCanvasListeners();
  initCanvasZoomControls();
  initMinimap();
  initGlobalListeners();
  initKanbanStaticListeners();
  setupCanvasFilters();
  setupSelectionActions();
  initGlobalSearchModal();
  initConnectionEditModal();
  initTrashAndHistory();
  initWikiLinks();
  initPhoneLayout();
  populateFlowSelector();
  updateViewVisibility();
  
  if (state.currentView === 'canvas') {
    renderCanvas();
  } else {
    renderKanban();
  }

  initReminders();
  cleanupLegacyServiceWorkers();
  checkForSharedContent();

  // Pull other devices' changes on start and whenever the app comes back to the foreground.
  const gcfg = loadGDriveConfig();
  if (gcfg.autoSync && isGDriveConfigured(gcfg)) gdriveSync('push', true);
  let lastForegroundSync = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    checkForSharedContent();
    checkWebReminders();
    const cfg = loadGDriveConfig();
    if (cfg.autoSync && isGDriveConfigured(cfg) && Date.now() - lastForegroundSync > 60000) {
      lastForegroundSync = Date.now();
      gdriveSync('push', true);
    }
  });
  
  window.addEventListener('resize', () => {
    if (state.currentView === 'canvas') {
      updateCanvasTransform();
    }
  });
});

// --- Due-date Reminders (native on Android via Capacitor, in-app elsewhere) ---
const REMINDER_IDS_KEY = 'snotes_native_reminder_ids';
const REMINDER_FIRED_KEY = 'snotes_reminders_fired';
let reminderRefreshTimer = null;
let webReminderInterval = null;

function getLocalNotificationsPlugin() {
  const cap = window.Capacitor;
  if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return null;
  return (cap.Plugins && cap.Plugins.LocalNotifications) || null;
}

function reminderIdFor(flowId, noteId) {
  const h = parseInt(fastHash(`${flowId}|${noteId}`).split(':')[1], 16);
  return (h & 0x7fffffff) || 1;
}

function collectDueReminders() {
  const hour = (state.reminders && Number.isInteger(state.reminders.hour)) ? state.reminders.hour : 9;
  const out = [];
  state.flows.forEach(flow => {
    (flow.notes || []).forEach(note => {
      if (!note.dueDate || note.status === 'completed') return;
      const [y, m, d] = note.dueDate.split('-').map(Number);
      if (!y || !m || !d) return;
      out.push({ flow, note, fireAt: new Date(y, m - 1, d, hour, 0, 0) });
    });
  });
  return out.sort((a, b) => a.fireAt - b.fireAt);
}

function scheduleReminderRefresh() {
  if (reminderRefreshTimer) clearTimeout(reminderRefreshTimer);
  reminderRefreshTimer = setTimeout(() => {
    refreshReminders().catch(err => console.error('Reminder refresh failed:', err));
  }, 1500);
}

function readJSONKey(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

async function refreshReminders() {
  const LN = getLocalNotificationsPlugin();
  if (LN) {
    const previous = readJSONKey(REMINDER_IDS_KEY, []);
    if (previous.length > 0) {
      await LN.cancel({ notifications: previous.map(id => ({ id })) }).catch(() => {});
    }
    if (!state.reminders || !state.reminders.enabled) {
      localStorage.setItem(REMINDER_IDS_KEY, '[]');
      return;
    }
    const now = Date.now();
    const upcoming = collectDueReminders().filter(r => r.fireAt.getTime() > now).slice(0, 60);
    if (upcoming.length > 0) {
      await LN.schedule({
        notifications: upcoming.map(r => ({
          id: reminderIdFor(r.flow.id, r.note.id),
          title: `Due today: ${r.note.title || 'Untitled'}`,
          body: `${r.flow.name}${r.note.priority && r.note.priority !== 'none' ? ` • ${r.note.priority} priority` : ''}`,
          schedule: { at: r.fireAt },
          extra: { snotes: true, flowId: r.flow.id, noteId: r.note.id }
        }))
      });
    }
    localStorage.setItem(REMINDER_IDS_KEY, JSON.stringify(upcoming.map(r => reminderIdFor(r.flow.id, r.note.id))));
  }
}

function checkWebReminders() {
  if (!state.reminders || !state.reminders.enabled || getLocalNotificationsPlugin()) return;
  const fired = new Set(readJSONKey(REMINDER_FIRED_KEY, []));
  const now = Date.now();
  let changed = false;
  collectDueReminders().forEach(r => {
    const key = `${r.flow.id}|${r.note.id}|${r.note.dueDate}`;
    const t = r.fireAt.getTime();
    if (t > now || fired.has(key)) return;
    fired.add(key);
    changed = true;
    if (now - t > 36 * 60 * 60 * 1000) return; // too old: covered by the startup summary
    const title = `Due today: ${r.note.title || 'Untitled'}`;
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        const n = new Notification(title, { body: r.flow.name });
        n.onclick = () => { window.focus(); jumpToNote(r.flow.id, r.note.id); };
      } catch (_) {
        showToast(title, { actionLabel: 'Open', onAction: () => jumpToNote(r.flow.id, r.note.id), duration: 15000 });
      }
    } else {
      showToast(title, { actionLabel: 'Open', onAction: () => jumpToNote(r.flow.id, r.note.id), duration: 15000 });
    }
  });
  if (changed) {
    localStorage.setItem(REMINDER_FIRED_KEY, JSON.stringify(Array.from(fired).slice(-500)));
  }
}

function showDueSummary() {
  if (!state.reminders || !state.reminders.enabled) return;
  const today = todayLocalISO();
  let overdue = 0;
  let dueToday = 0;
  state.flows.forEach(f => (f.notes || []).forEach(n => {
    if (!n.dueDate || n.status === 'completed') return;
    if (n.dueDate < today) overdue++;
    else if (n.dueDate === today) dueToday++;
  }));
  if (overdue + dueToday === 0) return;
  const parts = [];
  if (dueToday) parts.push(`${dueToday} due today`);
  if (overdue) parts.push(`${overdue} overdue`);
  const names = [];
  state.flows.forEach(f => (f.notes || []).forEach(n => {
    if (n.dueDate && n.status !== 'completed' && n.dueDate <= today && names.length < 3) names.push(n.title || 'Untitled');
  }));
  showToast(`Reminders: ${parts.join(', ')} — ${names.join(', ')}${overdue + dueToday > names.length ? '…' : ''}`, {
    type: overdue ? 'warning' : 'info',
    duration: 9000
  });
}

async function setRemindersEnabled(enabled) {
  if (enabled) {
    const LN = getLocalNotificationsPlugin();
    if (LN) {
      const perm = await LN.requestPermissions().catch(() => ({ display: 'denied' }));
      if (perm.display !== 'granted') {
        showToast('Notifications are blocked for SNotes. Enable them in Android Settings → Apps → SNotes.', { type: 'warning', duration: 9000 });
      }
    } else if ('Notification' in window && Notification.permission === 'default') {
      try { await Notification.requestPermission(); } catch (_) {}
    }
  }
  state.reminders = Object.assign({ hour: 9 }, state.reminders, { enabled });
  saveToLocalStorage(true);
  await refreshReminders().catch(err => console.error(err));
  if (enabled) showDueSummary();
}

function initReminders() {
  const checkbox = document.getElementById('reminders-enabled');
  const hourSel = document.getElementById('reminders-hour');
  if (hourSel) {
    for (let h = 0; h < 24; h++) {
      const opt = document.createElement('option');
      opt.value = String(h);
      opt.textContent = `${String(h).padStart(2, '0')}:00`;
      hourSel.appendChild(opt);
    }
    hourSel.value = String((state.reminders && state.reminders.hour) ?? 9);
    hourSel.addEventListener('change', () => {
      state.reminders = Object.assign({ enabled: false }, state.reminders, { hour: parseInt(hourSel.value, 10) });
      saveToLocalStorage(true);
    });
  }
  if (checkbox) {
    checkbox.checked = Boolean(state.reminders && state.reminders.enabled);
    checkbox.addEventListener('change', () => setRemindersEnabled(checkbox.checked));
  }

  const LN = getLocalNotificationsPlugin();
  if (LN && typeof LN.addListener === 'function') {
    LN.addListener('localNotificationActionPerformed', (ev) => {
      const extra = ev && ev.notification && ev.notification.extra;
      if (extra && extra.flowId && extra.noteId) jumpToNote(extra.flowId, extra.noteId);
    });
  }
  if (!webReminderInterval) webReminderInterval = setInterval(checkWebReminders, 60000);
  checkWebReminders();
  scheduleReminderRefresh();
  showDueSummary();
}

// --- Android "Share to SNotes" receiver (fed by the native bridge in MainActivity) ---
function dataUrlToBlob(dataUrl) {
  const [head, body] = dataUrl.split(',');
  const mime = (head.match(/^data:([^;]+)/) || [])[1] || 'application/octet-stream';
  const bin = atob(body || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function handleSharedPayload(json) {
  let payload;
  try {
    payload = JSON.parse(json);
  } catch (_) {
    return;
  }
  if (!payload || typeof payload !== 'object') return;
  const text = typeof payload.text === 'string' ? payload.text.trim() : '';
  const subject = typeof payload.title === 'string' ? payload.title.trim() : '';
  const attachments = [];
  if (typeof payload.image === 'string' && payload.image.startsWith('data:image/')) {
    try {
      const dataUrl = await compressImageToDataURL(dataUrlToBlob(payload.image));
      attachments.push({ dataUrl, name: payload.imageName || 'Shared image' });
    } catch (err) {
      console.error('Could not read shared image:', err);
      showToast('The shared image could not be read.', { type: 'error' });
    }
  }
  if (!text && attachments.length === 0) return;

  const firstLine = text.split('\n')[0].trim();
  const isBareUrl = /^https?:\/\/\S+$/.test(text);
  let title = subject || (isBareUrl ? '' : firstLine) || (attachments.length ? 'Shared image' : 'Shared note');
  if (title.length > 80) title = title.slice(0, 77) + '…';
  const content = isBareUrl ? `[${subject || text}](${text})` : text;

  const note = addNoteProgrammatically({ title, content, contentType: 'markdown', attachments });
  if (note) {
    showToast(`Saved shared content as "${note.title}"`, {
      type: 'success',
      actionLabel: 'Open',
      onAction: () => openNoteEditorModal([note.id])
    });
  }
}

async function checkForSharedContent() {
  const nativePlugin = getSNotesNativePlugin();
  if (!nativePlugin) return;
  try {
    const res = await nativePlugin.consumeShare();
    if (res && res.json) await handleSharedPayload(res.json);
  } catch (err) {
    console.error('Could not read shared content:', err);
  }
}
// Called by MainActivity when a share arrives while the app is already open.
window.__snotesCheckShare = checkForSharedContent;

// --- Google OAuth PKCE helpers ---
const GDRIVE_PKCE_KEY = 'snotes_gdrive_pkce';

function base64UrlFromBytes(bytes) {
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function createPkcePair() {
  const random = new Uint8Array(48);
  crypto.getRandomValues(random);
  const verifier = base64UrlFromBytes(random);
  if (window.crypto && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    try {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
      return { verifier, challenge: base64UrlFromBytes(new Uint8Array(digest)), method: 'S256' };
    } catch (_) {}
  }
  return { verifier, challenge: verifier, method: 'plain' };
}

// --- One-time cleanup that used to live in an inline <script> (kept out of HTML for CSP) ---
function cleanupLegacyServiceWorkers() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then(regs => {
      regs.forEach(reg => reg.unregister());
    }).catch(() => {});
  }
  if ('caches' in window) {
    caches.keys().then(keys => {
      keys.forEach(k => caches.delete(k));
    }).catch(() => {});
  }
}

// --- Phone layout (screens up to 600px wide) ---
// Tablets/desktop keep the original layout. On phones the header becomes one row,
// Template/Theme move into the sidebar, filters fold behind a button, Kanban shows
// one column at a time, and canvas notes become compact cards that open full screen.
const PHONE_MQ = window.matchMedia ? window.matchMedia('(max-width: 600px)') : { matches: false };
let phoneKanbanColumn = 'open';
let phoneMinimapCollapsedOnce = false;
const phoneMovables = [];
let phoneTapStart = null;

function isPhoneLayout() {
  return Boolean(PHONE_MQ.matches);
}

function rememberMovable(el) {
  if (el && el.parentNode) phoneMovables.push({ el, parent: el.parentNode, next: el.nextSibling });
}

function updatePhoneFilterIndicators() {
  const canvasActive = ['filter-group-select', 'filter-status-select', 'filter-priority-select', 'filter-tag-select']
    .some(id => { const el = document.getElementById(id); return el && el.value && el.value !== 'all'; });
  const kanbanActive = ['kanban-priority-filter', 'kanban-tag-filter']
    .some(id => { const el = document.getElementById(id); return el && el.value && el.value !== 'all'; });
  const cBtn = document.getElementById('phone-canvas-filter-btn');
  const kBtn = document.getElementById('phone-kanban-filter-btn');
  if (cBtn) cBtn.classList.toggle('has-active', canvasActive);
  if (kBtn) kBtn.classList.toggle('has-active', kanbanActive);
}

function makePhoneFilterButton(id, bar) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = id;
  btn.className = 'btn btn-sm phone-filter-toggle';
  btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon></svg><span>Filters</span>';
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = bar.classList.toggle('filters-open');
    btn.setAttribute('aria-expanded', String(open));
  });
  bar.addEventListener('change', updatePhoneFilterIndicators);
  return btn;
}

function updatePhoneKanbanTabs() {
  const tabs = document.querySelectorAll('.kanban-phone-tab');
  tabs.forEach(tab => {
    const status = tab.dataset.status;
    tab.classList.toggle('active', status === phoneKanbanColumn);
    const countEl = document.getElementById(`count-${status}`);
    const badge = tab.querySelector('.kanban-phone-tab-count');
    if (badge && countEl) badge.textContent = countEl.textContent;
  });
  document.querySelectorAll('.kanban-board .kanban-column').forEach(col => {
    col.classList.toggle('phone-active', col.dataset.status === phoneKanbanColumn);
  });
  updatePhoneFilterIndicators();
}

function setPhoneKanbanColumn(status) {
  phoneKanbanColumn = status;
  updatePhoneKanbanTabs();
}

function initPhoneKanbanTabs() {
  const board = document.querySelector('#kanban-view .kanban-board');
  if (!board || document.querySelector('.kanban-phone-tabs')) return;
  const bar = document.createElement('div');
  bar.className = 'kanban-phone-tabs';
  bar.setAttribute('role', 'tablist');
  [['open', 'Open'], ['in-progress', 'In Progress'], ['completed', 'Done']].forEach(([status, label]) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = `kanban-phone-tab status-${status}`;
    tab.dataset.status = status;
    tab.setAttribute('role', 'tab');
    const text = document.createElement('span');
    text.textContent = label;
    const count = document.createElement('span');
    count.className = 'kanban-phone-tab-count';
    tab.appendChild(text);
    tab.appendChild(count);
    tab.addEventListener('click', () => setPhoneKanbanColumn(status));
    bar.appendChild(tab);
  });
  board.parentNode.insertBefore(bar, board);

  // Horizontal swipe on the board switches columns.
  const order = ['open', 'in-progress', 'completed'];
  let start = null;
  board.addEventListener('touchstart', (e) => {
    if (!isPhoneLayout() || e.touches.length !== 1) { start = null; return; }
    start = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
  }, { passive: true });
  board.addEventListener('touchend', (e) => {
    if (!start || !isPhoneLayout()) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    const quick = Date.now() - start.t < 600;
    start = null;
    if (!quick || Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const idx = order.indexOf(phoneKanbanColumn);
    const next = dx < 0 ? Math.min(order.length - 1, idx + 1) : Math.max(0, idx - 1);
    if (next !== idx) setPhoneKanbanColumn(order[next]);
  }, { passive: true });
}

function initPhoneCanvasTap() {
  // On phones a canvas note is a compact card: a tap (not a drag/pan) opens the full-screen editor.
  canvasContainer.addEventListener('pointerdown', (e) => {
    phoneTapStart = isPhoneLayout() ? { x: e.clientX, y: e.clientY, t: Date.now() } : null;
  }, true);
  canvasContainer.addEventListener('click', (e) => {
    if (!isPhoneLayout() || !phoneTapStart) return;
    const moved = Math.hypot(e.clientX - phoneTapStart.x, e.clientY - phoneTapStart.y);
    const slow = Date.now() - phoneTapStart.t > 700;
    phoneTapStart = null;
    if (moved > 10 || slow) return;
    const node = e.target.closest('.note-node');
    if (!node || e.target.closest('.port')) return;
    e.preventDefault();
    e.stopPropagation();
    openNoteEditorModal([node.dataset.id]);
  }, true);
}

function applyPhoneLayout() {
  const phone = isPhoneLayout();
  document.body.classList.toggle('is-phone', phone);

  const tools = document.getElementById('sidebar-phone-tools');
  if (tools) {
    phoneMovables.forEach(m => {
      if (phone) {
        if (m.el.parentNode !== tools) tools.appendChild(m.el);
      } else if (m.el.parentNode !== m.parent) {
        m.parent.insertBefore(m.el, m.next && m.next.parentNode === m.parent ? m.next : null);
      }
    });
  }

  if (!phone) {
    document.querySelectorAll('.filters-open').forEach(el => el.classList.remove('filters-open'));
  }

  // Start with the minimap minimized on phones (the user can still expand it).
  if (phone && !phoneMinimapCollapsedOnce) {
    phoneMinimapCollapsedOnce = true;
    const body = document.getElementById('minimap-body');
    const toggle = document.getElementById('minimap-toggle-btn');
    if (body && toggle && !body.classList.contains('collapsed')) toggle.click();
  }

  updatePhoneKanbanTabs();
  if (state.currentView === 'canvas') {
    // Card size changes with the layout, so link endpoints must be recomputed.
    renderConnections();
    renderMinimap();
  }
}

function initPhoneLayout() {
  rememberMovable(document.getElementById('template-note-select'));
  rememberMovable(document.getElementById('theme-switcher'));

  const canvasBar = document.getElementById('canvas-filter-bar');
  const subview = canvasBar && canvasBar.querySelector('.filter-subview');
  if (canvasBar && subview) {
    subview.insertAdjacentElement('afterend', makePhoneFilterButton('phone-canvas-filter-btn', canvasBar));
  }
  const kanbanBar = document.querySelector('.kanban-subheader');
  const firstControls = kanbanBar && kanbanBar.querySelector('.kanban-sprint-controls');
  if (kanbanBar && firstControls) {
    firstControls.appendChild(makePhoneFilterButton('phone-kanban-filter-btn', kanbanBar));
  }

  initPhoneKanbanTabs();
  initPhoneCanvasTap();

  const onChange = () => applyPhoneLayout();
  if (typeof PHONE_MQ.addEventListener === 'function') PHONE_MQ.addEventListener('change', onChange);
  else if (typeof PHONE_MQ.addListener === 'function') PHONE_MQ.addListener(onChange);
  applyPhoneLayout();
}

// --- Theme Switching (Dark / Light / Warm) ---
function isLightOrWarmTheme() {
  return state.theme === 'light' || state.theme === 'warm';
}

function resolveNoteTextColor(fontColor) {
  if (!fontColor || fontColor.toLowerCase() === '#f0f6fc' || fontColor.toLowerCase() === '#ffffff') {
    return 'var(--text-primary)';
  }
  return fontColor;
}

function resolveSketchStrokeColor(color) {
  const c = (color || '#f0f6fc').toLowerCase();
  if (c === '#f0f6fc' || c === '#ffffff') {
    if (state.theme === 'warm') return '#282015';
    if (state.theme === 'light') return '#0f172a';
    return '#f0f6fc';
  }
  return color || '#f0f6fc';
}

function applyTheme(themeName, persist = true) {
  const validTheme = ['dark', 'light', 'warm'].includes(themeName) ? themeName : 'dark';
  state.theme = validTheme;
  document.documentElement.setAttribute('data-theme', validTheme);

  const switcher = document.getElementById('theme-switcher');
  if (switcher) {
    switcher.querySelectorAll('.theme-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.theme === validTheme);
    });
  }

  if (persist) {
    saveToLocalStorage();
  }

  if (state.currentView === 'canvas') {
    renderCanvas();
  } else {
    renderKanban();
  }
}

function initThemeSwitcher() {
  applyTheme(state.theme || 'dark', false);
  const switcher = document.getElementById('theme-switcher');
  if (!switcher) return;
  switcher.querySelectorAll('.theme-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      applyTheme(btn.dataset.theme, true);
    });
  });
}

// --- View Swapping ---
function initViewToggle() {
  const canvasBtn = document.getElementById('canvas-view-btn');
  const kanbanBtn = document.getElementById('kanban-view-btn');
  const templateSelect = document.getElementById('template-note-select');
  
  canvasBtn.addEventListener('click', () => switchView('canvas'));
  kanbanBtn.addEventListener('click', () => switchView('kanban'));
  
  document.getElementById('add-note-btn').addEventListener('click', () => {
    createNewNote('open', '');
  });

  if (templateSelect) {
    templateSelect.addEventListener('change', (e) => {
      const tpl = e.target.value;
      if (tpl) {
        createNewNote('open', tpl);
        e.target.value = '';
      }
    });
  }
}

function switchView(viewName) {
  state.currentView = viewName;
  selectedNoteIds.clear();
  
  saveToLocalStorage();
  updateViewVisibility();
  
  if (viewName === 'canvas') {
    renderCanvas();
  } else {
    renderKanban();
  }
}

function updateViewVisibility() {
  const filterBar = document.getElementById('canvas-filter-bar');
  const canvasBtn = document.getElementById('canvas-view-btn');
  const kanbanBtn = document.getElementById('kanban-view-btn');

  if (state.currentView === 'canvas') {
    canvasBtn.classList.add('active');
    kanbanBtn.classList.remove('active');
    canvasView.classList.remove('hidden');
    kanbanView.classList.add('hidden');
    filterBar.style.display = 'flex';
  } else {
    canvasBtn.classList.remove('active');
    kanbanBtn.classList.add('active');
    canvasView.classList.add('hidden');
    kanbanView.classList.remove('hidden');
    filterBar.style.display = 'none';
  }
}

// --- Flows Sidebar & Data Backup Management ---
function initSidebar() {
  const toggleSidebarBtn = document.getElementById('toggle-sidebar-btn');
  const closeSidebarBtn = document.getElementById('close-sidebar-btn');
  const createFlowBtn = document.getElementById('create-flow-btn');
  const exportBtn = document.getElementById('export-data-btn');
  const exportMdBtn = document.getElementById('export-markdown-btn');
  const importBtn = document.getElementById('import-data-btn');
  const importInput = document.getElementById('import-file-input');
  
  toggleSidebarBtn.addEventListener('click', () => {
    state.sidebarOpen = !state.sidebarOpen;
    updateSidebarUI();
    saveToLocalStorage();
  });
  
  closeSidebarBtn.addEventListener('click', () => {
    state.sidebarOpen = false;
    updateSidebarUI();
    saveToLocalStorage();
  });
  
  const handleCreateFlow = () => {
    const name = newFlowInput.value.trim();
    if (name) {
      const newFlow = {
        id: genId('flow'),
        name: name,
        notes: [],
        connections: [],
        sprints: []
      };
      state.flows.push(newFlow);
      state.activeFlowId = newFlow.id;
      newFlowInput.value = '';
      populateFlowSelector();
      renderSidebarFlows();
      
      state.canvasSubView = 'backlog';
      state.kanbanActiveView = 'backlog';
      saveToLocalStorage(true);
      
      if (state.currentView === 'canvas') renderCanvas();
      else renderKanban();
    }
  };

  createFlowBtn.addEventListener('click', handleCreateFlow);
  newFlowInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleCreateFlow();
  });

  if (exportBtn) {
    exportBtn.addEventListener('click', exportWorkspaceJSON);
  }
  if (exportMdBtn) {
    exportMdBtn.addEventListener('click', exportFlowToMarkdown);
  }
  if (importBtn && importInput) {
    importBtn.addEventListener('click', () => importInput.click());
    importInput.addEventListener('change', importWorkspaceJSON);
  }
  
  updateSidebarUI();
}

function exportFlowToMarkdown() {
  const flow = getActiveFlow();
  if (!flow) return;
  const computed = computeSprintsAndMembership(flow);
  const lines = [
    `# ${flow.name}`,
    `_Exported from SidewinderNotes on ${new Date().toLocaleString()}_`,
    ''
  ];

  const formatNoteMd = (note) => {
    const tags = getNoteTags(note);
    const metaParts = [`**Status:** \`${note.status}\``];
    if (note.priority && note.priority !== 'none') metaParts.push(`**Priority:** \`${note.priority.toUpperCase()}\``);
    if (note.dueDate) metaParts.push(`**Due:** \`${note.dueDate}\``);
    if (tags.length > 0) metaParts.push(`**Tags:** ${tags.map(t => `\`#${t}\``).join(' ')}`);

    lines.push(`### ${note.title || 'Untitled'}`);
    lines.push(metaParts.join(' • '));
    lines.push('');
    if (note.content && note.content.trim()) {
      const cType = note.contentType || 'text';
      if (['python', 'sql', 'bash', 'typescript'].includes(cType)) {
        lines.push(`\`\`\`${cType}`);
        lines.push(note.content);
        lines.push('```');
      } else {
        lines.push(note.content);
      }
      lines.push('');
    }
    if (note.drawing && Array.isArray(note.drawing.strokes) && note.drawing.strokes.length > 0) {
      lines.push(`> _Contains vector sketch (${note.drawing.strokes.length} strokes)_`);
      lines.push('');
    }
  };

  if (computed.activeSprints.length > 0) {
    lines.push('## Active Sprints');
    lines.push('');
    computed.activeSprints.forEach(s => {
      lines.push(`### Sprint: ${s.name} (${s.category || 'General'}) — [${s.status}]`);
      lines.push('');
      const sNotes = flow.notes.filter(n => s.noteIds.has(n.id));
      sNotes.forEach(formatNoteMd);
    });
  }

  if (computed.backlogNotes.length > 0) {
    lines.push('## Backlog');
    lines.push('');
    computed.backlogNotes.forEach(formatNoteMd);
  }

  const archivedNoteIds = new Set(computed.archivedNotes.map(n => n.id));
  computed.archivedSprints.forEach(s => s.noteIds.forEach(id => archivedNoteIds.add(id)));
  const archivedList = flow.notes.filter(n => archivedNoteIds.has(n.id));
  if (archivedList.length > 0) {
    lines.push('## Archive');
    lines.push('');
    archivedList.forEach(formatNoteMd);
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const safeName = (flow.name || 'flow').toLowerCase().replace(/[^a-z0-9-_]+/g, '-');
  saveBlobToDevice(blob, `${safeName}-notes.md`);
}

// --- Cross-Flow Note Copy / Move / Duplicate & Flow Duplication ---
function deepCloneNoteObject(note, newId, offsetX = 0, offsetY = 0) {
  const cloned = JSON.parse(JSON.stringify(note));
  cloned.id = newId;
  cloned.x = (typeof note.x === 'number' ? note.x : 100) + offsetX;
  cloned.y = (typeof note.y === 'number' ? note.y : 100) + offsetY;
  delete cloned._redoStrokes;
  return cloned;
}

function duplicateNoteInActiveFlow(noteId) {
  const flow = getActiveFlow();
  const note = flow.notes.find(n => n.id === noteId);
  if (!note) return;

  const newId = genId('note');
  const clone = deepCloneNoteObject(note, newId, 30, 30);
  clone.title = `${note.title || 'Untitled'} (Copy)`;
  flow.notes.push(clone);

  // If original note was explicitly in a manual sprint, include the copy in that sprint too
  (flow.sprints || []).forEach(s => {
    if (Array.isArray(s.explicitNoteIds) && s.explicitNoteIds.includes(noteId)) {
      s.explicitNoteIds.push(newId);
    }
  });

  saveToLocalStorage();
  if (state.currentView === 'canvas') renderCanvas();
  else renderKanban();
}

function copyOrMoveNotesToFlow(noteIds, targetFlowId, removeOriginal = false) {
  const srcFlow = getActiveFlow();
  const targetFlow = state.flows.find(f => f.id === targetFlowId);
  if (!srcFlow || !targetFlow) return;
  if (srcFlow.id === targetFlow.id && !removeOriginal) {
    noteIds.forEach(id => duplicateNoteInActiveFlow(id));
    return;
  }

  if (!targetFlow.notes) targetFlow.notes = [];
  if (!targetFlow.connections) targetFlow.connections = [];
  if (!targetFlow.sprints) targetFlow.sprints = [];

  const idSet = new Set(noteIds);
  const idMap = {};

  noteIds.forEach((oldId, idx) => {
    const srcNote = srcFlow.notes.find(n => n.id === oldId);
    if (!srcNote) return;
    const newId = genId('note');
    idMap[oldId] = newId;
    const clone = deepCloneNoteObject(srcNote, newId, 20, 20);
    targetFlow.notes.push(clone);
  });

  // Preserve internal connections among the copied/moved notes
  (srcFlow.connections || []).forEach((conn, idx) => {
    if (idMap[conn.from] && idMap[conn.to]) {
      const clonedConn = JSON.parse(JSON.stringify(conn));
      clonedConn.id = genId('conn');
      clonedConn.from = idMap[conn.from];
      clonedConn.to = idMap[conn.to];
      targetFlow.connections.push(clonedConn);
    }
  });

  if (removeOriginal && srcFlow.id !== targetFlow.id) {
    srcFlow.notes = srcFlow.notes.filter(n => !idSet.has(n.id));
    srcFlow.connections = (srcFlow.connections || []).filter(c => !idSet.has(c.from) && !idSet.has(c.to));
    (srcFlow.sprints || []).forEach(s => {
      if (s.explicitNoteIds) {
        s.explicitNoteIds = s.explicitNoteIds.filter(nid => !idSet.has(nid));
      }
    });
  }

  saveToLocalStorage(true);
  if (state.currentView === 'canvas') renderCanvas();
  else renderKanban();
}

function duplicateFlow(flowId) {
  const srcFlow = state.flows.find(f => f.id === flowId);
  if (!srcFlow) return;
  const clonedFlow = JSON.parse(jsonWithoutRuntimeFields(srcFlow, false));
  clonedFlow.id = genId('flow');
  clonedFlow.trash = [];
  clonedFlow.purgedIds = {};
  delete clonedFlow.metaUpdatedAt;
  clonedFlow.name = `${srcFlow.name} (Copy)`;
  state.flows.push(clonedFlow);
  selectActiveFlow(clonedFlow.id);
}

function exportWorkspaceJSON() {
  flushToLocalStorage();
  const payload = {
    version: 3,
    exportedAt: new Date().toISOString(),
    flows: JSON.parse(jsonWithoutRuntimeFields(state.flows, false)),
    activeFlowId: state.activeFlowId
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  saveBlobToDevice(blob, `snotes-backup-${todayLocalISO()}.json`);
}

// Android WebView ignores <a download>, so on Android the SNotesNative Capacitor
// plugin (android-overrides/SNotesNativePlugin.java) writes the file to Downloads/SNotes.
function getSNotesNativePlugin() {
  const cap = window.Capacitor;
  if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return null;
  return (cap.Plugins && cap.Plugins.SNotesNative) || null;
}

function saveBlobToDevice(blob, filename) {
  const nativePlugin = getSNotesNativePlugin();
  if (nativePlugin) {
    const reader = new FileReader();
    reader.onload = async () => {
      const base64 = String(reader.result).split(',')[1] || '';
      try {
        const res = await nativePlugin.saveFile({ name: filename, mime: blob.type || 'application/octet-stream', base64 });
        showToast(`Saved to ${res && res.path ? res.path : 'Downloads/SidewinderNotes'}`, { type: 'success' });
      } catch (err) {
        console.error('Native save failed:', err);
        showToast(`Could not save ${filename}: ${err && err.message ? err.message : err}`, { type: 'error', duration: 9000 });
      }
    };
    reader.onerror = () => showToast(`Could not save ${filename}`, { type: 'error' });
    reader.readAsDataURL(blob);
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function importWorkspaceJSON(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (event) => {
    try {
      const parsed = JSON.parse(event.target.result);
      const importedFlows = Array.isArray(parsed) ? parsed : parsed.flows;
      if (!Array.isArray(importedFlows) || importedFlows.length === 0) {
        alert('Invalid backup file: no flows found.');
        return;
      }
      if (confirm(`Import ${importedFlows.length} flow(s)? This will replace your current workspace (you can Undo).`)) {
        state.flows = normalizeFlows(importedFlows);
        state.activeFlowId = parsed.activeFlowId && state.flows.some(f => f.id === parsed.activeFlowId)
          ? parsed.activeFlowId
          : state.flows[0].id;
        selectedNoteIds.clear();
        populateFlowSelector();
        renderSidebarFlows();
        saveToLocalStorage(true);
        if (state.currentView === 'canvas') renderCanvas();
        else renderKanban();
      }
    } catch (err) {
      alert('Failed to parse JSON backup file.');
      console.error(err);
    } finally {
      e.target.value = '';
    }
  };
  reader.readAsText(file);
}

// --- Google Drive Folder Sync (Strictly Scoped via drive.file to /SNotes folder) ---
const GDRIVE_STORAGE_KEY = 'snotes_gdrive_config';
const GDRIVE_FILE_NAME = 'snotes-workspace.json';
const GDRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
let gdriveAutoSyncTimer = null;
let gdriveSyncInProgress = false;

function loadGDriveConfig() {
  try {
    const raw = localStorage.getItem(GDRIVE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        folderName: parsed.folderName || 'SidewinderNotes',
        clientId: parsed.clientId || '',
        clientSecret: parsed.clientSecret || '',
        refreshToken: parsed.refreshToken || '',
        accessToken: parsed.accessToken || '',
        tokenExpiry: parsed.tokenExpiry || 0,
        folderId: parsed.folderId || '',
        fileId: parsed.fileId || '',
        autoSync: Boolean(parsed.autoSync),
        lastSyncAt: parsed.lastSyncAt || '',
        remoteVersion: parsed.remoteVersion || '',
        lastPushedSig: parsed.lastPushedSig || ''
      };
    }
  } catch (e) {
    console.error('Failed to read Google Drive config:', e);
  }
  return {
    folderName: 'SidewinderNotes',
    clientId: '',
    clientSecret: '',
    refreshToken: '',
    accessToken: '',
    tokenExpiry: 0,
    folderId: '',
    fileId: '',
    autoSync: false,
    lastSyncAt: '',
    remoteVersion: '',
    lastPushedSig: ''
  };
}

function saveGDriveConfig(cfg) {
  try {
    localStorage.setItem(GDRIVE_STORAGE_KEY, JSON.stringify(cfg));
  } catch (e) {
    console.error('Failed to save Google Drive config:', e);
  }
  updateGDriveStatusUI();
}

function isGDriveConfigured(cfg = loadGDriveConfig()) {
  return Boolean(cfg.accessToken || (cfg.refreshToken && cfg.clientId));
}

function updateGDriveStatusUI(stateOverride = null, messageOverride = null) {
  const dot = document.getElementById('gdrive-status-dot');
  const text = document.getElementById('gdrive-status-text');
  const autoCheckbox = document.getElementById('gdrive-autosync-checkbox');
  const cfg = loadGDriveConfig();

  if (autoCheckbox) {
    autoCheckbox.checked = Boolean(cfg.autoSync);
  }
  if (!dot || !text) return;

  dot.className = 'gdrive-status-dot';
  if (stateOverride === 'syncing') {
    dot.classList.add('syncing');
    text.textContent = messageOverride || `Syncing with /${cfg.folderName}...`;
  } else if (stateOverride === 'error') {
    dot.classList.add('error');
    text.textContent = messageOverride || 'Sync error — check configuration';
  } else if (isGDriveConfigured(cfg)) {
    dot.classList.add('connected');
    if (messageOverride) {
      text.textContent = messageOverride;
    } else if (cfg.lastSyncAt) {
      const d = new Date(cfg.lastSyncAt);
      const timeStr = isNaN(d.getTime()) ? cfg.lastSyncAt : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      text.textContent = `Folder: /${cfg.folderName} • Synced ${timeStr}`;
    } else {
      text.textContent = `Connected to /${cfg.folderName} (drive.file scope)`;
    }
  } else {
    dot.classList.add('disconnected');
    text.textContent = messageOverride || 'Not configured (scoped to /SidewinderNotes folder)';
  }
}

async function getValidGDriveAccessToken(cfg) {
  const now = Date.now();
  if (cfg.accessToken && (!cfg.tokenExpiry || now < cfg.tokenExpiry - 60000)) {
    return cfg.accessToken;
  }
  if (cfg.refreshToken && cfg.clientId) {
    const body = new URLSearchParams({
      client_id: cfg.clientId,
      grant_type: 'refresh_token',
      refresh_token: cfg.refreshToken
    });
    if (cfg.clientSecret) {
      body.set('client_secret', cfg.clientSecret);
    }
    const resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    const data = await resp.json();
    if (!resp.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || 'Failed to refresh Google OAuth token');
    }
    cfg.accessToken = data.access_token;
    cfg.tokenExpiry = Date.now() + ((data.expires_in || 3500) * 1000);
    saveGDriveConfig(cfg);
    return cfg.accessToken;
  }
  if (cfg.accessToken) {
    return cfg.accessToken;
  }
  throw new Error('No Google Drive access token or refresh token configured.');
}

async function gdriveFetch(url, options = {}, cfg = loadGDriveConfig()) {
  let token = await getValidGDriveAccessToken(cfg);
  const doRequest = async (bearer) => {
    const headers = Object.assign({}, options.headers || {}, {
      Authorization: `Bearer ${bearer}`
    });
    return fetch(url, Object.assign({}, options, { headers }));
  };

  let resp = await doRequest(token);
  if (resp.status === 401 && cfg.refreshToken && cfg.clientId) {
    // Drop the rejected token so getValidGDriveAccessToken really refreshes.
    // (Setting tokenExpiry = 0 alone made it hand back the same stale token.)
    cfg.accessToken = '';
    cfg.tokenExpiry = 0;
    token = await getValidGDriveAccessToken(cfg);
    resp = await doRequest(token);
  }
  return resp;
}

async function ensureGDriveDedicatedFolder(cfg) {
  const folderName = (cfg.folderName || 'SidewinderNotes').trim() || 'SidewinderNotes';
  if (cfg.folderId) {
    const checkResp = await gdriveFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cfg.folderId)}?fields=id,name,trashed`,
      { method: 'GET' },
      cfg
    );
    if (checkResp.ok) {
      const meta = await checkResp.json();
      if (meta && meta.id && !meta.trashed) {
        return meta.id;
      }
    }
    cfg.folderId = '';
  }

  const escapedName = folderName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escapedName}' and trashed = false`;
  const listResp = await gdriveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&spaces=drive`,
    { method: 'GET' },
    cfg
  );
  if (!listResp.ok) {
    const errText = await listResp.text();
    throw new Error(`Drive folder query failed (${listResp.status}): ${errText}`);
  }
  const listData = await listResp.json();
  if (Array.isArray(listData.files) && listData.files.length > 0) {
    cfg.folderId = listData.files[0].id;
    saveGDriveConfig(cfg);
    return cfg.folderId;
  }

  const createResp = await gdriveFetch(
    'https://www.googleapis.com/drive/v3/files?fields=id',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder'
      })
    },
    cfg
  );
  if (!createResp.ok) {
    const errText = await createResp.text();
    throw new Error(`Failed to create /${folderName} folder (${createResp.status}): ${errText}`);
  }
  const created = await createResp.json();
  cfg.folderId = created.id;
  saveGDriveConfig(cfg);
  return cfg.folderId;
}

async function findGDriveWorkspaceFileId(cfg, folderId) {
  if (cfg.fileId) {
    const checkResp = await gdriveFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cfg.fileId)}?fields=id,trashed,parents`,
      { method: 'GET' },
      cfg
    );
    if (checkResp.ok) {
      const meta = await checkResp.json();
      if (meta && meta.id && !meta.trashed) {
        return meta.id;
      }
    }
    cfg.fileId = '';
    cfg.remoteVersion = '';
    cfg.lastPushedSig = '';
  }

  const q = `'${folderId}' in parents and name = '${GDRIVE_FILE_NAME}' and trashed = false`;
  const listResp = await gdriveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,modifiedTime)&spaces=drive`,
    { method: 'GET' },
    cfg
  );
  if (!listResp.ok) {
    throw new Error(`Failed to look up ${GDRIVE_FILE_NAME} (${listResp.status})`);
  }
  const listData = await listResp.json();
  if (Array.isArray(listData.files) && listData.files.length > 0) {
    cfg.fileId = listData.files[0].id;
    saveGDriveConfig(cfg);
    return cfg.fileId;
  }
  return null;
}

// --- Conflict-aware sync: merge local and remote by per-note timestamps ---
function noteTimestamp(n, inTrash) {
  const u = finiteOr(n.updatedAt, 0);
  return inTrash ? Math.max(u, finiteOr(n.deletedAt, 0)) : u;
}

function mergeFlowPair(localFlow, remoteFlow) {
  if (!localFlow) return JSON.parse(JSON.stringify(remoteFlow));
  if (!remoteFlow) return localFlow;

  const items = new Map(); // id -> { note, inTrash, ts, side }
  const consider = (note, inTrash, side) => {
    const ts = noteTimestamp(note, inTrash);
    const prev = items.get(note.id);
    // Ties go to the local copy.
    if (!prev || ts > prev.ts || (ts === prev.ts && side === 'local' && prev.side !== 'local')) {
      items.set(note.id, { note, inTrash, ts, side });
    }
  };
  (localFlow.notes || []).forEach(n => consider(n, false, 'local'));
  (localFlow.trash || []).forEach(n => consider(n, true, 'local'));
  (remoteFlow.notes || []).forEach(n => consider(n, false, 'remote'));
  (remoteFlow.trash || []).forEach(n => consider(n, true, 'remote'));

  const tombs = Object.assign({}, remoteFlow.purgedIds || {});
  Object.entries(localFlow.purgedIds || {}).forEach(([id, ts]) => {
    tombs[id] = Math.max(ts, tombs[id] || 0);
  });

  const notes = [];
  const trash = [];
  // Keep local ordering first (z-order on canvas), then remote-only notes.
  const order = [];
  const seenOrder = new Set();
  [...(localFlow.notes || []), ...(localFlow.trash || []), ...(remoteFlow.notes || []), ...(remoteFlow.trash || [])]
    .forEach(n => { if (!seenOrder.has(n.id)) { seenOrder.add(n.id); order.push(n.id); } });
  order.forEach(id => {
    const it = items.get(id);
    if (!it) return;
    if (tombs[id] !== undefined && tombs[id] >= it.ts) return;
    delete tombs[id];
    const copy = it.side === 'local' ? it.note : JSON.parse(JSON.stringify(it.note));
    (it.inTrash ? trash : notes).push(copy);
  });

  const metaSource = finiteOr(remoteFlow.metaUpdatedAt, 0) > finiteOr(localFlow.metaUpdatedAt, 0) ? remoteFlow : localFlow;
  const merged = Object.assign({}, localFlow, {
    name: metaSource.name,
    metaUpdatedAt: Math.max(finiteOr(localFlow.metaUpdatedAt, 0), finiteOr(remoteFlow.metaUpdatedAt, 0)),
    connections: JSON.parse(JSON.stringify(metaSource.connections || [])),
    sprints: JSON.parse(JSON.stringify(metaSource.sprints || [])),
    notes,
    trash,
    purgedIds: tombs
  });
  const liveIds = new Set(notes.map(n => n.id));
  merged.connections = merged.connections.filter(c => liveIds.has(c.from) && liveIds.has(c.to));
  return merged;
}

function flowLatestActivity(flow) {
  let ts = finiteOr(flow.metaUpdatedAt, 0);
  (flow.notes || []).forEach(n => { ts = Math.max(ts, finiteOr(n.updatedAt, 0)); });
  (flow.trash || []).forEach(n => { ts = Math.max(ts, finiteOr(n.deletedAt, 0)); });
  return ts;
}

function mergeWorkspaces(localFlows, localDeleted, remoteFlows, remoteDeleted) {
  const deleted = Object.assign({}, remoteDeleted || {});
  Object.entries(localDeleted || {}).forEach(([id, ts]) => { deleted[id] = Math.max(ts, deleted[id] || 0); });

  const remoteById = new Map(remoteFlows.map(f => [f.id, f]));
  const localIds = new Set(localFlows.map(f => f.id));
  const result = [];
  const consider = (merged) => {
    const tomb = deleted[merged.id];
    if (tomb !== undefined && tomb >= flowLatestActivity(merged)) return;
    delete deleted[merged.id];
    result.push(merged);
  };
  localFlows.forEach(lf => consider(mergeFlowPair(lf, remoteById.get(lf.id))));
  remoteFlows.forEach(rf => { if (!localIds.has(rf.id)) consider(mergeFlowPair(null, rf)); });
  return { flows: result, deletedFlowIds: deleted };
}

function fastHash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${str.length}:${(h >>> 0).toString(16)}`;
}

function buildSyncPayload() {
  return JSON.stringify({
    version: 3,
    updatedAt: new Date().toISOString(),
    flows: JSON.parse(jsonWithoutRuntimeFields(state.flows, false)),
    deletedFlowIds: state.deletedFlowIds || {},
    activeFlowId: state.activeFlowId
  });
}

function syncSignature() {
  return fastHash(jsonWithoutRuntimeFields({ f: state.flows, d: state.deletedFlowIds || {} }, false));
}

function applyMergedWorkspace(merged) {
  const before = syncSignature();
  state.flows = merged.flows.length > 0 ? merged.flows : state.flows;
  state.deletedFlowIds = merged.deletedFlowIds;
  if (!state.flows.some(f => f.id === state.activeFlowId)) state.activeFlowId = state.flows[0].id;
  const changed = syncSignature() !== before;
  if (!changed) return false;
  selectedNoteIds.clear();
  // Merge results already carry their timestamps; prime tracking without stamping.
  resetHistory();
  writePersisted(serializeStateForStorage(currentSnapshot));
  populateFlowSelector();
  renderSidebarFlows();
  const editorModal = document.getElementById('note-editor-modal');
  if (editorModal && !editorModal.classList.contains('hidden')) editorModal.classList.add('hidden');
  if (state.currentView === 'canvas') renderCanvas();
  else renderKanban();
  scheduleReminderRefresh();
  return true;
}

let gdrivePendingSync = false;

// mode: 'push' (merge remote changes, then upload) | 'pull' (merge remote into local only)
async function gdriveSync(mode = 'push', silent = false) {
  const cfg = loadGDriveConfig();
  if (!isGDriveConfigured(cfg)) {
    if (!silent) openGDriveModal();
    return;
  }
  if (gdriveSyncInProgress) {
    gdrivePendingSync = true;
    return;
  }
  if (saveTimeout) flushToLocalStorage();
  gdriveSyncInProgress = true;
  updateGDriveStatusUI('syncing', `Syncing with /${cfg.folderName}...`);

  let mergedRemote = false;
  try {
    const folderId = await ensureGDriveDedicatedFolder(cfg);
    const fileId = await findGDriveWorkspaceFileId(cfg, folderId);

    if (fileId) {
      const metaResp = await gdriveFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,version`,
        { method: 'GET' },
        cfg
      );
      if (!metaResp.ok) throw new Error(`Could not read cloud file info (${metaResp.status})`);
      const meta = await metaResp.json();
      const remoteChanged = !cfg.remoteVersion || String(meta.version) !== String(cfg.remoteVersion);

      if (remoteChanged) {
        const downloadResp = await gdriveFetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
          { method: 'GET' },
          cfg
        );
        if (!downloadResp.ok) {
          const errText = await downloadResp.text();
          throw new Error(`Download failed (${downloadResp.status}): ${errText}`);
        }
        const parsed = await downloadResp.json();
        const remoteFlowsRaw = Array.isArray(parsed) ? parsed : parsed.flows;
        if (!Array.isArray(remoteFlowsRaw)) throw new Error('Cloud file does not contain valid flows.');
        const remoteFlows = normalizeFlows(remoteFlowsRaw);
        const merged = mergeWorkspaces(
          state.flows,
          state.deletedFlowIds,
          remoteFlows,
          normalizeTombstones(parsed.deletedFlowIds)
        );
        mergedRemote = applyMergedWorkspace(merged);
        cfg.remoteVersion = String(meta.version);
        // If the merge left local identical to the cloud copy, there is nothing to upload.
        const remoteSig = fastHash(jsonWithoutRuntimeFields({ f: remoteFlows, d: normalizeTombstones(parsed.deletedFlowIds) }, false));
        if (remoteSig === syncSignature()) cfg.lastPushedSig = remoteSig;
      }
    }

    if (mode === 'push') {
      const sig = syncSignature();
      if (!fileId || sig !== cfg.lastPushedSig) {
        const payload = buildSyncPayload();
        let newVersion = '';
        if (fileId) {
          const updateResp = await gdriveFetch(
            `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,version`,
            {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json; charset=UTF-8' },
              body: payload
            },
            cfg
          );
          if (!updateResp.ok) {
            const errText = await updateResp.text();
            throw new Error(`Upload failed (${updateResp.status}): ${errText}`);
          }
          newVersion = (await updateResp.json()).version;
        } else {
          const boundary = 'snotes_multipart_' + genId('b');
          const metadata = { name: GDRIVE_FILE_NAME, mimeType: 'application/json', parents: [folderId] };
          const multipartBody =
            `--${boundary}\r\n` +
            `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
            `${JSON.stringify(metadata)}\r\n` +
            `--${boundary}\r\n` +
            `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
            `${payload}\r\n` +
            `--${boundary}--`;
          const createResp = await gdriveFetch(
            'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,version',
            {
              method: 'POST',
              headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
              body: multipartBody
            },
            cfg
          );
          if (!createResp.ok) {
            const errText = await createResp.text();
            throw new Error(`File creation failed (${createResp.status}): ${errText}`);
          }
          const created = await createResp.json();
          cfg.fileId = created.id;
          newVersion = created.version;
        }
        cfg.remoteVersion = newVersion ? String(newVersion) : '';
        cfg.lastPushedSig = sig;
      }
    } else if (!fileId && !silent) {
      updateGDriveStatusUI('connected', `No ${GDRIVE_FILE_NAME} in /${cfg.folderName} yet`);
      alert(`No cloud workspace file (${GDRIVE_FILE_NAME}) found inside your /${cfg.folderName} Google Drive folder yet. Click "Push" first to upload your notes.`);
    }

    cfg.lastSyncAt = new Date().toISOString();
    saveGDriveConfig(cfg);
    updateGDriveStatusUI('connected');
    if (mergedRemote && !silent) showToast('Merged changes from Google Drive', { type: 'success' });
    else if (mergedRemote) showToast('Synced changes from another device', { type: 'success', duration: 3000 });
  } catch (err) {
    console.error('Google Drive sync failed:', err);
    saveGDriveConfig(cfg);
    updateGDriveStatusUI('error', `Sync failed: ${err.message}`);
    if (!silent) alert(`Google Drive sync failed:\n${err.message}`);
  } finally {
    gdriveSyncInProgress = false;
    if (gdrivePendingSync) {
      gdrivePendingSync = false;
      setTimeout(() => gdriveSync('push', true), 500);
    }
  }
}

function gdrivePushWorkspace(silent = false) {
  return gdriveSync('push', silent);
}

function gdrivePullWorkspace() {
  return gdriveSync('pull', false);
}

async function gdriveDeleteRemoteFile() {
  const cfg = loadGDriveConfig();
  if (!isGDriveConfigured(cfg)) return;
  if (!confirm(`Delete ${GDRIVE_FILE_NAME} inside your Google Drive /${cfg.folderName} folder? (Your local notes will not be deleted.)`)) {
    return;
  }
  try {
    const folderId = await ensureGDriveDedicatedFolder(cfg);
    const fileId = await findGDriveWorkspaceFileId(cfg, folderId);
    if (!fileId) {
      alert(`No ${GDRIVE_FILE_NAME} file found in /${cfg.folderName}.`);
      return;
    }
    const delResp = await gdriveFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
      { method: 'DELETE' },
      cfg
    );
    if (!delResp.ok && delResp.status !== 404) {
      throw new Error(`Delete failed (${delResp.status})`);
    }
    cfg.fileId = '';
    cfg.remoteVersion = '';
    cfg.lastPushedSig = '';
    saveGDriveConfig(cfg);
    const feedback = document.getElementById('gdrive-modal-feedback');
    if (feedback) {
      feedback.style.color = 'var(--color-success)';
      feedback.textContent = `Deleted ${GDRIVE_FILE_NAME} from /${cfg.folderName}.`;
    }
  } catch (err) {
    alert(`Failed to delete cloud file: ${err.message}`);
  }
}

function scheduleGoogleDriveAutoSync() {
  const cfg = loadGDriveConfig();
  if (!cfg.autoSync || !isGDriveConfigured(cfg)) return;
  if (gdriveAutoSyncTimer) clearTimeout(gdriveAutoSyncTimer);
  gdriveAutoSyncTimer = setTimeout(() => {
    gdrivePushWorkspace(true);
  }, 4000);
}

function openGDriveModal() {
  const modal = document.getElementById('gdrive-modal');
  if (!modal) return;
  const cfg = loadGDriveConfig();
  document.getElementById('gdrive-folder-name').value = cfg.folderName || 'SidewinderNotes';
  document.getElementById('gdrive-client-id').value = cfg.clientId || '';
  document.getElementById('gdrive-client-secret').value = cfg.clientSecret || '';
  document.getElementById('gdrive-refresh-token').value = cfg.refreshToken || '';
  document.getElementById('gdrive-access-token').value = cfg.accessToken || '';
  const feedback = document.getElementById('gdrive-modal-feedback');
  if (feedback) feedback.textContent = '';
  modal.classList.remove('hidden');
}

function initGoogleDriveSync() {
  updateGDriveStatusUI();

  const pushBtn = document.getElementById('gdrive-push-btn');
  const pullBtn = document.getElementById('gdrive-pull-btn');
  const configBtn = document.getElementById('gdrive-config-btn');
  const autoCheckbox = document.getElementById('gdrive-autosync-checkbox');

  if (pushBtn) pushBtn.addEventListener('click', () => gdrivePushWorkspace(false));
  if (pullBtn) pullBtn.addEventListener('click', gdrivePullWorkspace);
  if (configBtn) configBtn.addEventListener('click', openGDriveModal);
  if (autoCheckbox) {
    autoCheckbox.addEventListener('change', () => {
      const cfg = loadGDriveConfig();
      cfg.autoSync = autoCheckbox.checked;
      saveGDriveConfig(cfg);
      if (cfg.autoSync && isGDriveConfigured(cfg)) {
        gdrivePushWorkspace(true);
      }
    });
  }

  const modal = document.getElementById('gdrive-modal');
  const cancelBtn = document.getElementById('gdrive-modal-cancel-btn');
  const saveBtn = document.getElementById('gdrive-modal-save-btn');
  const disconnectBtn = document.getElementById('gdrive-disconnect-btn');
  const deleteRemoteBtn = document.getElementById('gdrive-delete-remote-btn');
  const authBtn = document.getElementById('gdrive-authorize-btn');
  const codeRow = document.getElementById('gdrive-code-exchange-row');
  const exchangeBtn = document.getElementById('gdrive-exchange-code-btn');
  const feedback = document.getElementById('gdrive-modal-feedback');

  if (cancelBtn && modal) {
    cancelBtn.addEventListener('click', () => modal.classList.add('hidden'));
  }

  if (authBtn) {
    authBtn.addEventListener('click', async () => {
      const clientId = document.getElementById('gdrive-client-id').value.trim();
      if (!clientId) {
        if (feedback) {
          feedback.style.color = 'var(--color-danger)';
          feedback.textContent = 'Please enter your Google OAuth 2.0 Client ID first.';
        }
        return;
      }
      const redirectUri = 'http://localhost';
      // PKCE: the code is useless without this verifier, which never leaves the app.
      const pkce = await createPkcePair();
      const stateToken = base64UrlFromBytes(crypto.getRandomValues(new Uint8Array(16)));
      localStorage.setItem(GDRIVE_PKCE_KEY, JSON.stringify({ verifier: pkce.verifier, state: stateToken, createdAt: Date.now() }));
      const authUrl =
        `https://accounts.google.com/o/oauth2/v2/auth?` +
        `client_id=${encodeURIComponent(clientId)}` +
        `&redirect_uri=${encodeURIComponent(redirectUri)}` +
        `&response_type=code` +
        `&scope=${encodeURIComponent(GDRIVE_SCOPE)}` +
        `&access_type=offline` +
        `&prompt=consent` +
        `&code_challenge=${encodeURIComponent(pkce.challenge)}` +
        `&code_challenge_method=${pkce.method}` +
        `&state=${encodeURIComponent(stateToken)}`;

      window.open(authUrl, '_blank', 'noopener,noreferrer');
      if (codeRow) codeRow.classList.remove('hidden');
      if (feedback) {
        feedback.style.color = 'var(--color-primary)';
        feedback.textContent = 'After approving in your browser, copy the "code=..." value from the redirected URL (http://localhost/?code=...) and paste it above.';
      }
    });
  }

  if (exchangeBtn) {
    exchangeBtn.addEventListener('click', async () => {
      const clientId = document.getElementById('gdrive-client-id').value.trim();
      const clientSecret = document.getElementById('gdrive-client-secret').value.trim();
      let rawCode = document.getElementById('gdrive-auth-code').value.trim();
      if (!clientId || !rawCode) {
        if (feedback) {
          feedback.style.color = 'var(--color-danger)';
          feedback.textContent = 'Client ID and authorization code are required.';
        }
        return;
      }
      const pkceSaved = readJSONKey(GDRIVE_PKCE_KEY, null);
      // Allow pasting full redirected URL or raw code
      if (rawCode.includes('code=')) {
        try {
          const urlObj = new URL(rawCode.startsWith('http') ? rawCode : `http://localhost/?${rawCode}`);
          const returnedState = urlObj.searchParams.get('state');
          if (pkceSaved && returnedState && returnedState !== pkceSaved.state) {
            if (feedback) {
              feedback.style.color = 'var(--color-danger)';
              feedback.textContent = 'This code belongs to a different sign-in attempt. Click Authorize again.';
            }
            return;
          }
          rawCode = urlObj.searchParams.get('code') || rawCode;
        } catch (_) {}
      }

      try {
        if (feedback) {
          feedback.style.color = 'var(--text-secondary)';
          feedback.textContent = 'Exchanging authorization code for tokens...';
        }
        const body = new URLSearchParams({
          code: rawCode,
          client_id: clientId,
          redirect_uri: 'http://localhost',
          grant_type: 'authorization_code'
        });
        if (clientSecret) body.set('client_secret', clientSecret);
        if (pkceSaved && pkceSaved.verifier) body.set('code_verifier', pkceSaved.verifier);

        const resp = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString()
        });
        const data = await resp.json();
        if (!resp.ok || !data.access_token) {
          throw new Error(data.error_description || data.error || 'Token exchange failed');
        }
        document.getElementById('gdrive-access-token').value = data.access_token;
        if (data.refresh_token) {
          document.getElementById('gdrive-refresh-token').value = data.refresh_token;
        }
        const cfg = loadGDriveConfig();
        cfg.clientId = clientId;
        cfg.clientSecret = clientSecret;
        cfg.accessToken = data.access_token;
        if (data.refresh_token) cfg.refreshToken = data.refresh_token;
        cfg.tokenExpiry = Date.now() + ((data.expires_in || 3500) * 1000);
        saveGDriveConfig(cfg);
        localStorage.removeItem(GDRIVE_PKCE_KEY);
        if (feedback) {
          feedback.style.color = 'var(--color-success)';
          feedback.textContent = 'Authorized! Click "Save & Test" to verify your /SidewinderNotes folder.';
        }
      } catch (err) {
        if (feedback) {
          feedback.style.color = 'var(--color-danger)';
          feedback.textContent = `Exchange error: ${err.message}`;
        }
      }
    });
  }

  if (saveBtn) {
    saveBtn.addEventListener('click', async () => {
      const cfg = loadGDriveConfig();
      const newFolderName = document.getElementById('gdrive-folder-name').value.trim() || 'SidewinderNotes';
      if (newFolderName !== cfg.folderName) {
        cfg.folderId = '';
        cfg.fileId = '';
        cfg.remoteVersion = '';
        cfg.lastPushedSig = '';
      }
      cfg.folderName = newFolderName;
      cfg.clientId = document.getElementById('gdrive-client-id').value.trim();
      cfg.clientSecret = document.getElementById('gdrive-client-secret').value.trim();
      cfg.refreshToken = document.getElementById('gdrive-refresh-token').value.trim();
      cfg.accessToken = document.getElementById('gdrive-access-token').value.trim();
      saveGDriveConfig(cfg);

      if (!isGDriveConfigured(cfg)) {
        if (feedback) {
          feedback.style.color = 'var(--color-danger)';
          feedback.textContent = 'Provide an Access Token or (Client ID + Refresh Token) to connect.';
        }
        return;
      }

      try {
        if (feedback) {
          feedback.style.color = 'var(--text-secondary)';
          feedback.textContent = `Verifying dedicated /${cfg.folderName} folder in Google Drive...`;
        }
        await ensureGDriveDedicatedFolder(cfg);
        updateGDriveStatusUI('connected');
        if (feedback) {
          feedback.style.color = 'var(--color-success)';
          feedback.textContent = `Connected! Folder "/${cfg.folderName}" is ready in Google Drive.`;
        }
        setTimeout(() => modal.classList.add('hidden'), 900);
      } catch (err) {
        updateGDriveStatusUI('error', err.message);
        if (feedback) {
          feedback.style.color = 'var(--color-danger)';
          feedback.textContent = `Connection test failed: ${err.message}`;
        }
      }
    });
  }

  if (disconnectBtn) {
    disconnectBtn.addEventListener('click', () => {
      localStorage.removeItem(GDRIVE_STORAGE_KEY);
      document.getElementById('gdrive-client-id').value = '';
      document.getElementById('gdrive-client-secret').value = '';
      document.getElementById('gdrive-refresh-token').value = '';
      document.getElementById('gdrive-access-token').value = '';
      updateGDriveStatusUI();
      if (feedback) {
        feedback.style.color = 'var(--text-secondary)';
        feedback.textContent = 'Disconnected from Google Drive.';
      }
    });
  }

  if (deleteRemoteBtn) {
    deleteRemoteBtn.addEventListener('click', gdriveDeleteRemoteFile);
  }
}

function updateSidebarUI() {
  if (state.sidebarOpen) {
    flowsSidebar.classList.remove('collapsed');
  } else {
    flowsSidebar.classList.add('collapsed');
  }
  renderSidebarFlows();
}

function selectActiveFlow(flowId) {
  state.activeFlowId = flowId;
  selectedNoteIds.clear();
  
  const flow = getActiveFlow();
  const computed = computeSprintsAndMembership(flow);
  if (computed.activeSprints.length > 0) {
    state.canvasSubView = 'sprints';
    state.kanbanActiveView = `sprint-${computed.activeSprints[0].id}`;
  } else {
    state.canvasSubView = 'backlog';
    state.kanbanActiveView = 'backlog';
  }
  
  populateFlowSelector();
  renderSidebarFlows();
  saveToLocalStorage();
  
  if (state.currentView === 'canvas') renderCanvas();
  else renderKanban();
}

function populateFlowSelector() {
  flowSelect.innerHTML = '';
  state.flows.forEach(flow => {
    const option = document.createElement('option');
    option.value = flow.id;
    option.textContent = flow.name;
    option.selected = flow.id === state.activeFlowId;
    flowSelect.appendChild(option);
  });
  
  flowSelect.onchange = (e) => {
    selectActiveFlow(e.target.value);
  };
}

function renderSidebarFlows() {
  flowList.innerHTML = '';
  state.flows.forEach(flow => {
    const item = document.createElement('div');
    item.className = `flow-item ${flow.id === state.activeFlowId ? 'active' : ''}`;
    
    const nameSpan = document.createElement('span');
    nameSpan.className = 'flow-name';
    nameSpan.textContent = flow.name;
    nameSpan.addEventListener('click', () => {
      selectActiveFlow(flow.id);
    });
    
    item.appendChild(nameSpan);

    const actionsRight = document.createElement('div');
    actionsRight.style.display = 'flex';
    actionsRight.style.alignItems = 'center';
    actionsRight.style.gap = '4px';

    const dupFlowBtn = document.createElement('div');
    dupFlowBtn.className = 'flow-delete';
    dupFlowBtn.title = 'Duplicate entire Flow';
    dupFlowBtn.innerHTML = `
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
      </svg>
    `;
    dupFlowBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      duplicateFlow(flow.id);
    });
    actionsRight.appendChild(dupFlowBtn);
    
    if (state.flows.length > 1) {
      const delBtn = document.createElement('div');
      delBtn.className = 'flow-delete';
      delBtn.title = 'Delete Flow';
      delBtn.innerHTML = `
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="3 6 5 6 21 6"></polyline>
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
        </svg>
      `;
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (confirm(`Are you sure you want to delete "${flow.name}"?`)) {
          state.flows = state.flows.filter(f => f.id !== flow.id);
          const nextFlowId = state.activeFlowId === flow.id ? state.flows[0].id : state.activeFlowId;
          selectActiveFlow(nextFlowId);
        }
      });
      actionsRight.appendChild(delBtn);
    }
    item.appendChild(actionsRight);
    
    flowList.appendChild(item);
  });
}

// --- Canvas Controls & Navigation ---
function updateCanvasTransform() {
  canvasContent.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
  canvasGrid.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
  const resetBtn = document.getElementById('canvas-zoom-reset-btn');
  if (resetBtn) {
    resetBtn.textContent = `${Math.round(state.zoom * 100)}%`;
  }
  renderMinimap();
}

function zoomCanvasAroundCenter(targetZoom) {
  const rect = canvasContainer.getBoundingClientRect();
  const centerX = (rect.width || window.innerWidth) / 2;
  const centerY = (rect.height || window.innerHeight) / 2;
  const worldX = (centerX - state.panX) / state.zoom;
  const worldY = (centerY - state.panY) / state.zoom;

  const newZoom = Math.min(Math.max(targetZoom, 0.15), 3.0);
  state.zoom = newZoom;
  state.panX = centerX - worldX * newZoom;
  state.panY = centerY - worldY * newZoom;
  updateCanvasTransform();
  saveToLocalStorage();
}

function fitCanvasToVisibleNotes() {
  const flow = getActiveFlow();
  const visibleIds = window.visibleNoteIdsOnCanvas || new Set(flow.notes.map(n => n.id));
  const visibleNotes = flow.notes.filter(n => visibleIds.has(n.id));
  const rect = canvasContainer.getBoundingClientRect();
  const cw = rect.width || window.innerWidth;
  const ch = rect.height || window.innerHeight;

  if (visibleNotes.length === 0) {
    state.zoom = 1.0;
    state.panX = cw / 2 - 450;
    state.panY = ch / 2 - 250;
    updateCanvasTransform();
    saveToLocalStorage();
    return;
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  visibleNotes.forEach(n => {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + 300);
    maxY = Math.max(maxY, n.y + 340);
  });

  const pad = 80;
  const boxW = Math.max(maxX - minX + pad * 2, 400);
  const boxH = Math.max(maxY - minY + pad * 2, 400);
  const fitZoom = Math.min(Math.max(Math.min(cw / boxW, ch / boxH), 0.2), 1.25);

  const worldCenterX = (minX + maxX) / 2;
  const worldCenterY = (minY + maxY) / 2;

  state.zoom = fitZoom;
  state.panX = cw / 2 - worldCenterX * fitZoom;
  state.panY = ch / 2 - worldCenterY * fitZoom;
  updateCanvasTransform();
  saveToLocalStorage();
}

function initCanvasZoomControls() {
  const zoomInBtn = document.getElementById('canvas-zoom-in-btn');
  const zoomOutBtn = document.getElementById('canvas-zoom-out-btn');
  const zoomResetBtn = document.getElementById('canvas-zoom-reset-btn');
  const zoomFitBtn = document.getElementById('canvas-zoom-fit-btn');

  if (zoomInBtn) {
    zoomInBtn.addEventListener('click', () => zoomCanvasAroundCenter(state.zoom * 1.2));
  }
  if (zoomOutBtn) {
    zoomOutBtn.addEventListener('click', () => zoomCanvasAroundCenter(state.zoom / 1.2));
  }
  if (zoomResetBtn) {
    zoomResetBtn.addEventListener('click', () => zoomCanvasAroundCenter(1.0));
  }
  if (zoomFitBtn) {
    zoomFitBtn.addEventListener('click', fitCanvasToVisibleNotes);
  }
}

// --- Interactive Canvas Minimap (Bottom-Right) ---
let minimapState = {
  minX: 0,
  minY: 0,
  scale: 0.05,
  offsetX: 0,
  offsetY: 0,
  isDragging: false
};

function computeMinimapBounds() {
  const flow = getActiveFlow();
  const visibleIds = window.visibleNoteIdsOnCanvas || new Set((flow && flow.notes ? flow.notes : []).map(n => n.id));
  const visibleNotes = (flow && flow.notes ? flow.notes : []).filter(n => visibleIds.has(n.id));

  const rect = canvasContainer.getBoundingClientRect();
  const cw = rect.width || window.innerWidth;
  const ch = rect.height || window.innerHeight;

  const viewLeft = -state.panX / state.zoom;
  const viewTop = -state.panY / state.zoom;
  const viewRight = viewLeft + cw / state.zoom;
  const viewBottom = viewTop + ch / state.zoom;

  let minX = viewLeft;
  let minY = viewTop;
  let maxX = viewRight;
  let maxY = viewBottom;

  visibleNotes.forEach(n => {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + 300);
    maxY = Math.max(maxY, n.y + 340);
  });

  const pad = 350;
  minX -= pad;
  minY -= pad;
  maxX += pad;
  maxY += pad;

  return {
    minX,
    minY,
    maxX,
    maxY,
    viewLeft,
    viewTop,
    viewWidth: cw / state.zoom,
    viewHeight: ch / state.zoom,
    visibleNotes,
    visibleIds
  };
}

function renderMinimap() {
  const minimapCanvas = document.getElementById('canvas-minimap');
  if (!minimapCanvas || state.currentView !== 'canvas') return;

  const dpr = window.devicePixelRatio || 1;
  const cssW = 200;
  const cssH = 130;
  if (minimapCanvas.width !== Math.round(cssW * dpr) || minimapCanvas.height !== Math.round(cssH * dpr)) {
    minimapCanvas.width = Math.round(cssW * dpr);
    minimapCanvas.height = Math.round(cssH * dpr);
  }

  const ctx = minimapCanvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const bounds = computeMinimapBounds();
  const worldW = Math.max(bounds.maxX - bounds.minX, 100);
  const worldH = Math.max(bounds.maxY - bounds.minY, 100);

  const scale = Math.min(cssW / worldW, cssH / worldH);
  const offsetX = (cssW - worldW * scale) / 2;
  const offsetY = (cssH - worldH * scale) / 2;

  minimapState.minX = bounds.minX;
  minimapState.minY = bounds.minY;
  minimapState.scale = scale;
  minimapState.offsetX = offsetX;
  minimapState.offsetY = offsetY;

  const toMapX = (wx) => offsetX + (wx - bounds.minX) * scale;
  const toMapY = (wy) => offsetY + (wy - bounds.minY) * scale;

  // Draw connection lines on minimap
  const flow = getActiveFlow();
  if (flow && Array.isArray(flow.connections)) {
    ctx.strokeStyle = 'rgba(88, 166, 255, 0.45)';
    ctx.lineWidth = 1;
    flow.connections.forEach(conn => {
      if (!bounds.visibleIds.has(conn.from) || !bounds.visibleIds.has(conn.to)) return;
      const nFrom = bounds.visibleNotes.find(n => n.id === conn.from);
      const nTo = bounds.visibleNotes.find(n => n.id === conn.to);
      if (nFrom && nTo) {
        ctx.beginPath();
        ctx.moveTo(toMapX(nFrom.x + 300), toMapY(nFrom.y + 170));
        ctx.lineTo(toMapX(nTo.x), toMapY(nTo.y + 170));
        ctx.stroke();
      }
    });
  }

  // Draw visible notes on minimap
  bounds.visibleNotes.forEach(note => {
    const nx = toMapX(note.x);
    const ny = toMapY(note.y);
    const nw = Math.max(300 * scale, 4);
    const nh = Math.max(340 * scale, 4);

    ctx.fillStyle = note.bgColor || 'hsla(210, 70%, 25%, 0.6)';
    ctx.fillRect(nx, ny, nw, nh);

    ctx.strokeStyle = (note.bgColor || 'hsla(210, 70%, 25%, 0.6)').replace('0.6', '0.95');
    ctx.lineWidth = 1;
    ctx.strokeRect(nx, ny, nw, nh);
  });

  // Draw visible viewport rectangle on minimap
  const vx = toMapX(bounds.viewLeft);
  const vy = toMapY(bounds.viewTop);
  const vw = Math.max(bounds.viewWidth * scale, 6);
  const vh = Math.max(bounds.viewHeight * scale, 6);

  ctx.fillStyle = 'rgba(88, 166, 255, 0.14)';
  ctx.fillRect(vx, vy, vw, vh);
  ctx.strokeStyle = '#58a6ff';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(vx, vy, vw, vh);
}

function initMinimap() {
  const minimapCanvas = document.getElementById('canvas-minimap');
  const toggleBtn = document.getElementById('minimap-toggle-btn');
  const minimapBody = document.getElementById('minimap-body');

  if (toggleBtn && minimapBody) {
    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const collapsed = minimapBody.classList.toggle('collapsed');
      toggleBtn.textContent = collapsed ? '+' : '−';
      if (!collapsed) renderMinimap();
    });
  }

  if (!minimapCanvas) return;

  const panViewportFromMinimapEvent = (e) => {
    const rect = minimapCanvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const worldX = minimapState.minX + (mx - minimapState.offsetX) / (minimapState.scale || 0.05);
    const worldY = minimapState.minY + (my - minimapState.offsetY) / (minimapState.scale || 0.05);

    const cRect = canvasContainer.getBoundingClientRect();
    const cw = cRect.width || window.innerWidth;
    const ch = cRect.height || window.innerHeight;

    state.panX = cw / 2 - worldX * state.zoom;
    state.panY = ch / 2 - worldY * state.zoom;
    updateCanvasTransform();
  };

  minimapCanvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    minimapState.isDragging = true;
    minimapCanvas.setPointerCapture(e.pointerId);
    panViewportFromMinimapEvent(e);
  });

  minimapCanvas.addEventListener('pointermove', (e) => {
    if (!minimapState.isDragging) return;
    e.preventDefault();
    e.stopPropagation();
    panViewportFromMinimapEvent(e);
  });

  const stopMinimapDrag = (e) => {
    if (!minimapState.isDragging) return;
    e.stopPropagation();
    minimapState.isDragging = false;
    if (minimapCanvas.hasPointerCapture && minimapCanvas.hasPointerCapture(e.pointerId)) {
      minimapCanvas.releasePointerCapture(e.pointerId);
    }
    saveToLocalStorage();
  };

  minimapCanvas.addEventListener('pointerup', stopMinimapDrag);
  minimapCanvas.addEventListener('pointercancel', stopMinimapDrag);
}

function initCanvasListeners() {
  canvasContainer.addEventListener('pointerdown', (e) => {
    if (isCanvasPinching) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const isHeader = e.target.closest('.note-header') || e.target.closest('.drag-handle');
    const isPort = e.target.closest('.port');
    const isPhoneCard = isPhoneLayout() && Boolean(e.target.closest('.note-node'));
    const isControl = e.target.closest('button') || e.target.closest('select') || e.target.closest('input') || e.target.closest('textarea') || e.target.closest('.color-picker-popover') || e.target.closest('.sketch-canvas') || e.target.closest('.markdown-preview-pane');
    
    if (!isHeader && !isPort && !isControl && !isPhoneCard) {
      isPanning = true;
      canvasContainer.style.cursor = 'grabbing';
      panStart.x = e.clientX;
      panStart.y = e.clientY;
      panOffset.x = state.panX;
      panOffset.y = state.panY;
    }
  });

  // Two-finger pinch-to-zoom & pan on the main canvas (mobile / touchscreens)
  canvasContainer.addEventListener('touchstart', (e) => {
    if (e.target.closest('.sketch-canvas')) return;
    if (e.touches.length >= 2) {
      e.preventDefault();
      isCanvasPinching = true;
      isPanning = false;
      pendingDragNode = null;
      if (dragNode) {
        const cardEl = document.querySelector(`.note-node[data-id="${dragNode.id}"]`);
        if (cardEl) cardEl.style.zIndex = 5;
        dragNode = null;
      }

      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const rect = canvasContainer.getBoundingClientRect();
      const midX = (t0.clientX + t1.clientX) / 2 - rect.left;
      const midY = (t0.clientY + t1.clientY) / 2 - rect.top;
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);

      canvasPinchState = {
        dist0: Math.max(dist, 10),
        zoom0: state.zoom,
        worldX: (midX - state.panX) / state.zoom,
        worldY: (midY - state.panY) / state.zoom
      };
    }
  }, { passive: false });

  canvasContainer.addEventListener('touchmove', (e) => {
    if (!isCanvasPinching || !canvasPinchState || e.touches.length < 2) return;
    if (e.target.closest('.sketch-canvas')) return;
    e.preventDefault();

    const t0 = e.touches[0];
    const t1 = e.touches[1];
    const rect = canvasContainer.getBoundingClientRect();
    const midX = (t0.clientX + t1.clientX) / 2 - rect.left;
    const midY = (t0.clientY + t1.clientY) / 2 - rect.top;
    const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);

    const newZoom = Math.min(Math.max(canvasPinchState.zoom0 * (dist / canvasPinchState.dist0), 0.15), 3.0);
    state.zoom = newZoom;
    state.panX = midX - canvasPinchState.worldX * newZoom;
    state.panY = midY - canvasPinchState.worldY * newZoom;

    updateCanvasTransform();
  }, { passive: false });

  const endCanvasPinch = (e) => {
    if (!isCanvasPinching) return;
    if (e.touches.length === 0) {
      isCanvasPinching = false;
      canvasPinchState = null;
      canvasContainer.style.cursor = 'grab';
      saveToLocalStorage();
    } else if (e.touches.length === 1) {
      // Wait until last finger lifts before allowing single-finger pan again so viewport doesn't jump
      canvasPinchState = null;
    }
  };
  canvasContainer.addEventListener('touchend', endCanvasPinch);
  canvasContainer.addEventListener('touchcancel', endCanvasPinch);
  
  canvasContainer.addEventListener('wheel', (e) => {
    // Allow scrolling inside note textareas, markdown preview, or zooming inside a sketch canvas
    if (e.target.closest('.note-textarea') || e.target.closest('.markdown-preview-pane') || e.target.closest('.sketch-canvas')) {
      return;
    }
    e.preventDefault();
    
    const rect = canvasContainer.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    
    const canvasX = (mouseX - state.panX) / state.zoom;
    const canvasY = (mouseY - state.panY) / state.zoom;
    
    const zoomFactor = 1.1;
    let newZoom = state.zoom;
    if (e.deltaY < 0) {
      newZoom *= zoomFactor;
    } else {
      newZoom /= zoomFactor;
    }
    
    state.zoom = Math.min(Math.max(newZoom, 0.15), 3.0);
    state.panX = mouseX - canvasX * state.zoom;
    state.panY = mouseY - canvasY * state.zoom;
    
    updateCanvasTransform();
    saveToLocalStorage();
  }, { passive: false });
}

// --- Graph Traversal & Sprint Mapping Algorithm ---
function computeSprintsAndMembership(flow) {
  if (!flow.sprints) flow.sprints = [];
  if (!flow.notes) flow.notes = [];
  if (!flow.connections) flow.connections = [];
  
  const validNoteIds = new Set(flow.notes.map(n => n.id));

  const noteSprints = {};
  flow.notes.forEach(note => {
    noteSprints[note.id] = new Set();
  });
  
  const sprints = flow.sprints.map(s => {
    const cleanExplicit = (s.explicitNoteIds || []).filter(nid => validNoteIds.has(nid));
    return {
      id: s.id,
      name: s.name,
      category: s.category || 'General',
      explicitNoteIds: cleanExplicit,
      noteIds: new Set(cleanExplicit),
      isAuto: false
    };
  });
  
  // --- 1. Find Connected Components ---
  const adj = {};
  flow.notes.forEach(n => adj[n.id] = []);
  flow.connections.forEach(conn => {
    if (adj[conn.from] && adj[conn.to]) {
      adj[conn.from].push(conn.to);
      adj[conn.to].push(conn.from);
    }
  });
  
  const visitedComponents = new Set();
  const components = [];
  flow.notes.forEach(n => {
    if (!visitedComponents.has(n.id)) {
      const comp = [];
      const queue = [n.id];
      visitedComponents.add(n.id);
      while (queue.length > 0) {
        const curr = queue.shift();
        comp.push(curr);
        adj[curr].forEach(neighbor => {
          if (!visitedComponents.has(neighbor)) {
            visitedComponents.add(neighbor);
            queue.push(neighbor);
          }
        });
      }
      if (comp.length >= 2) {
        comp.sort();
        components.push(comp);
      }
    }
  });
  
  // --- 2. Merge/Create Implicit Sprints ---
  components.forEach(comp => {
    const overlappingSprints = sprints.filter(s => 
      comp.some(noteId => s.explicitNoteIds.includes(noteId))
    );
    
    if (overlappingSprints.length === 0) {
      const titles = comp.map(nid => {
        const note = flow.notes.find(n => n.id === nid);
        return note ? note.title : '';
      }).filter(t => t).slice(0, 2);
      
      const sprintName = titles.length > 0 ? `Flow: ${titles.join(' & ')}` : `Flow Component`;
      
      sprints.push({
        id: `auto-sprint-${comp.join('-')}`,
        name: sprintName,
        category: 'Flow Sprints',
        explicitNoteIds: [...comp],
        noteIds: new Set(comp),
        isAuto: true
      });
    }
  });
  
  // --- 3. Downstream & Upstream BFS Propagation ---
  const downstreamAdjacency = {};
  flow.notes.forEach(n => downstreamAdjacency[n.id] = []);
  const upstreamAdjacency = {};
  flow.notes.forEach(n => upstreamAdjacency[n.id] = []);
  
  flow.connections.forEach(conn => {
    if (downstreamAdjacency[conn.from] && validNoteIds.has(conn.to)) {
      downstreamAdjacency[conn.from].push(conn.to);
    }
    if (upstreamAdjacency[conn.to] && validNoteIds.has(conn.from)) {
      upstreamAdjacency[conn.to].push(conn.from);
    }
  });
  
  sprints.forEach(sprint => {
    const queue = [...sprint.explicitNoteIds];
    const visited = new Set(sprint.explicitNoteIds);
    
    while (queue.length > 0) {
      const curr = queue.shift();
      if (!validNoteIds.has(curr)) continue;

      sprint.noteIds.add(curr);
      noteSprints[curr].add(sprint.id);
      
      (downstreamAdjacency[curr] || []).forEach(child => {
        if (!visited.has(child)) {
          visited.add(child);
          queue.push(child);
        }
      });
      
      (upstreamAdjacency[curr] || []).forEach(parent => {
        if (!visited.has(parent)) {
          const isExplicitElsewhere = sprints.some(other => 
            other.id !== sprint.id && other.explicitNoteIds.includes(parent)
          );
          if (!isExplicitElsewhere) {
            visited.add(parent);
            queue.push(parent);
          }
        }
      });
    }
  });
  
  // --- 4. Inherited Status Calculations ---
  sprints.forEach(s => {
    const sprintNotesList = flow.notes.filter(n => s.noteIds.has(n.id));
    if (sprintNotesList.length === 0) {
      s.status = 'open';
      return;
    }
    
    const allCompleted = sprintNotesList.every(n => n.status === 'completed');
    const allOpen = sprintNotesList.every(n => n.status === 'open');
    
    if (allCompleted) {
      s.status = 'completed';
    } else if (allOpen) {
      s.status = 'open';
    } else {
      s.status = 'in-progress';
    }
  });
  
  // --- 5. Backlog & Archive Segregations ---
  const activeSprints = [];
  const archivedSprints = [];
  sprints.forEach(s => {
    if (s.status === 'completed' && s.noteIds.size > 0) archivedSprints.push(s);
    else activeSprints.push(s);
  });
  
  const backlogNotes = [];
  const archivedNotes = [];
  
  flow.notes.forEach(note => {
    const noteSprintIds = noteSprints[note.id];
    let inActiveSprint = false;
    
    noteSprintIds.forEach(sid => {
      const spr = sprints.find(s => s.id === sid);
      if (spr && !(spr.status === 'completed' && spr.noteIds.size > 0)) {
        inActiveSprint = true;
      }
    });
    
    if (!inActiveSprint) {
      if (note.status === 'completed') {
        archivedNotes.push(note);
      } else {
        backlogNotes.push(note);
      }
    }
  });
  
  return {
    sprints,
    activeSprints,
    archivedSprints,
    backlogNotes,
    archivedNotes,
    noteSprints
  };
}

// --- Note Templates, Tags, Checklists, & Metadata Helpers ---
const NOTE_TEMPLATES = {
  task: {
    title: 'User Story / Task',
    contentType: 'markdown',
    mdViewMode: 'edit',
    priority: 'medium',
    tags: ['story'],
    bgColor: 'hsla(210, 70%, 25%, 0.6)',
    content: `## Goal\nDescribe the user story or feature objective.\n\n## Acceptance Criteria\n- [ ] Core implementation complete\n- [ ] Edge cases handled\n- [ ] Verified on Desktop & Mobile`
  },
  bug: {
    title: 'Bug: Issue Summary',
    contentType: 'markdown',
    mdViewMode: 'edit',
    priority: 'high',
    tags: ['bug'],
    bgColor: 'hsla(350, 70%, 25%, 0.6)',
    content: `## Steps to Reproduce\n1. Go to...\n2. Click on...\n\n## Expected vs Actual\n- **Expected:** \n- **Actual:** \n\n## Fix Checklist\n- [ ] Root cause identified\n- [ ] Fix verified`
  },
  meeting: {
    title: `Meeting Notes (${new Date().toISOString().slice(0, 10)})`,
    contentType: 'markdown',
    mdViewMode: 'edit',
    priority: 'low',
    tags: ['meeting'],
    bgColor: 'hsla(270, 65%, 25%, 0.6)',
    content: `## Agenda & Key Points\n- Topic 1:\n- Topic 2:\n\n## Action Items\n- [ ] Follow up on deliverables\n- [ ] Update sprint board`
  },
  checklist: {
    title: 'Action Checklist',
    contentType: 'markdown',
    mdViewMode: 'preview',
    priority: 'medium',
    tags: ['todo'],
    bgColor: 'hsla(140, 60%, 22%, 0.6)',
    content: `### Tasks\n- [ ] First action item\n- [ ] Second action item\n- [ ] Third action item`
  },
  code: {
    title: 'Code Snippet',
    contentType: 'python',
    mdViewMode: 'edit',
    priority: 'none',
    tags: ['code'],
    bgColor: 'hsla(220, 15%, 15%, 0.6)',
    content: `def process_items(items: list) -> list:\n    # Write snippet here\n    return [item for item in items if item is not None]\n`
  }
};

function getNoteTags(note) {
  const tagSet = new Set();
  if (Array.isArray(note.tags)) {
    note.tags.forEach(t => {
      const clean = String(t || '').trim().replace(/^#+/, '').toLowerCase();
      if (clean) tagSet.add(clean);
    });
  }
  // Code notes are full of '#' (comments, hex colors, shebangs) - don't mine them for tags.
  if (CODE_CONTENT_TYPES.includes(note.contentType)) return Array.from(tagSet);
  const text = String(note.content || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ');
  const regex = /(?:^|\s)#([a-zA-Z][a-zA-Z0-9_-]{1,24})\b/gm;
  let m;
  while ((m = regex.exec(text)) !== null) {
    tagSet.add(m[1].toLowerCase());
  }
  return Array.from(tagSet);
}

function getAllFlowTags(flow) {
  const all = new Set();
  ((flow && flow.notes) || []).forEach(n => {
    getNoteTags(n).forEach(t => all.add(t));
  });
  return Array.from(all).sort();
}

function getNoteChecklistProgress(note) {
  const lines = String((note && note.content) || '').split('\n');
  let total = 0;
  let done = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*[-*+]\s+\[([ xX])\]\s+/);
    if (m) {
      total++;
      if (m[1].toLowerCase() === 'x') done++;
    }
  }
  if (total === 0) return null; // no checklist -> no "0/0" badge
  return {
    total,
    done,
    percent: Math.round((done / total) * 100)
  };
}

function toggleNoteChecklistItem(note, lineIndex) {
  const lines = String(note.content || '').split('\n');
  if (lineIndex < 0 || lineIndex >= lines.length) return false;
  const line = lines[lineIndex];
  if (/^(\s*[-*+]\s+\[)[ ](\]\s+.*)$/.test(line)) {
    lines[lineIndex] = line.replace(/^(\s*[-*+]\s+\[)[ ](\]\s+.*)$/, '$1x$2');
  } else if (/^(\s*[-*+]\s+\[)[xX](\]\s+.*)$/.test(line)) {
    lines[lineIndex] = line.replace(/^(\s*[-*+]\s+\[)[xX](\]\s+.*)$/, '$1 $2');
  } else {
    return false;
  }
  note.content = lines.join('\n');
  saveToLocalStorage();
  return true;
}

function isNoteOverdue(note) {
  if (!note || !note.dueDate || note.status === 'completed') return false;
  return note.dueDate < todayLocalISO();
}

function noteMatchesMetaFilters(note, priorityFilter, tagFilter) {
  if (priorityFilter && priorityFilter !== 'all') {
    if ((note.priority || 'none') !== priorityFilter) return false;
  }
  if (tagFilter && tagFilter !== 'all') {
    const tags = getNoteTags(note);
    if (!tags.includes(tagFilter)) return false;
  }
  return true;
}

// --- Dynamic CRUD for notes ---
function createNewNote(status = 'open', templateKey = '') {
  const flow = getActiveFlow();
  const computed = computeSprintsAndMembership(flow);
  
  const rect = canvasContainer.getBoundingClientRect();
  const centerX = (rect.width || window.innerWidth) / 2;
  const centerY = (rect.height || window.innerHeight) / 2;
  
  const baseCanvasX = Math.round((centerX - state.panX) / state.zoom) - 150;
  const baseCanvasY = Math.round((centerY - state.panY) / state.zoom) - 170;
  const overlapCount = flow.notes.filter(n => Math.abs(n.x - baseCanvasX) < 40 && Math.abs(n.y - baseCanvasY) < 40).length;
  const canvasX = baseCanvasX + (overlapCount * 20);
  const canvasY = baseCanvasY + (overlapCount * 20);
  
  const id = genId('note');
  const colors = ['hsla(210, 70%, 25%, 0.6)', 'hsla(270, 65%, 25%, 0.6)', 'hsla(25, 75%, 25%, 0.6)', 'hsla(140, 60%, 22%, 0.6)'];
  const randomColor = colors[Math.floor(Math.random() * colors.length)];
  const tpl = templateKey && NOTE_TEMPLATES[templateKey] ? NOTE_TEMPLATES[templateKey] : null;
  
  const newNote = {
    id: id,
    title: tpl ? tpl.title : 'New Note',
    content: tpl ? tpl.content : '',
    contentType: tpl ? tpl.contentType : 'text',
    mdViewMode: tpl ? tpl.mdViewMode : 'edit',
    bgColor: tpl ? tpl.bgColor : randomColor,
    fontColor: '#f0f6fc',
    fontSize: '14px',
    status: status,
    priority: tpl ? tpl.priority : 'none',
    dueDate: '',
    tags: tpl && Array.isArray(tpl.tags) ? [...tpl.tags] : [],
    attachments: [],
    width: 300,
    height: 340,
    collapsed: false,
    x: canvasX,
    y: canvasY,
    drawing: { strokes: [], zoom: 1, panX: 0, panY: 0 },
    activeTab: 'text'
  };
  
  flow.notes.push(newNote);
  
  if (state.currentView === 'kanban') {
    if (state.kanbanActiveView.startsWith('sprint-')) {
      const sprintId = state.kanbanActiveView.replace('sprint-', '');
      const manualSprint = flow.sprints.find(s => s.id === sprintId);
      if (manualSprint) {
        if (!manualSprint.explicitNoteIds) manualSprint.explicitNoteIds = [];
        manualSprint.explicitNoteIds.push(id);
      } else {
        const autoSprint = computed.sprints.find(s => s.id === sprintId && s.isAuto);
        if (autoSprint) {
          const promoted = {
            id: genId('sprint'),
            name: autoSprint.name,
            category: autoSprint.category,
            explicitNoteIds: [...autoSprint.explicitNoteIds, id]
          };
          flow.sprints.push(promoted);
          state.kanbanActiveView = `sprint-${promoted.id}`;
        }
      }
    } else if (state.kanbanActiveView === 'archive' && status !== 'completed') {
      newNote.status = 'completed';
    }
  } else if (state.currentView === 'canvas') {
    if (state.canvasSubView === 'sprints') {
      let targetSprint = flow.sprints.find(s => {
        const compSprint = computed.activeSprints.find(cs => cs.id === s.id);
        if (!compSprint) return false;
        if (state.canvasGroupFilter !== 'all' && compSprint.category !== state.canvasGroupFilter) return false;
        return true;
      });
      if (targetSprint) {
        if (!targetSprint.explicitNoteIds) targetSprint.explicitNoteIds = [];
        targetSprint.explicitNoteIds.push(id);
        if (state.canvasStatusFilter !== 'all') {
          state.canvasStatusFilter = 'all';
        }
      } else {
        state.canvasSubView = 'backlog';
      }
    } else if (state.canvasSubView === 'archive') {
      newNote.status = 'completed';
    }
  }
  
  saveToLocalStorage();
  
  if (state.currentView === 'canvas') {
    renderCanvas();
    const input = document.querySelector(`.note-node[data-id="${id}"] .note-title-input`);
    if (input) {
      input.focus();
      input.select();
    }
  } else {
    renderKanban();
  }
}

function deleteNote(id, { silent = false } = {}) {
  const flow = getActiveFlow();
  const note = flow.notes.find(n => n.id === id);
  if (!note) return;
  if (!Array.isArray(flow.trash)) flow.trash = [];

  // Move to Trash, remembering links and sprint membership so Restore can put it back.
  const trashed = JSON.parse(jsonWithoutRuntimeFields(note, false));
  trashed.deletedAt = Date.now();
  trashed.trashMeta = {
    connections: flow.connections.filter(c => c.from === id || c.to === id),
    sprintIds: (flow.sprints || []).filter(s => (s.explicitNoteIds || []).includes(id)).map(s => s.id)
  };
  flow.trash.unshift(trashed);

  flow.notes = flow.notes.filter(n => n.id !== id);
  flow.connections = flow.connections.filter(c => c.from !== id && c.to !== id);
  
  if (flow.sprints) {
    flow.sprints.forEach(s => {
      if (s.explicitNoteIds) {
        s.explicitNoteIds = s.explicitNoteIds.filter(nid => nid !== id);
      }
    });
  }
  
  selectedNoteIds.delete(id);
  
  saveToLocalStorage(true);
  
  if (state.currentView === 'canvas') {
    renderCanvas();
  } else {
    renderKanban();
  }
  updateHistoryButtons();
  if (!silent) {
    showToast(`Moved "${note.title || 'Untitled'}" to Trash`, {
      actionLabel: 'Undo',
      onAction: () => restoreNoteFromTrash(flow.id, id)
    });
  }
}

function restoreNoteFromTrash(flowId, id) {
  const flow = state.flows.find(f => f.id === flowId);
  if (!flow || !Array.isArray(flow.trash)) return;
  const idx = flow.trash.findIndex(t => t.id === id);
  if (idx === -1) return;
  const [item] = flow.trash.splice(idx, 1);
  const meta = item.trashMeta || {};
  delete item.trashMeta;
  delete item.deletedAt;
  item.updatedAt = Date.now();
  if (flow.notes.some(n => n.id === item.id)) item.id = genId('note');
  flow.notes.push(item);
  const liveIds = new Set(flow.notes.map(n => n.id));
  (meta.connections || []).forEach(c => {
    if (liveIds.has(c.from) && liveIds.has(c.to) && !flow.connections.some(x => x.from === c.from && x.to === c.to)) {
      flow.connections.push(c);
    }
  });
  (meta.sprintIds || []).forEach(sid => {
    const sp = (flow.sprints || []).find(s => s.id === sid);
    if (sp) {
      if (!sp.explicitNoteIds) sp.explicitNoteIds = [];
      if (!sp.explicitNoteIds.includes(item.id)) sp.explicitNoteIds.push(item.id);
    }
  });
  saveToLocalStorage(true);
  if (flow.id === state.activeFlowId) {
    if (state.currentView === 'canvas') renderCanvas();
    else renderKanban();
  }
  updateHistoryButtons();
  renderTrashModal();
}

function purgeNoteFromTrash(flowId, id) {
  const flow = state.flows.find(f => f.id === flowId);
  if (!flow || !Array.isArray(flow.trash)) return;
  flow.trash = flow.trash.filter(t => t.id !== id);
  saveToLocalStorage(true);
  updateHistoryButtons();
  renderTrashModal();
}

function renderTrashModal() {
  const modal = document.getElementById('trash-modal');
  if (!modal || modal.classList.contains('hidden')) return;
  const list = document.getElementById('trash-list');
  const flow = getActiveFlow();
  const items = Array.isArray(flow.trash) ? flow.trash : [];
  list.innerHTML = '';
  if (items.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'trash-empty';
    empty.textContent = 'Trash is empty. Deleted notes stay here for 30 days.';
    list.appendChild(empty);
  }
  items.forEach(item => {
    const row = document.createElement('div');
    row.className = 'trash-row';
    const info = document.createElement('div');
    info.className = 'trash-info';
    const title = document.createElement('strong');
    title.textContent = item.title || 'Untitled';
    const when = document.createElement('span');
    const d = new Date(item.deletedAt || 0);
    const daysLeft = Math.max(0, Math.ceil(((item.deletedAt || 0) + TRASH_RETENTION_MS - Date.now()) / 86400000));
    when.textContent = `Deleted ${d.toLocaleString()} • ${daysLeft} day(s) left`;
    info.appendChild(title);
    info.appendChild(when);
    const actions = document.createElement('div');
    actions.className = 'trash-actions';
    const restoreBtn = document.createElement('button');
    restoreBtn.className = 'btn btn-sm btn-primary';
    restoreBtn.type = 'button';
    restoreBtn.textContent = 'Restore';
    restoreBtn.addEventListener('click', () => restoreNoteFromTrash(flow.id, item.id));
    const purgeBtn = document.createElement('button');
    purgeBtn.className = 'btn btn-sm btn-danger';
    purgeBtn.type = 'button';
    purgeBtn.textContent = 'Delete forever';
    purgeBtn.addEventListener('click', () => {
      if (confirm(`Permanently delete "${item.title || 'Untitled'}"?`)) purgeNoteFromTrash(flow.id, item.id);
    });
    actions.appendChild(restoreBtn);
    actions.appendChild(purgeBtn);
    row.appendChild(info);
    row.appendChild(actions);
    list.appendChild(row);
  });
  const emptyBtn = document.getElementById('trash-empty-btn');
  if (emptyBtn) emptyBtn.disabled = items.length === 0;
  const heading = document.getElementById('trash-modal-title');
  if (heading) heading.textContent = `Trash — ${flow.name}`;
}

function initTrashAndHistory() {
  const modal = document.getElementById('trash-modal');
  const openBtn = document.getElementById('open-trash-btn');
  const closeBtn = document.getElementById('trash-close-btn');
  const emptyBtn = document.getElementById('trash-empty-btn');
  const undoBtn = document.getElementById('undo-btn');
  const redoBtn = document.getElementById('redo-btn');
  if (openBtn && modal) {
    openBtn.addEventListener('click', () => {
      modal.classList.remove('hidden');
      renderTrashModal();
    });
  }
  if (closeBtn && modal) closeBtn.addEventListener('click', () => modal.classList.add('hidden'));
  if (modal) {
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.add('hidden'); });
  }
  if (emptyBtn) {
    emptyBtn.addEventListener('click', () => {
      const flow = getActiveFlow();
      if (!flow.trash || flow.trash.length === 0) return;
      if (confirm(`Permanently delete ${flow.trash.length} note(s) from Trash?`)) {
        flow.trash = [];
        saveToLocalStorage(true);
        updateHistoryButtons();
        renderTrashModal();
      }
    });
  }
  if (undoBtn) undoBtn.addEventListener('click', undoLastChange);
  if (redoBtn) redoBtn.addEventListener('click', redoLastChange);

  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const t = e.target;
    const typing = t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
    if (typing) return; // let text fields keep their native undo
    const key = e.key.toLowerCase();
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault();
      undoLastChange();
    } else if ((key === 'z' && e.shiftKey) || key === 'y') {
      e.preventDefault();
      redoLastChange();
    }
  });
  updateHistoryButtons();
}

// --- Connections Rendering (Bézier Curves, Styles, Colors & Labels) ---
let editingConnectionId = null;

function initConnectionEditModal() {
  const modal = document.getElementById('connection-edit-modal');
  const cancelBtn = document.getElementById('conn-cancel-btn');
  const saveBtn = document.getElementById('conn-save-btn');
  const deleteBtn = document.getElementById('conn-delete-btn');
  if (!modal) return;

  cancelBtn.addEventListener('click', () => {
    editingConnectionId = null;
    modal.classList.add('hidden');
  });

  saveBtn.addEventListener('click', () => {
    const flow = getActiveFlow();
    const conn = (flow.connections || []).find(c => c.id === editingConnectionId);
    if (conn) {
      conn.label = document.getElementById('conn-label-input').value.trim();
      conn.style = document.getElementById('conn-style-select').value || 'solid';
      conn.color = document.getElementById('conn-color-select').value || '#58a6ff';
      saveToLocalStorage();
      renderConnections();
    }
    editingConnectionId = null;
    modal.classList.add('hidden');
  });

  deleteBtn.addEventListener('click', () => {
    const flow = getActiveFlow();
    if (editingConnectionId) {
      flow.connections = (flow.connections || []).filter(c => c.id !== editingConnectionId);
      saveToLocalStorage();
      renderCanvas();
    }
    editingConnectionId = null;
    modal.classList.add('hidden');
  });
}

function openConnectionEditModal(conn) {
  const modal = document.getElementById('connection-edit-modal');
  if (!modal || !conn) return;
  editingConnectionId = conn.id;
  document.getElementById('conn-label-input').value = conn.label || '';
  document.getElementById('conn-style-select').value = conn.style || 'solid';
  document.getElementById('conn-color-select').value = conn.color || '#58a6ff';
  modal.classList.remove('hidden');
  document.getElementById('conn-label-input').focus();
}

function renderConnections() {
  const flow = getActiveFlow();
  
  const paths = connectionsSvg.querySelectorAll(':scope > path:not([id]):not(.active-drag), :scope > g.conn-label-group');
  paths.forEach(p => p.remove());
  
  const visibleIds = window.visibleNoteIdsOnCanvas || new Set(flow.notes.map(n => n.id));
  
  flow.connections.forEach(conn => {
    if (!visibleIds.has(conn.from) || !visibleIds.has(conn.to)) return;
    
    const fromNode = document.querySelector(`.note-node[data-id="${conn.from}"]`);
    const toNode = document.querySelector(`.note-node[data-id="${conn.to}"]`);
    
    if (fromNode && toNode) {
      const fromPort = fromNode.querySelector('.port-output');
      const toPort = toNode.querySelector('.port-input');
      
      if (fromPort && toPort) {
        const fromPos = getPortCanvasCoords(fromPort);
        const toPos = getPortCanvasCoords(toPort);
        
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const d = computeBezierPath(fromPos.x, fromPos.y, toPos.x, toPos.y);
        
        path.setAttribute('d', d);
        path.setAttribute('marker-end', 'url(#arrow)');
        if (conn.color) {
          path.style.stroke = conn.color;
        }
        if (conn.style === 'dashed') {
          path.classList.add('conn-dashed');
        } else if (conn.style === 'animated') {
          path.classList.add('conn-animated');
        }
        
        path.addEventListener('click', (e) => {
          e.stopPropagation();
          openConnectionEditModal(conn);
        });
        
        connectionsSvg.appendChild(path);

        if (conn.label && conn.label.trim()) {
          const midX = (fromPos.x + toPos.x) / 2;
          const midY = (fromPos.y + toPos.y) / 2;
          const labelText = conn.label.trim();
          const approxWidth = Math.max(44, labelText.length * 6.8 + 16);
          const boxHeight = 20;

          const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          g.setAttribute('class', 'conn-label-group');
          g.addEventListener('click', (e) => {
            e.stopPropagation();
            openConnectionEditModal(conn);
          });

          const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          rect.setAttribute('class', 'conn-label-bg');
          rect.setAttribute('x', midX - approxWidth / 2);
          rect.setAttribute('y', midY - boxHeight / 2);
          rect.setAttribute('width', approxWidth);
          rect.setAttribute('height', boxHeight);
          if (conn.color) rect.style.stroke = conn.color;

          const textEl = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          textEl.setAttribute('class', 'conn-label-text');
          textEl.setAttribute('x', midX);
          textEl.setAttribute('y', midY + 1);
          textEl.textContent = labelText;

          g.appendChild(rect);
          g.appendChild(textEl);
          connectionsSvg.appendChild(g);
        }
      }
    }
  });
}

function getPortCanvasCoords(portElement) {
  const node = portElement.closest('.note-node');
  const noteId = node.dataset.id;
  const flow = getActiveFlow();
  const note = flow.notes.find(n => n.id === noteId);
  // Use actual rendered DOM dimensions so compact phone cards and resized/collapsed notes align accurately.
  const w = node.offsetWidth || (note && note.width) || 300;
  const h = node.offsetHeight || ((note && note.collapsed) ? 40 : ((note && note.height) || 340));
  
  const isInput = portElement.classList.contains('port-input');
  const portX = note.x + (isInput ? 0 : w);
  const portY = note.y + h / 2;
  
  return { x: portX, y: portY };
}

function computeBezierPath(x1, y1, x2, y2) {
  const dx = Math.max(80, Math.abs(x2 - x1) * 0.5);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

// --- Canvas Mode Rendering ---
function renderCanvas() {
  const flow = getActiveFlow();
  const computed = computeSprintsAndMembership(flow);
  
  const existingNotes = canvasContent.querySelectorAll('.note-node');
  existingNotes.forEach(n => n.remove());
  
  updateCanvasTransform();
  
  let notesToRender = [];
  if (state.canvasSubView === 'backlog') {
    notesToRender = computed.backlogNotes;
  } else if (state.canvasSubView === 'archive') {
    const archivedNoteIds = new Set(computed.archivedNotes.map(n => n.id));
    computed.archivedSprints.forEach(s => s.noteIds.forEach(id => archivedNoteIds.add(id)));
    notesToRender = flow.notes.filter(n => archivedNoteIds.has(n.id));
  } else {
    let visibleSprints = computed.activeSprints;
    
    if (state.canvasGroupFilter !== 'all') {
      visibleSprints = visibleSprints.filter(s => s.category === state.canvasGroupFilter);
    }
    
    if (state.canvasStatusFilter !== 'all') {
      visibleSprints = visibleSprints.filter(s => s.status === state.canvasStatusFilter);
    }
    
    const visibleNoteIds = new Set();
    visibleSprints.forEach(s => s.noteIds.forEach(id => visibleNoteIds.add(id)));
    
    notesToRender = flow.notes.filter(n => visibleNoteIds.has(n.id));
  }

  // Apply Priority & Tag filters
  notesToRender = notesToRender.filter(n =>
    noteMatchesMetaFilters(n, state.canvasPriorityFilter, state.canvasTagFilter)
  );
  
  window.visibleNoteIdsOnCanvas = new Set(notesToRender.map(n => n.id));
  
  notesToRender.forEach(note => {
    const nodeEl = createNoteDOMNode(note, computed);
    canvasContent.appendChild(nodeEl);
    initVectorCanvas(note, nodeEl);
  });
  
  renderConnections();
  updateCanvasFiltersUI(computed);
  renderMinimap();
}

function createNoteDOMNode(note, computed) {
  const div = document.createElement('div');
  div.className = `note-node status-${note.status}${note.collapsed ? ' collapsed' : ''}`;
  div.dataset.id = note.id;
  div.style.left = `${note.x}px`;
  div.style.top = `${note.y}px`;
  div.style.width = `${note.width || 300}px`;
  div.style.height = `${note.height || 340}px`;
  div.style.borderLeftColor = note.bgColor.replace('0.6', '0.9');
  
  const inputPort = document.createElement('div');
  inputPort.className = 'port port-input';
  inputPort.dataset.id = note.id;
  inputPort.title = 'Input dependency';
  div.appendChild(inputPort);
  
  const outputPort = document.createElement('div');
  outputPort.className = 'port port-output';
  outputPort.dataset.id = note.id;
  outputPort.title = 'Output link';
  div.appendChild(outputPort);
  
  const { header, canvasEl } = buildNoteEditorBody(note, div, false, computed);

  header.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (e.target.closest('button') || e.target.closest('select')) return;
    if (e.target.closest('input')) {
      // Allow dragging from the title bar once moved >6px; a simple tap still focuses the title.
      pendingDragNode = {
        note,
        div,
        startX: e.clientX,
        startY: e.clientY,
        offsetX: e.clientX - note.x * state.zoom,
        offsetY: e.clientY - note.y * state.zoom,
        threshold: 6
      };
      return;
    }
    e.preventDefault();
    
    dragNode = note;
    dragNodeOffset.x = e.clientX - note.x * state.zoom;
    dragNodeOffset.y = e.clientY - note.y * state.zoom;
    div.style.zIndex = 1000;
  });

  // On phones, allow dragging a compact card from anywhere on the card (taps <8px still open the editor).
  div.addEventListener('pointerdown', (e) => {
    if (!isPhoneLayout()) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (e.target.closest('.port') || e.target.closest('button')) return;
    pendingDragNode = {
      note,
      div,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - note.x * state.zoom,
      offsetY: e.clientY - note.y * state.zoom,
      threshold: 8
    };
  });

  // Double-clicking header collapses / expands the note on the Canvas
  header.addEventListener('dblclick', (e) => {
    if (e.target.closest('button') || e.target.closest('select') || e.target.closest('input')) return;
    note.collapsed = !note.collapsed;
    div.classList.toggle('collapsed', Boolean(note.collapsed));
    const colBtn = header.querySelector('.collapse-note-btn');
    if (colBtn) colBtn.textContent = note.collapsed ? '+' : '−';
    renderConnections();
    renderMinimap();
    saveToLocalStorage();
  });

  // Bottom-Right Resize Handle
  const resizeHandle = document.createElement('div');
  resizeHandle.className = 'note-resize-handle';
  resizeHandle.title = 'Drag to resize note';
  resizeHandle.innerHTML = `<svg width="10" height="10" viewBox="0 0 10 10"><path d="M9 1L1 9M9 5L5 9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;
  div.appendChild(resizeHandle);

  let isResizing = false;
  let resizeStart = { x: 0, y: 0, w: 300, h: 340 };
  resizeHandle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    isResizing = true;
    resizeHandle.setPointerCapture(e.pointerId);
    resizeStart = {
      x: e.clientX,
      y: e.clientY,
      w: note.width || 300,
      h: note.height || 340
    };
  });
  resizeHandle.addEventListener('pointermove', (e) => {
    if (!isResizing) return;
    e.preventDefault();
    e.stopPropagation();
    const dx = (e.clientX - resizeStart.x) / state.zoom;
    const dy = (e.clientY - resizeStart.y) / state.zoom;
    note.width = Math.round(Math.min(Math.max(resizeStart.w + dx, 240), 900));
    note.height = Math.round(Math.min(Math.max(resizeStart.h + dy, 220), 900));
    div.style.width = `${note.width}px`;
    div.style.height = `${note.height}px`;
    if (note.activeTab === 'sketch' && canvasEl) {
      resizeCanvasBacking(canvasEl);
      redrawVectorCanvas(canvasEl, note);
    }
    renderConnections();
    renderMinimap();
  });
  const endResize = (e) => {
    if (!isResizing) return;
    e.stopPropagation();
    isResizing = false;
    if (resizeHandle.hasPointerCapture && resizeHandle.hasPointerCapture(e.pointerId)) {
      resizeHandle.releasePointerCapture(e.pointerId);
    }
    saveToLocalStorage();
  };
  resizeHandle.addEventListener('pointerup', endResize);
  resizeHandle.addEventListener('pointercancel', endResize);
  
  return div;
}

// Custom Color Picker
function toggleColorPicker(note, colorBtn, cardEl) {
  let existing = cardEl.querySelector('.color-picker-popover');
  if (existing) {
    existing.remove();
    return;
  }
  
  const popover = document.createElement('div');
  popover.className = 'color-picker-popover';
  
  STICKY_COLORS.forEach(colorObj => {
    const dot = document.createElement('div');
    dot.className = 'color-dot';
    dot.style.background = colorObj.bg;
    dot.title = colorObj.name;
    dot.addEventListener('click', () => {
      note.bgColor = colorObj.bg;
      cardEl.style.borderLeftColor = colorObj.bg.replace('0.6', '0.9');
      colorBtn.querySelector('.color-dot').style.background = colorObj.bg;
      popover.remove();
      saveToLocalStorage();
    });
    popover.appendChild(dot);
  });
  
  const textColorsLabel = document.createElement('div');
  textColorsLabel.style.gridColumn = 'span 4';
  textColorsLabel.style.fontSize = '10px';
  textColorsLabel.style.color = 'var(--text-secondary)';
  textColorsLabel.style.marginTop = '4px';
  textColorsLabel.style.textAlign = 'center';
  textColorsLabel.textContent = 'Text Color';
  popover.appendChild(textColorsLabel);
  
  const textColors = ['#f0f6fc', '#8b949e', '#58a6ff', '#3fb950', '#d29922', '#ff7b72'];
  textColors.forEach(c => {
    const dot = document.createElement('div');
    dot.className = 'color-dot';
    dot.style.background = c === '#f0f6fc' ? 'var(--text-primary)' : c;
    dot.style.borderRadius = '2px';
    dot.addEventListener('click', () => {
      note.fontColor = c;
      const resolved = resolveNoteTextColor(c);
      const textarea = cardEl.querySelector('.note-textarea');
      const highlightLayer = cardEl.querySelector('.syntax-highlight-layer');
      if (textarea && (!note.contentType || note.contentType === 'text')) {
        textarea.style.color = resolved;
      }
      if (highlightLayer && (!note.contentType || note.contentType === 'text')) {
        highlightLayer.style.color = resolved;
      }
      popover.remove();
      saveToLocalStorage();
    });
    popover.appendChild(dot);
  });
  
  cardEl.appendChild(popover);
  
  const closeHandler = (e) => {
    if (!popover.contains(e.target) && !colorBtn.contains(e.target)) {
      popover.remove();
      document.removeEventListener('pointerdown', closeHandler);
    }
  };
  setTimeout(() => document.addEventListener('pointerdown', closeHandler), 10);
}

// --- Vector Drawings (Infinite Viewport, True Pixel Widths, Section Eraser, Shapes, Undo/Redo) ---
function ensureNoteDrawingState(note) {
  if (!note.drawing) {
    note.drawing = { strokes: [], zoom: 1, panX: 0, panY: 0 };
  }
  if (!Array.isArray(note.drawing.strokes)) note.drawing.strokes = [];
  if (typeof note.drawing.zoom !== 'number' || isNaN(note.drawing.zoom)) note.drawing.zoom = 1;
  if (typeof note.drawing.panX !== 'number' || isNaN(note.drawing.panX)) note.drawing.panX = 0;
  if (typeof note.drawing.panY !== 'number' || isNaN(note.drawing.panY)) note.drawing.panY = 0;
  if (!Array.isArray(note._redoStrokes)) note._redoStrokes = [];
}

function resizeCanvasBacking(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const cssWidth = canvas.clientWidth || 280;
  const cssHeight = canvas.clientHeight || 200;
  canvas.width = Math.max(1, Math.round(cssWidth * dpr));
  canvas.height = Math.max(1, Math.round(cssHeight * dpr));
}

let lastPenActivityAt = 0;
const PALM_REJECT_MS = 1500;

function drawSingleStroke(ctx, stroke) {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return;

  ctx.save();
  const tool = stroke.tool || 'pen';

  if (tool === 'eraser-path') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.lineWidth = stroke.width || 16;
  } else if (tool === 'highlighter') {
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = stroke.color || '#d29922';
    ctx.lineWidth = (stroke.width || 4) * 3;
  } else {
    ctx.strokeStyle = resolveSketchStrokeColor(stroke.color);
    ctx.lineWidth = stroke.width || 2;
  }

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (tool === 'line' && pts.length >= 2) {
    const p0 = pts[0];
    const p1 = pts[pts.length - 1];
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
  } else if (tool === 'arrow' && pts.length >= 2) {
    const p0 = pts[0];
    const p1 = pts[pts.length - 1];
    const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    const headLen = Math.max(10, (stroke.width || 2) * 3.5);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.lineTo(p1.x - headLen * Math.cos(angle - Math.PI / 6), p1.y - headLen * Math.sin(angle - Math.PI / 6));
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p1.x - headLen * Math.cos(angle + Math.PI / 6), p1.y - headLen * Math.sin(angle + Math.PI / 6));
    ctx.stroke();
  } else if (tool === 'rect' && pts.length >= 2) {
    const p0 = pts[0];
    const p1 = pts[pts.length - 1];
    ctx.beginPath();
    ctx.strokeRect(
      Math.min(p0.x, p1.x),
      Math.min(p0.y, p1.y),
      Math.abs(p1.x - p0.x),
      Math.abs(p1.y - p0.y)
    );
  } else if (tool === 'circle' && pts.length >= 2) {
    const p0 = pts[0];
    const p1 = pts[pts.length - 1];
    const rx = Math.abs(p1.x - p0.x) / 2;
    const ry = Math.abs(p1.y - p0.y) / 2;
    const cx = (p0.x + p1.x) / 2;
    const cy = (p0.y + p1.y) / 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (stroke.pressure && tool === 'pen' && pts.length > 2) {
    // Stylus stroke: draw each smoothed segment with a width driven by pen pressure.
    const base = stroke.width || 2;
    const widthAt = (p) => base * (0.35 + 1.3 * (typeof p === 'number' ? Math.min(1, Math.max(0, p)) : 0.5));
    let prevX = pts[0].x;
    let prevY = pts[0].y;
    for (let i = 1; i < pts.length - 1; i++) {
      const midX = (pts[i].x + pts[i + 1].x) / 2;
      const midY = (pts[i].y + pts[i + 1].y) / 2;
      ctx.beginPath();
      ctx.lineWidth = widthAt(pts[i].p);
      ctx.moveTo(prevX, prevY);
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
      ctx.stroke();
      prevX = midX;
      prevY = midY;
    }
    const last = pts[pts.length - 1];
    ctx.beginPath();
    ctx.lineWidth = widthAt(last.p);
    ctx.moveTo(prevX, prevY);
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  } else {
    // Smooth freehand curve using quadratic midpoints
    ctx.beginPath();
    const p0 = pts[0];
    ctx.moveTo(p0.x, p0.y);
    if (pts.length === 1) {
      ctx.lineTo(p0.x + 0.1, p0.y + 0.1);
    } else if (pts.length === 2) {
      ctx.lineTo(pts[1].x, pts[1].y);
    } else {
      for (let i = 1; i < pts.length - 1; i++) {
        const midX = (pts[i].x + pts[i + 1].x) / 2;
        const midY = (pts[i].y + pts[i + 1].y) / 2;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x, last.y);
    }
    ctx.stroke();
  }

  ctx.restore();
}

function redrawVectorCanvas(canvas, note, eraserCursor = null) {
  ensureNoteDrawingState(note);
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Transform by HiDPI + Note's internal pan & zoom (true 1:1 coordinate space, so 2px is always 2px!)
  const z = note.drawing.zoom || 1;
  const px = note.drawing.panX || 0;
  const py = note.drawing.panY || 0;
  ctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * px, dpr * py);

  // Optional background reference image from note attachments
  if (Array.isArray(note.attachments) && note.attachments.length > 0 && note.showBgImageInSketch !== false) {
    const firstUrl = note.attachments[0].dataUrl;
    if (firstUrl) {
      if (!note._bgImgObj || note._bgImgSrc !== firstUrl) {
        const img = new Image();
        note._bgImgSrc = firstUrl;
        note._bgImgObj = img;
        img.onload = () => redrawVectorCanvas(canvas, note);
        img.src = firstUrl;
      } else if (note._bgImgObj.complete && note._bgImgObj.naturalWidth > 0) {
        const iw = note._bgImgObj.naturalWidth;
        const ih = note._bgImgObj.naturalHeight;
        const maxW = 280;
        const scale = iw > maxW ? maxW / iw : 1;
        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.drawImage(note._bgImgObj, 8, 8, iw * scale, ih * scale);
        ctx.restore();
      }
    }
  }

  note.drawing.strokes.forEach(stroke => {
    drawSingleStroke(ctx, stroke);
  });

  if (eraserCursor) {
    ctx.save();
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(248, 81, 73, 0.85)';
    ctx.fillStyle = 'rgba(248, 81, 73, 0.15)';
    ctx.lineWidth = 1.5 / z;
    ctx.arc(eraserCursor.x, eraserCursor.y, eraserCursor.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

function exportNoteSketchToPNG(note, sourceCanvas) {
  if (!sourceCanvas) return;
  resizeCanvasBacking(sourceCanvas);
  redrawVectorCanvas(sourceCanvas, note);
  const outCanvas = document.createElement('canvas');
  outCanvas.width = sourceCanvas.width;
  outCanvas.height = sourceCanvas.height;
  const outCtx = outCanvas.getContext('2d');
  const isLight = state.theme === 'light' || state.theme === 'warm';
  outCtx.fillStyle = state.theme === 'warm' ? '#f4ecd8' : (isLight ? '#ffffff' : '#0d1117');
  outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
  outCtx.drawImage(sourceCanvas, 0, 0);

  const safeTitle = (note.title || 'sketch').replace(/[^a-z0-9-_]+/gi, '_');
  outCanvas.toBlob((blob) => {
    if (blob) saveBlobToDevice(blob, `${safeTitle}.png`);
  }, 'image/png');
}

function compressImageToDataURL(fileOrBlob, maxDim = 900, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > maxDim || h > maxDim) {
          if (w >= h) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          } else {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const c = document.createElement('canvas');
        c.width = Math.max(1, w);
        c.height = Math.max(1, h);
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = ev.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(fileOrBlob);
  });
}

function expandShapeToPoints(stroke) {
  const pts = stroke.points;
  if (!pts || pts.length < 2) return pts || [];
  const p0 = pts[0];
  const p1 = pts[pts.length - 1];
  const tool = stroke.tool || 'pen';
  const sampled = [];

  const interpolateLine = (ax, ay, bx, by, step = 4) => {
    const dist = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(2, Math.ceil(dist / step));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      sampled.push({
        x: Math.round((ax + (bx - ax) * t) * 10) / 10,
        y: Math.round((ay + (by - ay) * t) * 10) / 10
      });
    }
  };

  if (tool === 'line' || tool === 'arrow') {
    interpolateLine(p0.x, p0.y, p1.x, p1.y);
  } else if (tool === 'rect') {
    const x1 = Math.min(p0.x, p1.x), x2 = Math.max(p0.x, p1.x);
    const y1 = Math.min(p0.y, p1.y), y2 = Math.max(p0.y, p1.y);
    interpolateLine(x1, y1, x2, y1);
    interpolateLine(x2, y1, x2, y2);
    interpolateLine(x2, y2, x1, y2);
    interpolateLine(x1, y2, x1, y1);
  } else if (tool === 'circle') {
    const rx = Math.abs(p1.x - p0.x) / 2;
    const ry = Math.abs(p1.y - p0.y) / 2;
    const cx = (p0.x + p1.x) / 2;
    const cy = (p0.y + p1.y) / 2;
    const steps = 48;
    for (let i = 0; i <= steps; i++) {
      const theta = (i / steps) * Math.PI * 2;
      sampled.push({
        x: Math.round((cx + rx * Math.cos(theta)) * 10) / 10,
        y: Math.round((cy + ry * Math.sin(theta)) * 10) / 10
      });
    }
  } else {
    return pts;
  }
  return sampled;
}

// Section Eraser: splits any stroke intersecting the eraser circle so you can erase specific sections cleanly!
function eraseStrokesInRadius(note, cx, cy, radius) {
  const rSq = radius * radius;
  const nextStrokes = [];
  let modified = false;

  note.drawing.strokes.forEach(stroke => {
    let pts = stroke.points || [];
    if (pts.length === 0) return;

    // Check if any point or segment is near (cx, cy)
    const isShape = stroke.tool && ['line', 'arrow', 'rect', 'circle'].includes(stroke.tool);
    const checkPts = isShape ? expandShapeToPoints(stroke) : pts;

    // Subdivide long segments so fast strokes still get split accurately
    const densePts = [];
    for (let i = 0; i < checkPts.length; i++) {
      const curr = checkPts[i];
      densePts.push(curr);
      if (i < checkPts.length - 1) {
        const next = checkPts[i + 1];
        const dist = Math.hypot(next.x - curr.x, next.y - curr.y);
        if (dist > 6) {
          const steps = Math.ceil(dist / 5);
          for (let s = 1; s < steps; s++) {
            const t = s / steps;
            densePts.push({
              x: Math.round((curr.x + (next.x - curr.x) * t) * 10) / 10,
              y: Math.round((curr.y + (next.y - curr.y) * t) * 10) / 10
            });
          }
        }
      }
    }

    const hitAny = densePts.some(p => (p.x - cx) ** 2 + (p.y - cy) ** 2 <= rSq);
    if (!hitAny) {
      nextStrokes.push(stroke);
      return;
    }

    modified = true;
    note._redoStrokes = [];

    // Split into contiguous surviving sub-strokes outside the eraser circle
    let currentSegment = [];
    densePts.forEach(p => {
      const inside = (p.x - cx) ** 2 + (p.y - cy) ** 2 <= rSq;
      if (inside) {
        if (currentSegment.length >= 2) {
          nextStrokes.push({
            color: stroke.color,
            width: stroke.width,
            tool: stroke.tool === 'highlighter' ? 'highlighter' : 'pen',
            points: currentSegment
          });
        }
        currentSegment = [];
      } else {
        currentSegment.push(p);
      }
    });

    if (currentSegment.length >= 2) {
      nextStrokes.push({
        color: stroke.color,
        width: stroke.width,
        tool: stroke.tool === 'highlighter' ? 'highlighter' : 'pen',
        points: currentSegment
      });
    }
  });

  if (modified) {
    note.drawing.strokes = nextStrokes;
  }
  return modified;
}

function initVectorCanvas(note, cardEl) {
  const canvas = cardEl.querySelector('.sketch-canvas');
  if (!canvas) return;
  
  ensureNoteDrawingState(note);
  let drawingStroke = null;
  let isErasing = false;
  let isPanningSketch = false;
  let sketchPanStart = { x: 0, y: 0, panX: 0, panY: 0 };
  let sketchPinchState = null;

  const zoomBadge = cardEl.querySelector('.sketch-zoom-badge');
  const updateZoomBadge = () => {
    if (zoomBadge) {
      zoomBadge.textContent = `${Math.round((note.drawing.zoom || 1) * 100)}%`;
    }
  };
  updateZoomBadge();

  if (note.activeTab === 'sketch') {
    resizeCanvasBacking(canvas);
    redrawVectorCanvas(canvas, note);
  }

  const getLocalSketchCoords = (e) => {
    const rect = canvas.getBoundingClientRect();
    // Divide by CSS scale if inside zoomed main canvas
    const cssScaleX = rect.width / (canvas.clientWidth || rect.width || 1);
    const cssScaleY = rect.height / (canvas.clientHeight || rect.height || 1);
    const offsetX = (e.clientX - rect.left) / (cssScaleX || 1);
    const offsetY = (e.clientY - rect.top) / (cssScaleY || 1);

    const z = note.drawing.zoom || 1;
    const px = note.drawing.panX || 0;
    const py = note.drawing.panY || 0;

    return {
      x: Math.round(((offsetX - px) / z) * 10) / 10,
      y: Math.round(((offsetY - py) / z) * 10) / 10,
      offsetX,
      offsetY
    };
  };

  // Two-finger pinch-to-zoom & pan inside the note sketch canvas (mobile / touchscreens)
  canvas.addEventListener('touchstart', (e) => {
    if (e.touches.length >= 2) {
      e.preventDefault();
      e.stopPropagation();

      // Remove accidental short dot/stroke started by the first finger right before pinching
      if (drawingStroke && drawingStroke.points && drawingStroke.points.length <= 8) {
        const idx = note.drawing.strokes.indexOf(drawingStroke);
        if (idx !== -1) note.drawing.strokes.splice(idx, 1);
      }
      drawingStroke = null;
      isErasing = false;
      isPanningSketch = false;

      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const midCoords = getLocalSketchCoords({
        clientX: (t0.clientX + t1.clientX) / 2,
        clientY: (t0.clientY + t1.clientY) / 2
      });
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);

      sketchPinchState = {
        dist0: Math.max(dist, 10),
        zoom0: note.drawing.zoom || 1,
        worldX: midCoords.x,
        worldY: midCoords.y
      };
      redrawVectorCanvas(canvas, note);
    }
  }, { passive: false });

  canvas.addEventListener('touchmove', (e) => {
    if (!sketchPinchState || e.touches.length < 2) return;
    e.preventDefault();
    e.stopPropagation();

    const t0 = e.touches[0];
    const t1 = e.touches[1];
    const midCoords = getLocalSketchCoords({
      clientX: (t0.clientX + t1.clientX) / 2,
      clientY: (t0.clientY + t1.clientY) / 2
    });
    const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);

    const newZoom = Math.min(Math.max(sketchPinchState.zoom0 * (dist / sketchPinchState.dist0), 0.25), 5.0);
    note.drawing.zoom = newZoom;
    note.drawing.panX = midCoords.offsetX - sketchPinchState.worldX * newZoom;
    note.drawing.panY = midCoords.offsetY - sketchPinchState.worldY * newZoom;

    updateZoomBadge();
    redrawVectorCanvas(canvas, note);
  }, { passive: false });

  const endSketchPinch = (e) => {
    if (!sketchPinchState) return;
    e.stopPropagation();
    if (e.touches.length === 0) {
      sketchPinchState = null;
      cardEl.classList.remove('drawing-active');
      redrawVectorCanvas(canvas, note);
      saveToLocalStorage();
    }
  };
  canvas.addEventListener('touchend', endSketchPinch);
  canvas.addEventListener('touchcancel', endSketchPinch);
  
  canvas.addEventListener('pointerdown', (e) => {
    if (sketchPinchState) return;
    // Palm rejection: while a stylus is in use, ignore finger/palm contacts on the sketch.
    if (e.pointerType === 'pen') lastPenActivityAt = Date.now();
    if (e.pointerType === 'touch' && Date.now() - lastPenActivityAt < PALM_REJECT_MS) {
      e.stopPropagation();
      return;
    }
    e.stopPropagation();
    canvas.setPointerCapture(e.pointerId);
    cardEl.classList.add('drawing-active');
    
    if (canvas.width <= 1 || canvas.height <= 1) {
      resizeCanvasBacking(canvas);
    }

    const activeTool = note.sketchTool || 'pen';
    const coords = getLocalSketchCoords(e);

    // Middle mouse button or 'pan' tool pans the note's sketch viewport
    if (activeTool === 'pan' || e.button === 1) {
      isPanningSketch = true;
      sketchPanStart = {
        x: coords.offsetX,
        y: coords.offsetY,
        panX: note.drawing.panX || 0,
        panY: note.drawing.panY || 0
      };
      return;
    }

    if (activeTool === 'eraser') {
      isErasing = true;
      const radius = Math.max(8, (note.brushSize || 4) * 2.5) / (note.drawing.zoom || 1);
      eraseStrokesInRadius(note, coords.x, coords.y, radius);
      redrawVectorCanvas(canvas, note, { x: coords.x, y: coords.y, radius });
      return;
    }
    
    note._redoStrokes = [];
    const isPen = e.pointerType === 'pen';
    drawingStroke = {
      color: note.brushColor || '#f0f6fc',
      width: note.brushSize || 2,
      tool: activeTool,
      points: [isPen ? { x: coords.x, y: coords.y, p: Math.round((e.pressure || 0.5) * 100) / 100 } : { x: coords.x, y: coords.y }]
    };
    if (isPen) drawingStroke.pressure = true;
    
    note.drawing.strokes.push(drawingStroke);
    redrawVectorCanvas(canvas, note);
  });
  
  canvas.addEventListener('pointermove', (e) => {
    if (sketchPinchState) return;
    const coords = getLocalSketchCoords(e);

    if (isPanningSketch) {
      e.stopPropagation();
      note.drawing.panX = sketchPanStart.panX + (coords.offsetX - sketchPanStart.x);
      note.drawing.panY = sketchPanStart.panY + (coords.offsetY - sketchPanStart.y);
      redrawVectorCanvas(canvas, note);
      return;
    }

    if (isErasing) {
      e.stopPropagation();
      const radius = Math.max(8, (note.brushSize || 4) * 2.5) / (note.drawing.zoom || 1);
      eraseStrokesInRadius(note, coords.x, coords.y, radius);
      redrawVectorCanvas(canvas, note, { x: coords.x, y: coords.y, radius });
      return;
    }

    if (!drawingStroke) return;
    e.stopPropagation();
    
    const activeTool = drawingStroke.tool || 'pen';
    if (['line', 'arrow', 'rect', 'circle'].includes(activeTool)) {
      if (drawingStroke.points.length === 1) {
        drawingStroke.points.push({ x: coords.x, y: coords.y });
      } else {
        drawingStroke.points[1] = { x: coords.x, y: coords.y };
      }
      redrawVectorCanvas(canvas, note);
      return;
    }

    // Pens report many more samples than are dispatched; use them for smoother lines.
    const samples = (e.pointerType === 'pen' && typeof e.getCoalescedEvents === 'function')
      ? (e.getCoalescedEvents() || []) : [];
    if (e.pointerType === 'pen') lastPenActivityAt = Date.now();
    const sourceEvents = samples.length > 0 ? samples : [e];
    let added = false;
    sourceEvents.forEach(ev => {
      const c = ev === e ? coords : getLocalSketchCoords(ev);
      const lastPt = drawingStroke.points[drawingStroke.points.length - 1];
      const distSq = (c.x - lastPt.x) ** 2 + (c.y - lastPt.y) ** 2;
      if (distSq < 1.5) return;
      const pt = { x: c.x, y: c.y };
      if (drawingStroke.pressure) pt.p = Math.round((ev.pressure || 0.5) * 100) / 100;
      drawingStroke.points.push(pt);
      added = true;
    });
    if (added) redrawVectorCanvas(canvas, note);
  });
  
  const stopDrawing = (e) => {
    if (drawingStroke || isErasing || isPanningSketch) {
      e.stopPropagation();
      if (canvas.hasPointerCapture && canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
      cardEl.classList.remove('drawing-active');
      drawingStroke = null;
      isErasing = false;
      isPanningSketch = false;
      redrawVectorCanvas(canvas, note);
      saveToLocalStorage();
    }
  };
  
  canvas.addEventListener('pointerup', stopDrawing);
  canvas.addEventListener('pointercancel', stopDrawing);

  // Wheel inside sketch canvas zooms the note's internal sketch viewport around cursor!
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    e.stopPropagation();

    const coords = getLocalSketchCoords(e);
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const oldZoom = note.drawing.zoom || 1;
    const newZoom = Math.min(Math.max(oldZoom * factor, 0.25), 5.0);

    note.drawing.panX = coords.offsetX - coords.x * newZoom;
    note.drawing.panY = coords.offsetY - coords.y * newZoom;
    note.drawing.zoom = newZoom;

    updateZoomBadge();
    redrawVectorCanvas(canvas, note);
    saveToLocalStorage();
  }, { passive: false });
}

// --- Connections and Interactions ---
let dragRedrawQueued = false;

function initGlobalListeners() {
  // Android fires pointercancel when the system takes over a gesture (edge swipe,
  // scroll, palm). Without this, a note stays glued to the finger or a dangling
  // connection line remains on the canvas.
  document.addEventListener('pointercancel', () => {
    if (isPanning) {
      isPanning = false;
      canvasContainer.style.cursor = 'grab';
      saveToLocalStorage();
    }
    pendingDragNode = null;
    if (dragNode) {
      const cardEl = document.querySelector(`.note-node[data-id="${dragNode.id}"]`);
      if (cardEl) cardEl.style.zIndex = 5;
      dragNode = null;
      saveToLocalStorage();
    }
    if (activePortSrc) {
      if (currentDraftConnection) {
        currentDraftConnection.remove();
        currentDraftConnection = null;
      }
      activePortSrc = null;
    }
  });

  document.addEventListener('pointerdown', (e) => {
    const port = e.target.closest('.port-output');
    if (port && state.currentView === 'canvas') {
      e.preventDefault();
      e.stopPropagation();
      
      const nodeEl = port.closest('.note-node');
      activePortSrc = {
        nodeId: nodeEl.dataset.id,
        portEl: port,
        coords: getPortCanvasCoords(port)
      };
      
      currentDraftConnection = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      currentDraftConnection.classList.add('active-drag');
      connectionsSvg.appendChild(currentDraftConnection);
    }
  });
  
  document.addEventListener('pointermove', (e) => {
    if (isCanvasPinching) return;
    if (isPanning) {
      const dx = e.clientX - panStart.x;
      const dy = e.clientY - panStart.y;
      state.panX = panOffset.x + dx;
      state.panY = panOffset.y + dy;
      updateCanvasTransform();
    }
    
    if (pendingDragNode && !dragNode && !isCanvasPinching && state.currentView === 'canvas') {
      const moved = Math.hypot(e.clientX - pendingDragNode.startX, e.clientY - pendingDragNode.startY);
      if (moved >= pendingDragNode.threshold) {
        if (document.activeElement && document.activeElement.tagName === 'INPUT') {
          document.activeElement.blur();
        }
        phoneTapStart = null;
        dragNode = pendingDragNode.note;
        dragNodeOffset.x = pendingDragNode.offsetX;
        dragNodeOffset.y = pendingDragNode.offsetY;
        pendingDragNode.div.style.zIndex = 1000;
        pendingDragNode = null;
      }
    }

    if (dragNode && state.currentView === 'canvas') {
      const dx = e.clientX - dragNodeOffset.x;
      const dy = e.clientY - dragNodeOffset.y;
      
      let rawX = dx / state.zoom;
      let rawY = dy / state.zoom;
      
      const snap = 20;
      noteSnapPosition(dragNode, rawX, rawY, snap);
      
      const cardEl = document.querySelector(`.note-node[data-id="${dragNode.id}"]`);
      if (cardEl) {
        cardEl.style.left = `${dragNode.x}px`;
        cardEl.style.top = `${dragNode.y}px`;
      }
      // Redraw links/minimap at most once per frame instead of on every pointer event.
      if (!dragRedrawQueued) {
        dragRedrawQueued = true;
        requestAnimationFrame(() => {
          dragRedrawQueued = false;
          renderConnections();
          renderMinimap();
        });
      }
    }
    
    if (activePortSrc && currentDraftConnection) {
      const rect = canvasContent.getBoundingClientRect();
      const currentX = (e.clientX - rect.left) / state.zoom;
      const currentY = (e.clientY - rect.top) / state.zoom;
      
      const d = computeBezierPath(activePortSrc.coords.x, activePortSrc.coords.y, currentX, currentY);
      currentDraftConnection.setAttribute('d', d);
    }
  });
  
  document.addEventListener('pointerup', (e) => {
    if (isPanning) {
      isPanning = false;
      canvasContainer.style.cursor = 'grab';
      saveToLocalStorage();
    }
    
    pendingDragNode = null;
    if (dragNode) {
      const cardEl = document.querySelector(`.note-node[data-id="${dragNode.id}"]`);
      if (cardEl) {
        cardEl.style.zIndex = 5;
      }
      dragNode = null;
      saveToLocalStorage();
    }
    
    if (activePortSrc) {
      const elementUnderPointer = document.elementFromPoint(e.clientX, e.clientY);
      const targetPort = elementUnderPointer ? elementUnderPointer.closest('.port-input') : null;
      
      if (targetPort) {
        const destNodeId = targetPort.closest('.note-node').dataset.id;
        const srcNodeId = activePortSrc.nodeId;
        const flow = getActiveFlow();
        
        const exists = flow.connections.some(c => c.from === srcNodeId && c.to === destNodeId);
        
        if (srcNodeId !== destNodeId && !exists) {
          flow.connections.push({
            id: genId('conn'),
            from: srcNodeId,
            to: destNodeId
          });
          if (state.canvasSubView === 'backlog') {
            state.canvasSubView = 'sprints';
          }
          saveToLocalStorage();
        }
      }
      
      if (currentDraftConnection) {
        currentDraftConnection.remove();
        currentDraftConnection = null;
      }
      activePortSrc = null;
      renderCanvas();
    }
  });
}

function noteSnapPosition(note, rawX, rawY, snap) {
  note.x = Math.round(rawX / snap) * snap;
  note.y = Math.round(rawY / snap) * snap;
}

// --- Canvas Filters Mechanics ---
function setupCanvasFilters() {
  document.getElementById('subview-sprints-btn').onclick = () => {
    state.canvasSubView = 'sprints';
    saveToLocalStorage();
    renderCanvas();
  };
  
  document.getElementById('subview-backlog-btn').onclick = () => {
    state.canvasSubView = 'backlog';
    saveToLocalStorage();
    renderCanvas();
  };
  
  document.getElementById('subview-archive-btn').onclick = () => {
    state.canvasSubView = 'archive';
    saveToLocalStorage();
    renderCanvas();
  };
  
  document.getElementById('filter-group-select').onchange = (e) => {
    state.canvasGroupFilter = e.target.value;
    saveToLocalStorage();
    renderCanvas();
  };
  
  document.getElementById('filter-status-select').onchange = (e) => {
    state.canvasStatusFilter = e.target.value;
    saveToLocalStorage();
    renderCanvas();
  };

  const prioSelect = document.getElementById('filter-priority-select');
  if (prioSelect) {
    prioSelect.onchange = (e) => {
      state.canvasPriorityFilter = e.target.value;
      renderCanvas();
    };
  }

  const tagSelect = document.getElementById('filter-tag-select');
  if (tagSelect) {
    tagSelect.onchange = (e) => {
      state.canvasTagFilter = e.target.value;
      renderCanvas();
    };
  }
}

function updateCanvasFiltersUI(computed) {
  const filterBar = document.getElementById('canvas-filter-bar');
  if (state.currentView !== 'canvas') {
    filterBar.style.display = 'none';
    return;
  }
  filterBar.style.display = 'flex';
  
  const sprintsBtn = document.getElementById('subview-sprints-btn');
  const backlogBtn = document.getElementById('subview-backlog-btn');
  const archiveBtn = document.getElementById('subview-archive-btn');
  
  sprintsBtn.classList.remove('active');
  backlogBtn.classList.remove('active');
  archiveBtn.classList.remove('active');
  
  const filtersGroup = document.getElementById('sprint-filters-group');
  
  if (state.canvasSubView === 'backlog') {
    backlogBtn.classList.add('active');
    filtersGroup.style.display = 'none';
  } else if (state.canvasSubView === 'archive') {
    archiveBtn.classList.add('active');
    filtersGroup.style.display = 'none';
  } else {
    sprintsBtn.classList.add('active');
    filtersGroup.style.display = 'flex';
    
    const groupSelect = document.getElementById('filter-group-select');
    const categories = new Set();
    computed.activeSprints.forEach(s => {
      if (s.category) categories.add(s.category);
    });
    
    if (state.canvasGroupFilter !== 'all' && !categories.has(state.canvasGroupFilter)) {
      state.canvasGroupFilter = 'all';
    }
    const selectedGroup = state.canvasGroupFilter;
    
    groupSelect.innerHTML = '<option value="all">All Groups</option>';
    categories.forEach(cat => {
      const opt = document.createElement('option');
      opt.value = cat;
      opt.textContent = cat;
      opt.selected = cat === selectedGroup;
      groupSelect.appendChild(opt);
    });
    
    const statusSelect = document.getElementById('filter-status-select');
    statusSelect.value = state.canvasStatusFilter;
  }

  // Populate Priority & Tag filters across all Canvas sub-views
  const flow = getActiveFlow();
  const allTags = getAllFlowTags(flow);
  const tagSelect = document.getElementById('filter-tag-select');
  if (tagSelect) {
    if (state.canvasTagFilter !== 'all' && !allTags.includes(state.canvasTagFilter)) {
      state.canvasTagFilter = 'all';
    }
    tagSelect.innerHTML = '<option value="all">All Tags</option>';
    allTags.forEach(t => {
      const opt = document.createElement('option');
      opt.value = t;
      opt.textContent = `#${t}`;
      opt.selected = state.canvasTagFilter === t;
      tagSelect.appendChild(opt);
    });
  }
  const prioSelect = document.getElementById('filter-priority-select');
  if (prioSelect) {
    prioSelect.value = state.canvasPriorityFilter || 'all';
  }
}

// --- Kanban Static Listeners (Initialized Once) ---
function initKanbanStaticListeners() {
  ['open', 'in-progress', 'completed'].forEach(status => {
    const listEl = document.getElementById(`list-${status}`);
    if (listEl) {
      initColumnDropZone(listEl, status);
    }
  });

  document.querySelectorAll('.add-column-note-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const statusEl = e.currentTarget.closest('[data-status]');
      const status = statusEl ? statusEl.dataset.status : 'open';
      createNewNote(status);
    });
  });

  const kPrioSelect = document.getElementById('kanban-priority-filter');
  if (kPrioSelect) {
    kPrioSelect.addEventListener('change', (e) => {
      state.kanbanPriorityFilter = e.target.value;
      renderKanban();
    });
  }

  const kTagSelect = document.getElementById('kanban-tag-filter');
  if (kTagSelect) {
    kTagSelect.addEventListener('change', (e) => {
      state.kanbanTagFilter = e.target.value;
      renderKanban();
    });
  }

  const editSprintBtn = document.getElementById('edit-sprint-btn');
  const deleteSprintBtn = document.getElementById('delete-sprint-btn');

  if (editSprintBtn) {
    editSprintBtn.addEventListener('click', () => {
      if (!state.kanbanActiveView.startsWith('sprint-')) return;
      const sprintId = state.kanbanActiveView.replace('sprint-', '');
      const flow = getActiveFlow();
      const sprint = flow.sprints.find(s => s.id === sprintId);
      if (!sprint) return;

      editingSprintId = sprint.id;
      document.getElementById('sprint-modal-title').textContent = 'Edit Sprint';
      document.getElementById('modal-sprint-name').value = sprint.name;
      document.getElementById('modal-sprint-group').value = sprint.category || '';
      document.getElementById('create-sprint-modal').classList.remove('hidden');
      document.getElementById('modal-sprint-name').focus();
    });
  }

  if (deleteSprintBtn) {
    deleteSprintBtn.addEventListener('click', () => {
      if (!state.kanbanActiveView.startsWith('sprint-')) return;
      const sprintId = state.kanbanActiveView.replace('sprint-', '');
      const flow = getActiveFlow();
      const sprint = flow.sprints.find(s => s.id === sprintId);
      if (!sprint) return;

      if (confirm(`Delete sprint "${sprint.name}"? (Tasks inside this sprint will not be deleted.)`)) {
        flow.sprints = flow.sprints.filter(s => s.id !== sprintId);
        state.kanbanActiveView = 'backlog';
        selectedNoteIds.clear();
        saveToLocalStorage();
        renderKanban();
      }
    });
  }
}

// --- Kanban Sprint Selection Dropdown ---
function updateKanbanSprintDropdown(computed) {
  const select = document.getElementById('kanban-sprint-select');
  if (!select) return;
  
  const validValues = new Set(['backlog', 'archive']);
  computed.activeSprints.forEach(s => validValues.add(`sprint-${s.id}`));

  if (!validValues.has(state.kanbanActiveView)) {
    if (computed.activeSprints.length > 0) {
      state.kanbanActiveView = `sprint-${computed.activeSprints[0].id}`;
    } else {
      state.kanbanActiveView = 'backlog';
    }
  }

  select.innerHTML = '';
  
  const groups = {};
  computed.activeSprints.forEach(s => {
    const cat = s.category || 'General';
    if (!groups[cat]) groups[cat] = [];
    groups[cat].push(s);
  });
  
  Object.keys(groups).sort().forEach(cat => {
    const optgroup = document.createElement('optgroup');
    optgroup.label = `Category: ${cat}`;
    
    groups[cat].forEach(s => {
      const opt = document.createElement('option');
      opt.value = `sprint-${s.id}`;
      opt.textContent = `${s.name} [${s.isAuto ? 'Flow' : 'Manual'}]`;
      opt.selected = state.kanbanActiveView === `sprint-${s.id}`;
      optgroup.appendChild(opt);
    });
    
    select.appendChild(optgroup);
  });
  
  const optgroupSpecial = document.createElement('optgroup');
  optgroupSpecial.label = 'Special Views';
  
  const optBacklog = document.createElement('option');
  optBacklog.value = 'backlog';
  optBacklog.textContent = `Backlog (${computed.backlogNotes.length} tasks)`;
  optBacklog.selected = state.kanbanActiveView === 'backlog';
  optgroupSpecial.appendChild(optBacklog);
  
  const optArchive = document.createElement('option');
  const archivedNoteIds = new Set(computed.archivedNotes.map(n => n.id));
  computed.archivedSprints.forEach(s => s.noteIds.forEach(id => archivedNoteIds.add(id)));
  const totalArchived = archivedNoteIds.size;
  
  optArchive.value = 'archive';
  optArchive.textContent = `Archive (${computed.archivedSprints.length} sprints, ${totalArchived} tasks)`;
  optArchive.selected = state.kanbanActiveView === 'archive';
  optgroupSpecial.appendChild(optArchive);
  
  select.appendChild(optgroupSpecial);
  
  const editSprintBtn = document.getElementById('edit-sprint-btn');
  const deleteSprintBtn = document.getElementById('delete-sprint-btn');
  const activeSprintId = state.kanbanActiveView.startsWith('sprint-')
    ? state.kanbanActiveView.replace('sprint-', '')
    : null;
  const activeSprintObj = activeSprintId ? computed.sprints.find(s => s.id === activeSprintId) : null;
  const isManualSprint = Boolean(activeSprintObj && !activeSprintObj.isAuto);

  if (editSprintBtn) editSprintBtn.classList.toggle('hidden', !isManualSprint);
  if (deleteSprintBtn) deleteSprintBtn.classList.toggle('hidden', !isManualSprint);

  select.onchange = (e) => {
    state.kanbanActiveView = e.target.value;
    selectedNoteIds.clear();
    saveToLocalStorage();
    renderKanban();
  };
}

// --- Helper: Build Placement Selector (Sprint / Backlog / Archive / Copy & Move Across Flows) ---
function createPlacementSelectElement(note, computed) {
  const select = document.createElement('select');
  select.className = 'mini-select placement-select';
  select.title = 'Move Note between Sprints, Backlog, Archive, or Copy/Move to another Flow';

  const currentPlacement = getNoteCurrentPlacement(note, computed);

  const specialGroup = document.createElement('optgroup');
  specialGroup.label = 'Views';

  const optBacklog = document.createElement('option');
  optBacklog.value = 'backlog';
  optBacklog.textContent = 'Backlog';
  optBacklog.selected = currentPlacement === 'backlog';
  specialGroup.appendChild(optBacklog);

  const optArchive = document.createElement('option');
  optArchive.value = 'archive';
  optArchive.textContent = 'Archive';
  optArchive.selected = currentPlacement === 'archive';
  specialGroup.appendChild(optArchive);

  select.appendChild(specialGroup);

  if (computed.sprints.length > 0) {
    const sprintGroup = document.createElement('optgroup');
    sprintGroup.label = 'Sprints';
    computed.sprints.forEach(s => {
      const opt = document.createElement('option');
      opt.value = `sprint-${s.id}`;
      opt.textContent = `Sprint: ${s.name}`;
      opt.selected = currentPlacement === `sprint-${s.id}`;
      sprintGroup.appendChild(opt);
    });
    select.appendChild(sprintGroup);
  }

  const otherFlows = state.flows.filter(f => f.id !== state.activeFlowId);
  if (otherFlows.length > 0) {
    const copyFlowGroup = document.createElement('optgroup');
    copyFlowGroup.label = 'Copy to Flow';
    otherFlows.forEach(f => {
      const opt = document.createElement('option');
      opt.value = `copyflow-${f.id}`;
      opt.textContent = `Copy → ${f.name}`;
      copyFlowGroup.appendChild(opt);
    });
    select.appendChild(copyFlowGroup);

    const moveFlowGroup = document.createElement('optgroup');
    moveFlowGroup.label = 'Move to Flow';
    otherFlows.forEach(f => {
      const opt = document.createElement('option');
      opt.value = `moveflow-${f.id}`;
      opt.textContent = `Move → ${f.name}`;
      moveFlowGroup.appendChild(opt);
    });
    select.appendChild(moveFlowGroup);
  }

  select.addEventListener('click', e => e.stopPropagation());
  select.addEventListener('pointerdown', e => e.stopPropagation());
  select.addEventListener('change', (e) => {
    e.stopPropagation();
    const val = e.target.value;
    moveNotesToDestination([note.id], val);
    if (val.startsWith('copyflow-')) {
      select.value = currentPlacement;
    }
    if (state.currentView === 'canvas') renderCanvas();
    else renderKanban();
  });

  return select;
}

// --- Kanban Mode Rendering ---
function renderKanban() {
  const flow = getActiveFlow();
  const computed = computeSprintsAndMembership(flow);
  
  updateKanbanSprintDropdown(computed);

  // Sync Kanban Priority & Tag filter dropdowns
  const allTags = getAllFlowTags(flow);
  const kTagSelect = document.getElementById('kanban-tag-filter');
  if (kTagSelect) {
    if (state.kanbanTagFilter !== 'all' && !allTags.includes(state.kanbanTagFilter)) {
      state.kanbanTagFilter = 'all';
    }
    kTagSelect.innerHTML = '<option value="all">All Tags</option>';
    allTags.forEach(t => {
      const opt = document.createElement('option');
      opt.value = t;
      opt.textContent = `#${t}`;
      opt.selected = state.kanbanTagFilter === t;
      kTagSelect.appendChild(opt);
    });
  }
  const kPrioSelect = document.getElementById('kanban-priority-filter');
  if (kPrioSelect) {
    kPrioSelect.value = state.kanbanPriorityFilter || 'all';
  }
  
  const openList = document.getElementById('list-open');
  const progressList = document.getElementById('list-in-progress');
  const completedList = document.getElementById('list-completed');
  
  openList.innerHTML = '';
  progressList.innerHTML = '';
  completedList.innerHTML = '';
  
  let notesToRender = [];
  if (state.kanbanActiveView === 'backlog') {
    notesToRender = computed.backlogNotes;
  } else if (state.kanbanActiveView === 'archive') {
    const archivedNoteIds = new Set(computed.archivedNotes.map(n => n.id));
    computed.archivedSprints.forEach(s => s.noteIds.forEach(id => archivedNoteIds.add(id)));
    notesToRender = flow.notes.filter(n => archivedNoteIds.has(n.id));
  } else if (state.kanbanActiveView.startsWith('sprint-')) {
    const sprintId = state.kanbanActiveView.replace('sprint-', '');
    const sprint = computed.sprints.find(s => s.id === sprintId);
    if (sprint) {
      notesToRender = flow.notes.filter(n => sprint.noteIds.has(n.id));
    }
  }

  notesToRender = notesToRender.filter(n => noteMatchesMetaFilters(n, state.kanbanPriorityFilter, state.kanbanTagFilter));
  
  const groups = { open: [], 'in-progress': [], completed: [] };
  notesToRender.forEach(note => {
    if (groups[note.status]) groups[note.status].push(note);
    else groups.open.push(note);
  });
  
  Object.keys(groups).forEach(status => {
    const listEl = document.getElementById(`list-${status}`);
    const notesInStatus = groups[status];
    
    document.getElementById(`count-${status}`).textContent = notesInStatus.length;
    
    notesInStatus.forEach(note => {
      const card = createKanbanCardDOM(note, computed);
      listEl.appendChild(card);
    });
  });
  
  updateFloatingSelectBar();
  updatePhoneKanbanTabs();
}

function createKanbanCardDOM(note, computed) {
  const card = document.createElement('div');
  card.className = 'kanban-card';
  card.draggable = true;
  card.dataset.id = note.id;
  card.style.borderLeft = `4px solid ${note.bgColor.replace('0.6', '0.9')}`;
  
  card.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('text/plain', note.id);
    card.style.opacity = '0.5';
    setTimeout(() => card.style.display = 'none', 0);
  });
  
  card.addEventListener('dragend', () => {
    card.style.opacity = '1';
    card.style.display = 'flex';
  });
  
  // Header
  const header = document.createElement('div');
  header.className = 'kanban-card-header';
  
  const title = document.createElement('span');
  title.className = 'kanban-card-title';
  title.textContent = note.title || 'Untitled';
  header.appendChild(title);
  
  const headerControls = document.createElement('div');
  headerControls.className = 'kanban-card-header-controls';

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.className = 'card-select-checkbox';
  checkbox.title = 'Select task';
  checkbox.dataset.id = note.id;
  checkbox.checked = selectedNoteIds.has(note.id);
  checkbox.addEventListener('change', (e) => {
    e.stopPropagation();
    if (checkbox.checked) {
      selectedNoteIds.add(note.id);
    } else {
      selectedNoteIds.delete(note.id);
    }
    updateFloatingSelectBar();
  });
  headerControls.appendChild(checkbox);

  const dupBtn = document.createElement('button');
  dupBtn.className = 'tool-btn';
  dupBtn.title = 'Duplicate Note';
  dupBtn.style.padding = '2px';
  dupBtn.innerHTML = `
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
    </svg>
  `;
  dupBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    duplicateNoteInActiveFlow(note.id);
  });
  headerControls.appendChild(dupBtn);

  const editBtn = document.createElement('button');
  editBtn.className = 'tool-btn edit-note-btn';
  editBtn.title = 'Edit Note';
  editBtn.style.padding = '2px';
  editBtn.innerHTML = `
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M12 20h9"></path>
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
    </svg>
  `;
  editBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openNoteEditorModal([note.id]);
  });
  headerControls.appendChild(editBtn);

  const delBtn = document.createElement('button');
  delBtn.className = 'tool-btn delete-note-btn';
  delBtn.title = 'Delete note';
  delBtn.style.padding = '2px';
  delBtn.innerHTML = `
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <polyline points="3 6 5 6 21 6"></polyline>
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
    </svg>
  `;
  delBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    deleteNote(note.id);
  });
  headerControls.appendChild(delBtn);

  header.appendChild(headerControls);
  card.appendChild(header);

  // Meta badges row (Priority, Due Date, Tags, Checklist Progress)
  const tags = getNoteTags(note);
  const progress = getNoteChecklistProgress(note);
  const hasMeta = (note.priority && note.priority !== 'none') || note.dueDate || tags.length > 0 || progress;
  if (hasMeta) {
    const metaRow = document.createElement('div');
    metaRow.className = 'note-meta-bar';
    metaRow.style.background = 'transparent';
    metaRow.style.borderBottom = 'none';
    metaRow.style.padding = '0';

    if (note.priority && note.priority !== 'none') {
      const pBadge = document.createElement('span');
      pBadge.className = `priority-badge priority-${note.priority}`;
      pBadge.textContent = note.priority;
      metaRow.appendChild(pBadge);
    }

    if (note.dueDate) {
      const dueSpan = document.createElement('span');
      dueSpan.className = `priority-badge ${isNoteOverdue(note) ? 'priority-critical' : 'priority-low'}`;
      dueSpan.textContent = `📅 ${note.dueDate}`;
      metaRow.appendChild(dueSpan);
    }

    if (progress) {
      const progPill = document.createElement('span');
      progPill.className = `checklist-progress-pill ${progress.done === progress.total ? 'all-done' : ''}`;
      progPill.innerHTML = `☑ ${progress.done}/${progress.total} <span class="checklist-bar-track"><span class="checklist-bar-fill" style="width:${progress.percent}%"></span></span>`;
      metaRow.appendChild(progPill);
    }

    tags.forEach(t => {
      const chip = document.createElement('span');
      chip.className = 'tag-chip';
      chip.textContent = `#${t}`;
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        state.kanbanTagFilter = state.kanbanTagFilter === t ? 'all' : t;
        renderKanban();
      });
      metaRow.appendChild(chip);
    });

    card.appendChild(metaRow);
  }
  
  // Preview (Sketch, Markdown, Syntax-Highlighted Code, or Plain Text)
  const cType = note.contentType || 'text';
  if (note.activeTab === 'sketch' && note.drawing && note.drawing.strokes && note.drawing.strokes.length > 0) {
    const previewCanvas = document.createElement('canvas');
    previewCanvas.className = 'kanban-sketch-preview';
    card.appendChild(previewCanvas);
    
    setTimeout(() => {
      resizeCanvasBacking(previewCanvas);
      redrawVectorCanvas(previewCanvas, note);
    }, 10);
  } else if (note.content) {
    if (cType === 'markdown') {
      const preview = document.createElement('div');
      preview.className = 'kanban-card-preview markdown-preview-pane';
      preview.style.padding = '0';
      preview.innerHTML = renderMarkdownHTML(note.content);
      preview.addEventListener('change', (e) => {
        const cb = e.target.closest('.md-task-checkbox');
        if (cb) {
          e.stopPropagation();
          const lineIdx = parseInt(cb.dataset.lineIndex, 10);
          toggleNoteChecklistItem(note, lineIdx);
          renderKanban();
        }
      });
      card.appendChild(preview);
    } else if (['python', 'sql', 'bash', 'typescript'].includes(cType)) {
      const codePre = document.createElement('pre');
      codePre.className = 'kanban-card-code-preview';
      codePre.innerHTML = `<code>${highlightSyntax(note.content, cType)}</code>`;
      card.appendChild(codePre);
    } else {
      const preview = document.createElement('p');
      preview.className = 'kanban-card-preview';
      preview.textContent = note.content;
      card.appendChild(preview);
    }
  } else {
    const preview = document.createElement('p');
    preview.className = 'kanban-card-preview';
    preview.style.fontStyle = 'italic';
    preview.style.color = 'var(--text-muted)';
    preview.textContent = 'Empty card';
    card.appendChild(preview);
  }

  // Image Attachments Strip on Kanban Card
  if (Array.isArray(note.attachments) && note.attachments.length > 0) {
    const attStrip = document.createElement('div');
    attStrip.className = 'note-attachments-strip';
    attStrip.style.padding = '2px 0';
    note.attachments.forEach(att => {
      const item = document.createElement('div');
      item.className = 'note-attachment-item';
      const img = document.createElement('img');
      img.src = att.dataUrl;
      img.alt = att.name || 'Attachment';
      item.appendChild(img);
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        openNoteEditorModal([note.id]);
      });
      attStrip.appendChild(item);
    });
    card.appendChild(attStrip);
  }
  
  // Footer
  const footer = document.createElement('div');
  footer.className = 'kanban-card-footer';
  
  const leftFooter = document.createElement('div');
  leftFooter.className = 'kanban-card-actions';

  const badge = document.createElement('span');
  badge.className = `status-badge ${note.status}`;
  badge.textContent = note.status.replace('-', ' ');
  leftFooter.appendChild(badge);

  // Move dropdown directly on Kanban card (Sprint <-> Backlog <-> Archive <-> Flows)
  const placementSelect = createPlacementSelectElement(note, computed);
  leftFooter.appendChild(placementSelect);

  footer.appendChild(leftFooter);
  
  const colorsGrp = document.createElement('div');
  colorsGrp.className = 'kanban-card-actions';
  
  const quickColors = ['hsla(210, 70%, 25%, 0.6)', 'hsla(270, 65%, 25%, 0.6)', 'hsla(140, 60%, 22%, 0.6)', 'hsla(25, 75%, 25%, 0.6)'];
  quickColors.forEach(col => {
    const dot = document.createElement('div');
    dot.className = 'color-dot';
    dot.style.background = col;
    dot.style.width = '10px';
    dot.style.height = '10px';
    dot.addEventListener('click', (e) => {
      e.stopPropagation();
      note.bgColor = col;
      card.style.borderLeft = `4px solid ${col.replace('0.6', '0.9')}`;
      saveToLocalStorage();
    });
    colorsGrp.appendChild(dot);
  });
  
  footer.appendChild(colorsGrp);
  card.appendChild(footer);
  
  return card;
}

function initColumnDropZone(columnListEl, status) {
  columnListEl.addEventListener('dragover', (e) => {
    e.preventDefault();
    columnListEl.classList.add('drag-over');
    
    const draggingCard = document.querySelector('.kanban-card[style*="display: none"]');
    if (!draggingCard) return;
    
    const afterElement = getDragAfterElement(columnListEl, e.clientY);
    if (afterElement == null) {
      columnListEl.appendChild(draggingCard);
    } else {
      columnListEl.insertBefore(draggingCard, afterElement);
    }
  });
  
  columnListEl.addEventListener('dragleave', () => {
    columnListEl.classList.remove('drag-over');
  });
  
  columnListEl.addEventListener('drop', (e) => {
    e.preventDefault();
    columnListEl.classList.remove('drag-over');
    
    const noteId = e.dataTransfer.getData('text/plain');
    const flow = getActiveFlow();
    const note = flow.notes.find(n => n.id === noteId);
    
    if (note) {
      note.status = status;
      
      const cardElements = Array.from(columnListEl.querySelectorAll('.kanban-card'));
      const droppedDomIndex = cardElements.findIndex(el => el.dataset.id === noteId);
      const nextCardEl = droppedDomIndex !== -1 ? cardElements[droppedDomIndex + 1] : null;
      const nextNoteId = nextCardEl ? nextCardEl.dataset.id : null;
      
      flow.notes = flow.notes.filter(n => n.id !== noteId);
      
      if (nextNoteId) {
        const targetIdx = flow.notes.findIndex(n => n.id === nextNoteId);
        if (targetIdx !== -1) {
          flow.notes.splice(targetIdx, 0, note);
        } else {
          flow.notes.push(note);
        }
      } else {
        flow.notes.push(note);
      }
      
      saveToLocalStorage();
      renderKanban();
    }
  });
}

function getDragAfterElement(container, y) {
  const draggableElements = [...container.querySelectorAll('.kanban-card:not([style*="display: none"])')];
  
  return draggableElements.reduce((closest, child) => {
    const box = child.getBoundingClientRect();
    const offset = y - box.top - box.height / 2;
    if (offset < 0 && offset > closest.offset) {
      return { offset: offset, element: child };
    } else {
      return closest;
    }
  }, { offset: Number.NEGATIVE_INFINITY }).element;
}

// --- Floating Selection Bar & Modal Actions ---
function setupSelectionActions() {
  const clearBtn = document.getElementById('action-clear-select-btn');
  const createBtn = document.getElementById('action-create-sprint-btn');
  const removeSprintBtn = document.getElementById('action-remove-from-sprint-btn');
  const addSelect = document.getElementById('action-add-sprint');
  const editSideBtn = document.getElementById('action-edit-side-btn');

  if (editSideBtn) {
    editSideBtn.onclick = () => {
      if (selectedNoteIds.size === 2) {
        openNoteEditorModal(Array.from(selectedNoteIds));
      }
    };
  }
  
  clearBtn.onclick = () => {
    selectedNoteIds.clear();
    document.querySelectorAll('.card-select-checkbox').forEach(cb => cb.checked = false);
    updateFloatingSelectBar();
  };
  
  // Move / Add selected notes to Backlog, Archive, Sprint, or Copy/Move to another Flow
  addSelect.onchange = (e) => {
    const dest = e.target.value;
    if (!dest) return;
    moveNotesToDestination(Array.from(selectedNoteIds), dest);
    selectedNoteIds.clear();
    renderKanban();
  };

  if (removeSprintBtn) {
    removeSprintBtn.onclick = () => {
      if (!state.kanbanActiveView.startsWith('sprint-')) return;
      const sprintId = state.kanbanActiveView.replace('sprint-', '');
      const flow = getActiveFlow();
      const sprint = flow.sprints.find(s => s.id === sprintId);
      if (sprint && sprint.explicitNoteIds) {
        sprint.explicitNoteIds = sprint.explicitNoteIds.filter(id => !selectedNoteIds.has(id));
        selectedNoteIds.clear();
        saveToLocalStorage();
        renderKanban();
      }
    };
  }
  
  createBtn.onclick = () => {
    editingSprintId = null;
    document.getElementById('sprint-modal-title').textContent = 'Create New Sprint';
    document.getElementById('modal-sprint-name').value = '';
    document.getElementById('modal-sprint-group').value = '';
    document.getElementById('create-sprint-modal').classList.remove('hidden');
    document.getElementById('modal-sprint-name').focus();
  };
  
  document.getElementById('modal-cancel-btn').onclick = () => {
    editingSprintId = null;
    document.getElementById('create-sprint-modal').classList.add('hidden');
    document.getElementById('modal-sprint-name').value = '';
    document.getElementById('modal-sprint-group').value = '';
  };
  
  document.getElementById('modal-submit-btn').onclick = () => {
    const name = document.getElementById('modal-sprint-name').value.trim();
    const category = document.getElementById('modal-sprint-group').value.trim() || 'General';
    
    if (!name) {
      alert('Please enter a sprint name.');
      return;
    }
    
    const flow = getActiveFlow();
    if (!flow.sprints) flow.sprints = [];
    
    if (editingSprintId) {
      const existing = flow.sprints.find(s => s.id === editingSprintId);
      if (existing) {
        existing.name = name;
        existing.category = category;
      }
      editingSprintId = null;
    } else {
      const newSprint = {
        id: genId('sprint'),
        name: name,
        category: category,
        explicitNoteIds: Array.from(selectedNoteIds)
      };
      flow.sprints.push(newSprint);
      selectedNoteIds.clear();
      state.kanbanActiveView = `sprint-${newSprint.id}`;
    }
    
    document.getElementById('modal-sprint-name').value = '';
    document.getElementById('modal-sprint-group').value = '';
    document.getElementById('create-sprint-modal').classList.add('hidden');
    
    saveToLocalStorage();
    renderKanban();
  };
}

function updateFloatingSelectBar() {
  const bar = document.getElementById('floating-select-bar');
  const countText = document.getElementById('selected-count-text');
  const createBtn = document.getElementById('action-create-sprint-btn');
  const removeSprintBtn = document.getElementById('action-remove-from-sprint-btn');
  const addSelect = document.getElementById('action-add-sprint');
  
  if (selectedNoteIds.size > 0 && state.currentView === 'kanban') {
    bar.classList.remove('hidden');
    countText.textContent = `${selectedNoteIds.size} task(s) selected`;
    
    createBtn.disabled = false;
    createBtn.style.opacity = '1';
    createBtn.style.pointerEvents = 'auto';
    
    const editSideBtn = document.getElementById('action-edit-side-btn');
    if (editSideBtn) {
      editSideBtn.classList.toggle('hidden', selectedNoteIds.size !== 2);
    }

    const flow = getActiveFlow();
    const computed = computeSprintsAndMembership(flow);

    if (removeSprintBtn) {
      const activeSprintId = state.kanbanActiveView.startsWith('sprint-')
        ? state.kanbanActiveView.replace('sprint-', '')
        : null;
      const manualSprint = activeSprintId ? flow.sprints.find(s => s.id === activeSprintId) : null;
      const canRemove = Boolean(
        manualSprint &&
        manualSprint.explicitNoteIds &&
        Array.from(selectedNoteIds).some(id => manualSprint.explicitNoteIds.includes(id))
      );
      removeSprintBtn.classList.toggle('hidden', !canRemove);
    }
    
    // Populate dropdown with Special Views (Backlog / Archive) + Sprints + Copy/Move to Flow
    addSelect.innerHTML = '<option value="" disabled selected>Move / Copy to...</option>';

    const viewsGroup = document.createElement('optgroup');
    viewsGroup.label = 'Move to View';
    const optBacklog = document.createElement('option');
    optBacklog.value = 'backlog';
    optBacklog.textContent = 'Move to Backlog';
    viewsGroup.appendChild(optBacklog);

    const optArchive = document.createElement('option');
    optArchive.value = 'archive';
    optArchive.textContent = 'Move to Archive (Complete)';
    viewsGroup.appendChild(optArchive);
    addSelect.appendChild(viewsGroup);

    const sprintsGroup = document.createElement('optgroup');
    sprintsGroup.label = 'Assign to Sprint';
    computed.sprints.forEach(s => {
      if (!s.isAuto) {
        const opt = document.createElement('option');
        opt.value = `sprint-${s.id}`;
        opt.textContent = `Sprint: ${s.name} (${s.category})`;
        sprintsGroup.appendChild(opt);
      }
    });
    if (sprintsGroup.children.length > 0) {
      addSelect.appendChild(sprintsGroup);
    }

    const otherFlows = state.flows.filter(f => f.id !== state.activeFlowId);
    if (otherFlows.length > 0) {
      const copyFlowGroup = document.createElement('optgroup');
      copyFlowGroup.label = 'Copy Selected to Flow';
      otherFlows.forEach(f => {
        const opt = document.createElement('option');
        opt.value = `copyflow-${f.id}`;
        opt.textContent = `Copy → ${f.name}`;
        copyFlowGroup.appendChild(opt);
      });
      addSelect.appendChild(copyFlowGroup);

      const moveFlowGroup = document.createElement('optgroup');
      moveFlowGroup.label = 'Move Selected to Flow';
      otherFlows.forEach(f => {
        const opt = document.createElement('option');
        opt.value = `moveflow-${f.id}`;
        opt.textContent = `Move → ${f.name}`;
        moveFlowGroup.appendChild(opt);
      });
      addSelect.appendChild(moveFlowGroup);
    }
  } else {
    bar.classList.add('hidden');
  }
}

// --- Build Note Editor DOM (Canvas Card & Fullscreen Modal) ---
function buildNoteEditorBody(note, div, isModal = false, computed = null) {
  const flow = getActiveFlow();
  const comp = computed || computeSprintsAndMembership(flow);
  ensureNoteDrawingState(note);

  if (!note.contentType) note.contentType = 'text';
  if (!note.mdViewMode) note.mdViewMode = 'edit';
  if (!note.sketchTool) note.sketchTool = 'pen';
  if (!note.priority) note.priority = 'none';
  if (!Array.isArray(note.tags)) note.tags = [];
  if (!Array.isArray(note.attachments)) note.attachments = [];

  // Header
  const header = document.createElement('header');
  header.className = 'note-header';
  
  const dragHandle = document.createElement('div');
  dragHandle.className = 'drag-handle';
  dragHandle.innerHTML = `
    <svg viewBox="0 0 24 24">
      <circle cx="9" cy="5" r="1.5"/><circle cx="15" cy="5" r="1.5"/>
      <circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/>
      <circle cx="9" cy="19" r="1.5"/><circle cx="15" cy="19" r="1.5"/>
    </svg>
  `;
  header.appendChild(dragHandle);
  
  const titleInput = document.createElement('input');
  titleInput.type = 'text';
  titleInput.className = 'note-title-input';
  titleInput.value = note.title;
  titleInput.placeholder = 'Untitled';
  titleInput.addEventListener('input', (e) => {
    note.title = e.target.value;
    saveToLocalStorage();
  });
  header.appendChild(titleInput);
  
  const controls = document.createElement('div');
  controls.className = 'note-header-controls';
  
  const colorBtn = document.createElement('button');
  colorBtn.className = 'tool-btn';
  colorBtn.title = 'Change color';
  colorBtn.innerHTML = `<span class="color-dot" style="background: ${note.bgColor};"></span>`;
  colorBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleColorPicker(note, colorBtn, div);
  });
  controls.appendChild(colorBtn);

  // Duplicate Note Button
  const dupBtn = document.createElement('button');
  dupBtn.className = 'tool-btn';
  dupBtn.title = 'Duplicate Note';
  dupBtn.innerHTML = `
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
    </svg>
  `;
  dupBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    duplicateNoteInActiveFlow(note.id);
  });
  controls.appendChild(dupBtn);

  if (isModal) {
    dragHandle.style.display = 'none';
  } else {
    // Collapse / Expand Note Button
    const collapseBtn = document.createElement('button');
    collapseBtn.className = 'tool-btn';
    collapseBtn.title = 'Collapse / Expand Note (or double-click header)';
    collapseBtn.textContent = note.collapsed ? '+' : '−';
    collapseBtn.style.fontWeight = '700';
    collapseBtn.style.padding = '0 5px';
    collapseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      note.collapsed = !note.collapsed;
      div.classList.toggle('collapsed', Boolean(note.collapsed));
      collapseBtn.textContent = note.collapsed ? '+' : '−';
      renderConnections();
      renderMinimap();
      saveToLocalStorage();
    });
    controls.appendChild(collapseBtn);

    const fsBtn = document.createElement('button');
    fsBtn.className = 'tool-btn fullscreen-note-btn';
    fsBtn.title = 'Expand Note (More Tools)';
    fsBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <polyline points="15 3 21 3 21 9"></polyline>
      <polyline points="9 21 3 21 3 15"></polyline>
      <line x1="21" y1="3" x2="14" y2="10"></line>
      <line x1="3" y1="21" x2="10" y2="14"></line>
    </svg>`;
    fsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openNoteEditorModal([note.id]);
    });
    controls.appendChild(fsBtn);
  }

  const delBtn = document.createElement('button');
  delBtn.className = 'tool-btn delete-note-btn';
  delBtn.title = 'Delete note';
  delBtn.innerHTML = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <polyline points="3 6 5 6 21 6"></polyline>
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
    </svg>
  `;
  delBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    deleteNote(note.id);
    if (isModal) {
      document.getElementById('note-editor-modal').classList.add('hidden');
    }
  });
  controls.appendChild(delBtn);
  
  header.appendChild(controls);
  div.appendChild(header);
  
  // Toolbar (Type / Draw Tabs + Syntax Language Selector + Placement Move Selector + Status Selector)
  const toolbar = document.createElement('div');
  toolbar.className = 'note-toolbar';
  
  const tabs = document.createElement('div');
  tabs.className = 'toolbar-group';
  
  const textTab = document.createElement('button');
  textTab.className = `note-mode-tab ${note.activeTab === 'text' ? 'active' : ''}`;
  textTab.textContent = 'Type';
  
  const sketchTab = document.createElement('button');
  sketchTab.className = `note-mode-tab ${note.activeTab === 'sketch' ? 'active' : ''}`;
  sketchTab.textContent = 'Draw';
  
  tabs.appendChild(textTab);
  tabs.appendChild(sketchTab);
  toolbar.appendChild(tabs);

  const rightToolbarGroup = document.createElement('div');
  rightToolbarGroup.className = 'toolbar-group';

  // Content Type / Syntax Selector
  const langSel = document.createElement('select');
  langSel.className = 'mini-select';
  langSel.title = 'Note Content Format / Syntax Highlighting';
  CONTENT_TYPES.forEach(ct => {
    const opt = document.createElement('option');
    opt.value = ct.value;
    opt.textContent = ct.label;
    opt.selected = note.contentType === ct.value;
    langSel.appendChild(opt);
  });
  rightToolbarGroup.appendChild(langSel);

  // Placement Selector (Move between Sprint, Backlog, Archive, or Copy/Move to Flow)
  const placementSel = createPlacementSelectElement(note, comp);
  rightToolbarGroup.appendChild(placementSel);
  
  // Status Selector
  const statusSel = document.createElement('select');
  statusSel.className = 'mini-select status-select';
  statusSel.title = 'Task Status';
  
  const statuses = [
    { value: 'open', label: 'Open' },
    { value: 'in-progress', label: 'In Progress' },
    { value: 'completed', label: 'Completed' }
  ];
  
  statuses.forEach(s => {
    const opt = document.createElement('option');
    opt.value = s.value;
    opt.textContent = s.label;
    opt.selected = note.status === s.value;
    statusSel.appendChild(opt);
  });
  
  statusSel.addEventListener('change', (e) => {
    note.status = e.target.value;
    if (!isModal) {
      div.className = `note-node status-${note.status}${note.collapsed ? ' collapsed' : ''}`;
      div.style.borderLeftColor = note.bgColor.replace('0.6', '0.9');
    }
    saveToLocalStorage();
    
    if (!isModal && state.currentView === 'canvas') {
      setTimeout(() => renderCanvas(), 10);
    }
  });
  
  rightToolbarGroup.appendChild(statusSel);
  toolbar.appendChild(rightToolbarGroup);
  div.appendChild(toolbar);

  // --- Metadata Bar: Priority, Due Date, Tags, Checklist Progress, Image Attachment ---
  const metaBar = document.createElement('div');
  metaBar.className = 'note-meta-bar';

  const prioSelect = document.createElement('select');
  prioSelect.className = `priority-select priority-badge priority-${note.priority || 'none'}`;
  prioSelect.title = 'Task Priority';
  [
    { value: 'none', label: 'Priority: —' },
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' },
    { value: 'critical', label: 'Critical' }
  ].forEach(p => {
    const opt = document.createElement('option');
    opt.value = p.value;
    opt.textContent = p.label;
    opt.selected = (note.priority || 'none') === p.value;
    prioSelect.appendChild(opt);
  });
  prioSelect.addEventListener('change', (e) => {
    e.stopPropagation();
    note.priority = e.target.value;
    prioSelect.className = `priority-select priority-badge priority-${note.priority}`;
    saveToLocalStorage();
  });
  metaBar.appendChild(prioSelect);

  const dueInput = document.createElement('input');
  dueInput.type = 'date';
  dueInput.className = `note-due-input ${isNoteOverdue(note) ? 'overdue' : ''}`;
  dueInput.title = 'Due Date';
  dueInput.value = note.dueDate || '';
  dueInput.addEventListener('change', (e) => {
    e.stopPropagation();
    note.dueDate = e.target.value;
    dueInput.classList.toggle('overdue', isNoteOverdue(note));
    saveToLocalStorage();
  });
  metaBar.appendChild(dueInput);

  const checklistBadgeHost = document.createElement('span');
  const refreshChecklistBadge = () => {
    const prog = getNoteChecklistProgress(note);
    if (!prog) {
      checklistBadgeHost.innerHTML = '';
      return;
    }
    checklistBadgeHost.innerHTML = `<span class="checklist-progress-pill ${prog.done === prog.total ? 'all-done' : ''}" title="Checklist Progress">☑ ${prog.done}/${prog.total} <span class="checklist-bar-track"><span class="checklist-bar-fill" style="width:${prog.percent}%"></span></span></span>`;
  };
  refreshChecklistBadge();
  metaBar.appendChild(checklistBadgeHost);

  const tagsContainer = document.createElement('span');
  tagsContainer.style.display = 'inline-flex';
  tagsContainer.style.flexWrap = 'wrap';
  tagsContainer.style.gap = '3px';
  tagsContainer.style.alignItems = 'center';

  const refreshTagsUI = () => {
    tagsContainer.innerHTML = '';
    const allNoteTags = getNoteTags(note);
    allNoteTags.forEach(t => {
      const chip = document.createElement('span');
      chip.className = 'tag-chip';
      const isExplicit = Array.isArray(note.tags) && note.tags.includes(t);
      chip.innerHTML = `#${escapeHtml(t)}${isExplicit ? ' <span class="tag-remove" title="Remove tag">&times;</span>' : ''}`;
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.target.classList.contains('tag-remove')) {
          note.tags = (note.tags || []).filter(x => x !== t);
          refreshTagsUI();
          saveToLocalStorage();
        } else if (state.currentView === 'canvas') {
          state.canvasTagFilter = state.canvasTagFilter === t ? 'all' : t;
          renderCanvas();
        }
      });
      tagsContainer.appendChild(chip);
    });

    const addTagBtn = document.createElement('button');
    addTagBtn.type = 'button';
    addTagBtn.className = 'add-tag-btn';
    addTagBtn.textContent = '+ Tag';
    addTagBtn.title = 'Add Tag (or type #tag anywhere in note text)';
    addTagBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const raw = prompt('Enter tag name (e.g. backend, urgent, v2):');
      if (!raw) return;
      const clean = raw.trim().replace(/^#+/, '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
      if (!clean) return;
      if (!Array.isArray(note.tags)) note.tags = [];
      if (!note.tags.includes(clean)) note.tags.push(clean);
      refreshTagsUI();
      saveToLocalStorage();
      if (state.currentView === 'canvas') updateCanvasFiltersUI(comp);
    });
    tagsContainer.appendChild(addTagBtn);
  };
  refreshTagsUI();
  metaBar.appendChild(tagsContainer);

  // Attach Image Button + Hidden File Input
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.style.display = 'none';

  const attachBtn = document.createElement('button');
  attachBtn.type = 'button';
  attachBtn.className = 'add-tag-btn';
  attachBtn.style.marginLeft = 'auto';
  attachBtn.title = 'Attach Image (or press Ctrl+V to paste screenshot)';
  attachBtn.textContent = '🖼 Image';
  attachBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
  });
  metaBar.appendChild(attachBtn);
  metaBar.appendChild(fileInput);

  div.appendChild(metaBar);

  const backlinks = findBacklinks(note);
  if (backlinks.length > 0) {
    const blBar = document.createElement('div');
    blBar.className = 'note-backlinks';
    const label = document.createElement('span');
    label.className = 'note-backlinks-label';
    label.textContent = 'Linked from:';
    blBar.appendChild(label);
    backlinks.forEach(src => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'backlink-chip';
      chip.textContent = src.title || 'Untitled';
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        jumpToNote(getActiveFlow().id, src.id);
      });
      blBar.appendChild(chip);
    });
    div.appendChild(blBar);
  }

  // --- Image Attachments Thumbnail Strip ---
  const attachmentsStrip = document.createElement('div');
  attachmentsStrip.className = 'note-attachments-strip';

  let canvasElRef = null;
  const refreshAttachmentsUI = () => {
    if (!Array.isArray(note.attachments) || note.attachments.length === 0) {
      attachmentsStrip.style.display = 'none';
      attachmentsStrip.innerHTML = '';
      return;
    }
    attachmentsStrip.style.display = 'flex';
    attachmentsStrip.innerHTML = '';
    note.attachments.forEach((att, idx) => {
      const item = document.createElement('div');
      item.className = 'note-attachment-item';
      item.title = 'Click to view image in new tab';
      const img = document.createElement('img');
      img.src = att.dataUrl;
      img.alt = att.name || 'Attachment';
      item.appendChild(img);

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'note-attachment-remove';
      rmBtn.innerHTML = '&times;';
      rmBtn.title = 'Remove attachment';
      rmBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        note.attachments.splice(idx, 1);
        note._bgImgObj = null;
        refreshAttachmentsUI();
        if (canvasElRef && note.activeTab === 'sketch') redrawVectorCanvas(canvasElRef, note);
        saveToLocalStorage();
      });
      item.appendChild(rmBtn);

      item.addEventListener('click', (e) => {
        e.stopPropagation();
        openAttachmentViewer(att);
      });
      attachmentsStrip.appendChild(item);
    });
  };
  refreshAttachmentsUI();
  div.appendChild(attachmentsStrip);

  const handleAddImageBlob = async (blob, name = 'image.jpg') => {
    try {
      const dataUrl = await compressImageToDataURL(blob);
      if (!Array.isArray(note.attachments)) note.attachments = [];
      note.attachments.push({
        id: 'att-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
        name,
        dataUrl
      });
      note._bgImgObj = null;
      refreshAttachmentsUI();
      if (canvasElRef && note.activeTab === 'sketch') redrawVectorCanvas(canvasElRef, note);
      saveToLocalStorage();
    } catch (err) {
      console.error('Image attachment failed:', err);
    }
  };

  fileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) {
      handleAddImageBlob(file, file.name);
      fileInput.value = '';
    }
  });

  // Clipboard Paste (Ctrl+V) image support inside note card
  div.addEventListener('paste', (e) => {
    if (!e.clipboardData || !e.clipboardData.items) return;
    for (const item of e.clipboardData.items) {
      if (item.type && item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (blob) {
          e.preventDefault();
          handleAddImageBlob(blob, 'pasted-image.jpg');
          break;
        }
      }
    }
  });
  
  // Note Body
  const body = document.createElement('div');
  body.className = 'note-body';
  
  // --- TEXT / CODE / MARKDOWN WRAPPER ---
  const textWrapper = document.createElement('div');
  textWrapper.className = 'note-textarea-wrapper';
  if (note.activeTab !== 'text') textWrapper.style.display = 'none';

  // Sub-bar for Markdown Edit/Preview toggle or Code Copy button
  const textSubbar = document.createElement('div');
  textSubbar.className = 'text-mode-subbar';

  const subbarLeft = document.createElement('div');
  subbarLeft.className = 'toolbar-group';

  const mdEditBtn = document.createElement('button');
  mdEditBtn.className = `note-mode-tab ${note.mdViewMode !== 'preview' ? 'active' : ''}`;
  mdEditBtn.textContent = 'Edit MD';

  const mdPreviewBtn = document.createElement('button');
  mdPreviewBtn.className = `note-mode-tab ${note.mdViewMode === 'preview' ? 'active' : ''}`;
  mdPreviewBtn.textContent = 'View MD';

  const langBadge = document.createElement('span');
  langBadge.className = 'lang-badge';

  subbarLeft.appendChild(mdEditBtn);
  subbarLeft.appendChild(mdPreviewBtn);
  subbarLeft.appendChild(langBadge);
  textSubbar.appendChild(subbarLeft);

  const copyCodeBtn = document.createElement('button');
  copyCodeBtn.className = 'tool-btn';
  copyCodeBtn.title = 'Copy Note Content';
  copyCodeBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg> Copy`;
  copyCodeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    navigator.clipboard.writeText(note.content || '').then(() => {
      const orig = copyCodeBtn.innerHTML;
      copyCodeBtn.textContent = 'Copied!';
      setTimeout(() => { copyCodeBtn.innerHTML = orig; }, 1200);
    });
  });
  textSubbar.appendChild(copyCodeBtn);
  textWrapper.appendChild(textSubbar);

  // Code / Text Layered Editor
  const editorContainer = document.createElement('div');
  editorContainer.className = 'code-editor-container';

  const highlightLayer = document.createElement('pre');
  highlightLayer.className = 'syntax-highlight-layer';
  editorContainer.appendChild(highlightLayer);

  const textarea = document.createElement('textarea');
  textarea.className = 'note-textarea';
  textarea.value = note.content;
  textarea.spellcheck = false;
  textarea.placeholder = 'Type notes, code, or markdown here... (Use - [ ] for checklists, #tag for tags)';
  editorContainer.appendChild(textarea);

  // Markdown Rendered Preview Pane
  const mdPreviewPane = document.createElement('div');
  mdPreviewPane.className = 'markdown-preview-pane hidden';
  textWrapper.appendChild(editorContainer);
  textWrapper.appendChild(mdPreviewPane);

  const syncTextAndHighlight = () => {
    const cType = note.contentType || 'text';
    const isCode = ['python', 'sql', 'bash', 'typescript'].includes(cType);
    const isMd = cType === 'markdown';

    textSubbar.style.display = (isCode || isMd) ? 'flex' : 'none';
    mdEditBtn.style.display = isMd ? 'inline-block' : 'none';
    mdPreviewBtn.style.display = isMd ? 'inline-block' : 'none';
    langBadge.style.display = isCode ? 'inline-block' : 'none';
    langBadge.textContent = cType;

    editorContainer.classList.toggle('is-code', isCode || isMd);
    editorContainer.classList.toggle('has-highlight', isCode || isMd);

    if (isMd && note.mdViewMode === 'preview') {
      editorContainer.classList.add('hidden');
      mdPreviewPane.classList.remove('hidden');
      mdPreviewPane.innerHTML = renderMarkdownHTML(note.content);
    } else {
      editorContainer.classList.remove('hidden');
      mdPreviewPane.classList.add('hidden');
      if (isCode || isMd) {
        highlightLayer.innerHTML = highlightSyntax(note.content, cType);
        textarea.style.color = 'transparent';
      } else {
        highlightLayer.innerHTML = '';
        textarea.style.color = resolveNoteTextColor(note.fontColor);
      }
    }
    refreshChecklistBadge();
    refreshTagsUI();
  };

  // Interactive checklist clicking inside View MD preview pane
  mdPreviewPane.addEventListener('change', (e) => {
    const cb = e.target.closest('.md-task-checkbox');
    if (cb) {
      e.stopPropagation();
      const lineIdx = parseInt(cb.dataset.lineIndex, 10);
      toggleNoteChecklistItem(note, lineIdx);
      textarea.value = note.content;
      syncTextAndHighlight();
    }
  });

  textarea.addEventListener('input', (e) => {
    note.content = e.target.value;
    syncTextAndHighlight();
    saveToLocalStorage();
  });

  textarea.addEventListener('scroll', () => {
    highlightLayer.scrollTop = textarea.scrollTop;
    highlightLayer.scrollLeft = textarea.scrollLeft;
  });

  // Support Tab key indentation inside code/markdown modes
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && note.contentType !== 'text') {
      e.preventDefault();
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      textarea.value = textarea.value.substring(0, start) + '  ' + textarea.value.substring(end);
      textarea.selectionStart = textarea.selectionEnd = start + 2;
      note.content = textarea.value;
      syncTextAndHighlight();
      saveToLocalStorage();
    }
  });

  mdEditBtn.addEventListener('click', () => {
    note.mdViewMode = 'edit';
    mdEditBtn.classList.add('active');
    mdPreviewBtn.classList.remove('active');
    syncTextAndHighlight();
    saveToLocalStorage();
  });

  mdPreviewBtn.addEventListener('click', () => {
    note.mdViewMode = 'preview';
    mdPreviewBtn.classList.add('active');
    mdEditBtn.classList.remove('active');
    syncTextAndHighlight();
    saveToLocalStorage();
  });

  langSel.addEventListener('change', (e) => {
    note.contentType = e.target.value;
    if (note.contentType === 'markdown' && !note.mdViewMode) {
      note.mdViewMode = 'edit';
    }
    syncTextAndHighlight();
    saveToLocalStorage();
  });

  syncTextAndHighlight();
  body.appendChild(textWrapper);
  
  // --- SKETCH / DRAW WRAPPER ---
  const sketchWrapper = document.createElement('div');
  sketchWrapper.className = 'note-textarea-wrapper';
  if (note.activeTab !== 'sketch') sketchWrapper.style.display = 'none';
  
  const sketchToolbar = document.createElement('div');
  sketchToolbar.className = 'sketch-toolbar';
  
  // Tool buttons: Pen, Eraser (section eraser), Pan, and (in Fullscreen Modal) Highlighter, Line, Arrow, Rect, Circle, Undo, Redo
  const toolsGroup = document.createElement('div');
  toolsGroup.className = 'sketch-tools-group';

  const baseTools = [
    {
      id: 'pen',
      title: 'Pen (Freehand)',
      icon: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 19l7-7 3 3-7 7-3-3z"></path><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"></path></svg>`
    },
    {
      id: 'eraser',
      title: 'Section Eraser (Drag over lines to erase section)',
      icon: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 20H7L3 16C2 15 2 13 3 12L13 2L22 11L20 20Z"></path><line x1="6" y1="11" x2="13" y2="18"></line></svg>`
    },
    {
      id: 'pan',
      title: 'Pan Sketch Canvas (or use scroll wheel to zoom)',
      icon: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="5 9 2 12 5 15"></polyline><polyline points="9 5 12 2 15 5"></polyline><polyline points="15 19 12 22 9 19"></polyline><polyline points="19 9 22 12 19 15"></polyline><line x1="2" y1="12" x2="22" y2="12"></line><line x1="12" y1="2" x2="12" y2="22"></line></svg>`
    }
  ];

  const modalExtraTools = [
    {
      id: 'highlighter',
      title: 'Highlighter',
      icon: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l-6 6v3h9l3-3"></path><path d="M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"></path></svg>`
    },
    {
      id: 'line',
      title: 'Straight Line',
      icon: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="19" x2="19" y2="5"></line></svg>`
    },
    {
      id: 'arrow',
      title: 'Arrow',
      icon: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="19" x2="19" y2="5"></line><polyline points="10 5 19 5 19 14"></polyline></svg>`
    },
    {
      id: 'rect',
      title: 'Rectangle',
      icon: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"></rect></svg>`
    },
    {
      id: 'circle',
      title: 'Circle / Ellipse',
      icon: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"></circle></svg>`
    }
  ];

  const toolsToShow = isModal ? [...baseTools, ...modalExtraTools] : baseTools;
  const canvasEl = document.createElement('canvas');
  canvasEl.className = 'sketch-canvas';
  canvasElRef = canvasEl;

  const updateCanvasToolCursor = () => {
    canvasEl.classList.remove('tool-pan', 'tool-eraser');
    if (note.sketchTool === 'pan') canvasEl.classList.add('tool-pan');
    if (note.sketchTool === 'eraser') canvasEl.classList.add('tool-eraser');
  };
  updateCanvasToolCursor();

  toolsToShow.forEach(t => {
    const btn = document.createElement('button');
    btn.className = `tool-btn sketch-tool-btn ${note.sketchTool === t.id ? 'active' : ''}`;
    btn.title = t.title;
    btn.innerHTML = t.icon;
    btn.addEventListener('click', () => {
      note.sketchTool = t.id;
      toolsGroup.querySelectorAll('.sketch-tool-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      updateCanvasToolCursor();
      saveToLocalStorage();
    });
    toolsGroup.appendChild(btn);
  });
  sketchToolbar.appendChild(toolsGroup);

  // Brush Colors
  const brushColorGrp = document.createElement('div');
  brushColorGrp.className = 'brush-color-picker';
  
  note.brushColor = note.brushColor || BRUSH_COLORS[0];
  note.brushSize = note.brushSize || 2;
  
  const visibleBrushColors = isModal ? BRUSH_COLORS : BRUSH_COLORS.slice(0, 5);
  visibleBrushColors.forEach(c => {
    const dot = document.createElement('div');
    dot.className = `brush-color-btn ${note.brushColor === c ? 'active' : ''}`;
    dot.style.background = c === '#f0f6fc' ? resolveSketchStrokeColor(c) : c;
    dot.addEventListener('click', () => {
      note.brushColor = c;
      if (note.sketchTool === 'eraser' || note.sketchTool === 'pan') {
        note.sketchTool = 'pen';
        toolsGroup.querySelectorAll('.sketch-tool-btn').forEach((b, idx) => b.classList.toggle('active', idx === 0));
        updateCanvasToolCursor();
      }
      brushColorGrp.querySelectorAll('.brush-color-btn').forEach(btn => btn.classList.remove('active'));
      dot.classList.add('active');
      saveToLocalStorage();
    });
    brushColorGrp.appendChild(dot);
  });
  sketchToolbar.appendChild(brushColorGrp);
  
  // Stroke Size Selector
  const sizeSelect = document.createElement('select');
  sizeSelect.className = 'mini-select';
  sizeSelect.title = 'Brush / Eraser Size';
  BRUSH_SIZES.forEach(s => {
    const opt = document.createElement('option');
    opt.value = s;
    opt.textContent = `${s}px`;
    opt.selected = note.brushSize === s;
    sizeSelect.appendChild(opt);
  });
  sizeSelect.addEventListener('change', (e) => {
    note.brushSize = parseInt(e.target.value, 10);
    saveToLocalStorage();
  });
  sketchToolbar.appendChild(sizeSelect);

  // Undo / Redo / Export PNG / Zoom controls
  const historyGroup = document.createElement('div');
  historyGroup.className = 'toolbar-group';
  historyGroup.style.marginLeft = 'auto';

  const undoBtn = document.createElement('button');
  undoBtn.className = 'tool-btn';
  undoBtn.title = 'Undo Stroke';
  undoBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7v6h6"></path><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"></path></svg>`;
  undoBtn.addEventListener('click', () => {
    if (note.drawing.strokes.length > 0) {
      const popped = note.drawing.strokes.pop();
      note._redoStrokes.push(popped);
      redrawVectorCanvas(canvasEl, note);
      saveToLocalStorage();
    }
  });
  historyGroup.appendChild(undoBtn);

  if (isModal) {
    const redoBtn = document.createElement('button');
    redoBtn.className = 'tool-btn';
    redoBtn.title = 'Redo Stroke';
    redoBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 7v6h-6"></path><path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7"></path></svg>`;
    redoBtn.addEventListener('click', () => {
      if (note._redoStrokes && note._redoStrokes.length > 0) {
        note.drawing.strokes.push(note._redoStrokes.pop());
        redrawVectorCanvas(canvasEl, note);
        saveToLocalStorage();
      }
    });
    historyGroup.appendChild(redoBtn);
  }

  const exportPngBtn = document.createElement('button');
  exportPngBtn.className = 'tool-btn';
  exportPngBtn.title = 'Export Sketch as PNG Image';
  exportPngBtn.textContent = 'PNG';
  exportPngBtn.style.fontSize = '10px';
  exportPngBtn.style.padding = '2px 5px';
  exportPngBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    exportNoteSketchToPNG(note, canvasEl);
  });
  historyGroup.appendChild(exportPngBtn);

  // Zoom Reset Badge (click to reset pan & zoom to 100%)
  const zoomBadge = document.createElement('span');
  zoomBadge.className = 'sketch-zoom-badge';
  zoomBadge.title = 'Scroll on canvas to Zoom. Click to reset view to 100%';
  zoomBadge.textContent = `${Math.round((note.drawing.zoom || 1) * 100)}%`;
  zoomBadge.addEventListener('click', () => {
    note.drawing.zoom = 1;
    note.drawing.panX = 0;
    note.drawing.panY = 0;
    zoomBadge.textContent = '100%';
    redrawVectorCanvas(canvasEl, note);
    saveToLocalStorage();
  });
  historyGroup.appendChild(zoomBadge);
  
  const clearBtn = document.createElement('button');
  clearBtn.className = 'tool-btn delete-note-btn';
  clearBtn.title = 'Clear entire drawing';
  clearBtn.innerHTML = `
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
    </svg>
  `;
  historyGroup.appendChild(clearBtn);
  sketchToolbar.appendChild(historyGroup);
  sketchWrapper.appendChild(sketchToolbar);
  
  const canvasContainerEl = document.createElement('div');
  canvasContainerEl.className = 'sketch-canvas-container';
  canvasContainerEl.appendChild(canvasEl);
  sketchWrapper.appendChild(canvasContainerEl);
  body.appendChild(sketchWrapper);
  
  div.appendChild(body);
  
  textTab.addEventListener('click', () => {
    note.activeTab = 'text';
    textTab.classList.add('active');
    sketchTab.classList.remove('active');
    textWrapper.style.display = 'flex';
    sketchWrapper.style.display = 'none';
    saveToLocalStorage();
  });
  
  sketchTab.addEventListener('click', () => {
    note.activeTab = 'sketch';
    textTab.classList.remove('active');
    sketchTab.classList.add('active');
    textWrapper.style.display = 'none';
    sketchWrapper.style.display = 'flex';
    saveToLocalStorage();
    
    setTimeout(() => {
      resizeCanvasBacking(canvasEl);
      redrawVectorCanvas(canvasEl, note);
    }, 10);
  });
  
  clearBtn.addEventListener('click', () => {
    if (confirm('Clear entire sketch? (Tip: Use the Eraser tool to erase a specific section.)')) {
      note.drawing.strokes = [];
      note._redoStrokes = [];
      saveToLocalStorage();
      redrawVectorCanvas(canvasEl, note);
    }
  });

  if (isModal && note.activeTab === 'text' && note.mdViewMode !== 'preview') {
    setTimeout(() => textarea.focus(), 50);
  }

  return { header, canvasEl };
}

// --- Note Editor Modal (Fullscreen/Split Screen) ---
function openNoteEditorModal(noteIds) {
  const modal = document.getElementById('note-editor-modal');
  const grid = document.getElementById('note-editor-grid');
  grid.innerHTML = '';
  
  const flow = getActiveFlow();
  const computed = computeSprintsAndMembership(flow);
  
  noteIds.forEach(id => {
    const note = flow.notes.find(n => n.id === id);
    if (!note) return;
    
    const pane = document.createElement('div');
    pane.className = 'note-editor-pane';
    pane.style.borderLeft = `4px solid ${note.bgColor.replace('0.6', '0.9')}`;
    
    const { canvasEl } = buildNoteEditorBody(note, pane, true, computed);
    
    setTimeout(() => {
      initVectorCanvas(note, pane);
      resizeCanvasBacking(canvasEl);
      redrawVectorCanvas(canvasEl, note);
    }, 50);
    
    grid.appendChild(pane);
  });
  
  modal.classList.remove('hidden');
}

function closeNoteEditorModal() {
  const modal = document.getElementById('note-editor-modal');
  if (modal.classList.contains('hidden')) return;
  modal.classList.add('hidden');
  saveToLocalStorage(true);
  if (state.currentView === 'canvas') {
    renderCanvas();
  } else {
    renderKanban();
  }
}

document.getElementById('close-editor-modal-btn').addEventListener('click', closeNoteEditorModal);

// --- Global Search & Jump-to-Note Command Palette (Ctrl+K) ---
function initGlobalSearchModal() {
  const modal = document.getElementById('global-search-modal');
  const input = document.getElementById('global-search-input');
  const closeBtn = document.getElementById('close-search-modal-btn');
  if (!modal || !input) return;

  const closeSearch = () => modal.classList.add('hidden');
  if (closeBtn) closeBtn.addEventListener('click', closeSearch);

  // The header Search button was never wired up - only Ctrl+K opened search,
  // which doesn't exist on a phone or tablet.
  const openBtn = document.getElementById('open-search-btn');
  if (openBtn) openBtn.addEventListener('click', openGlobalSearchModal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeSearch();
  });

  input.addEventListener('input', () => {
    renderGlobalSearchResults(input.value);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const firstItem = document.querySelector('#global-search-results .search-result-item');
      if (firstItem) firstItem.click();
    }
  });
}

function openGlobalSearchModal() {
  const modal = document.getElementById('global-search-modal');
  const input = document.getElementById('global-search-input');
  if (!modal || !input) return;
  modal.classList.remove('hidden');
  input.value = '';
  renderGlobalSearchResults('');
  setTimeout(() => input.focus(), 30);
}

function renderGlobalSearchResults(rawQuery) {
  const container = document.getElementById('global-search-results');
  if (!container) return;
  container.innerHTML = '';

  const q = (rawQuery || '').trim().toLowerCase();
  const matches = [];

  state.flows.forEach(flow => {
    const computed = computeSprintsAndMembership(flow);
    (flow.notes || []).forEach(note => {
      const tags = getNoteTags(note);
      const hay = `${note.title || ''} ${note.content || ''} ${tags.map(t => '#' + t).join(' ')} ${note.priority || ''}`.toLowerCase();
      if (!q || hay.includes(q)) {
        const placement = getNoteCurrentPlacement(note, computed);
        let placementLabel = 'Backlog';
        if (placement === 'archive') placementLabel = 'Archive';
        else if (placement.startsWith('sprint-')) {
          const sp = computed.sprints.find(s => `sprint-${s.id}` === placement);
          placementLabel = sp ? `Sprint: ${sp.name}` : 'Sprint';
        }
        matches.push({ flow, note, placement, placementLabel, tags });
      }
    });
  });

  if (matches.length === 0) {
    container.innerHTML = '<div style="padding: 16px; text-align: center; color: var(--text-muted); font-size: 13px;">No matching notes found across your Flows.</div>';
    return;
  }

  matches.slice(0, 40).forEach(({ flow, note, placement, placementLabel, tags }) => {
    const item = document.createElement('div');
    item.className = 'search-result-item';

    const top = document.createElement('div');
    top.className = 'search-result-top';

    const titleSpan = document.createElement('span');
    titleSpan.className = 'search-result-title';
    titleSpan.textContent = note.title || 'Untitled';
    top.appendChild(titleSpan);

    const pathSpan = document.createElement('span');
    pathSpan.className = 'search-result-path';
    pathSpan.textContent = `${flow.name} • ${placementLabel} • ${note.status}`;
    top.appendChild(pathSpan);

    item.appendChild(top);

    const snippet = document.createElement('div');
    snippet.className = 'search-result-snippet';
    const textSnippet = (note.content || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    snippet.textContent = textSnippet || (note.activeTab === 'sketch' ? '[Vector Sketch]' : 'Empty note');
    item.appendChild(snippet);

    item.addEventListener('click', () => {
      document.getElementById('global-search-modal').classList.add('hidden');
      jumpToNoteFromSearch(flow.id, note.id, placement);
    });

    container.appendChild(item);
  });
}

// --- Wiki links & backlinks ---
function wikiTargetsOf(note) {
  const out = new Set();
  const re = /\[\[([^\]\n]{1,120})\]\]/g;
  let m;
  const text = String(note.content || '');
  while ((m = re.exec(text)) !== null) out.add(m[1].trim().toLowerCase());
  return out;
}

function findBacklinks(note) {
  const title = String(note.title || '').trim().toLowerCase();
  if (!title) return [];
  const flow = getActiveFlow();
  return flow.notes.filter(n => n.id !== note.id && wikiTargetsOf(n).has(title));
}

function jumpToNote(flowId, noteId) {
  const flow = state.flows.find(f => f.id === flowId);
  if (!flow) return;
  const note = flow.notes.find(n => n.id === noteId);
  if (!note) return;
  const editorModal = document.getElementById('note-editor-modal');
  if (editorModal && !editorModal.classList.contains('hidden')) closeNoteEditorModal();
  state.activeFlowId = flowId;
  const placement = getNoteCurrentPlacement(note, computeSprintsAndMembership(flow));
  jumpToNoteFromSearch(flowId, noteId, placement);
}

function openWikiLink(rawTitle) {
  const title = String(rawTitle || '').trim();
  if (!title) return;
  const lower = title.toLowerCase();
  const active = getActiveFlow();
  const ordered = [active, ...state.flows.filter(f => f.id !== active.id)];
  for (const flow of ordered) {
    const hit = flow.notes.find(n => String(n.title || '').trim().toLowerCase() === lower);
    if (hit) {
      jumpToNote(flow.id, hit.id);
      return;
    }
  }
  if (confirm(`No note titled "${title}" yet. Create it?`)) {
    const editorModal = document.getElementById('note-editor-modal');
    if (editorModal && !editorModal.classList.contains('hidden')) closeNoteEditorModal();
    const created = addNoteProgrammatically({ title, contentType: 'markdown' });
    if (created) jumpToNote(active.id, created.id);
  }
}

function initWikiLinks() {
  document.addEventListener('click', (e) => {
    const link = e.target.closest && e.target.closest('.wiki-link');
    if (!link) return;
    e.preventDefault();
    e.stopPropagation();
    openWikiLink(link.dataset.wiki);
  }, true);
}

// Builds a note with the same defaults as the "+" button, without placement side effects.
function addNoteProgrammatically({ title = 'New Note', content = '', contentType = 'text', attachments = [] } = {}) {
  const flow = getActiveFlow();
  const rect = canvasContainer.getBoundingClientRect();
  const x = Math.round(((rect.width || window.innerWidth) / 2 - state.panX) / state.zoom) - 150;
  const y = Math.round(((rect.height || window.innerHeight) / 2 - state.panY) / state.zoom) - 170;
  const note = normalizeNote({
    id: genId('note'),
    title,
    content,
    contentType,
    mdViewMode: contentType === 'markdown' ? 'preview' : 'edit',
    bgColor: STICKY_COLORS[1].bg,
    status: 'open',
    attachments,
    x,
    y
  });
  flow.notes.push(note);
  saveToLocalStorage(true);
  if (state.currentView === 'canvas') renderCanvas();
  else renderKanban();
  return note;
}

function renderApp() {
  populateFlowSelector();
  renderSidebarFlows();
  updateViewVisibility();
  if (state.currentView === 'canvas') renderCanvas();
  else renderKanban();
  updateHistoryButtons();
}

function openAttachmentViewer(att) {
  if (!att || !SAFE_IMAGE_DATA_URL_RE.test(att.dataUrl || '')) return;
  const overlay = document.createElement('div');
  overlay.className = 'attachment-viewer';
  overlay.setAttribute('role', 'dialog');
  const img = document.createElement('img');
  img.src = att.dataUrl;
  img.alt = att.name || 'Attachment';
  overlay.appendChild(img);
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey, true);
  };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  overlay.addEventListener('click', close);
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(overlay);
}

function jumpToNoteFromSearch(flowId, noteId, placement) {
  state.activeFlowId = flowId;
  // Reset restrictive filters so target note is guaranteed visible
  state.canvasPriorityFilter = 'all';
  state.canvasTagFilter = 'all';
  state.canvasGroupFilter = 'all';
  state.canvasStatusFilter = 'all';
  state.kanbanPriorityFilter = 'all';
  state.kanbanTagFilter = 'all';

  if (state.currentView === 'canvas') {
    if (placement === 'archive') state.canvasSubView = 'archive';
    else if (placement === 'backlog') state.canvasSubView = 'backlog';
    else state.canvasSubView = 'sprints';

    const flow = getActiveFlow();
    const note = flow.notes.find(n => n.id === noteId);
    if (note) {
      const rect = canvasContainer.getBoundingClientRect();
      state.zoom = 1;
      state.panX = Math.round(rect.width / 2 - (note.x + (note.width || 300) / 2));
      state.panY = Math.round(rect.height / 2 - (note.y + (note.height || 260) / 2));
    }
    saveToLocalStorage();
    renderApp();
    setTimeout(() => {
      const cardEl = document.querySelector(`.note-node[data-id="${noteId}"]`);
      if (cardEl) {
        cardEl.classList.add('search-pulse');
        setTimeout(() => cardEl.classList.remove('search-pulse'), 1800);
      }
    }, 60);
  } else {
    state.kanbanActiveView = placement || 'backlog';
    saveToLocalStorage();
    renderApp();
    setTimeout(() => {
      const cardEl = document.querySelector(`.kanban-card[data-id="${noteId}"]`);
      if (cardEl) {
        cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        cardEl.classList.add('search-pulse');
        setTimeout(() => cardEl.classList.remove('search-pulse'), 1800);
      }
    }, 60);
  }
}

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openGlobalSearchModal();
    return;
  }
  if (e.key === 'Escape') {
    closeNoteEditorModal();
    const sprintModal = document.getElementById('create-sprint-modal');
    if (sprintModal && !sprintModal.classList.contains('hidden')) {
      editingSprintId = null;
      sprintModal.classList.add('hidden');
    }
    const searchModal = document.getElementById('global-search-modal');
    if (searchModal && !searchModal.classList.contains('hidden')) {
      searchModal.classList.add('hidden');
    }
    const connModal = document.getElementById('connection-edit-modal');
    if (connModal && !connModal.classList.contains('hidden')) {
      connModal.classList.add('hidden');
    }
  }
});
