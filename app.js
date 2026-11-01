/**
 * FlowNotes - Application Controller
 * Handles state management, zoom/pan canvas, n8n-style node connections,
 * vector sketching, HTML5 drag-and-drop Kanban columns,
 * graph-based sprint propagation, backlog/archive separation, and filters.
 */

// --- Default State ---
const DEFAULT_FLOW_ID = 'default-flow';
const CANVAS_WIDTH_VIRTUAL = 300;
const CANVAS_HEIGHT_VIRTUAL = 200;

let state = {
  flows: [
    {
      id: DEFAULT_FLOW_ID,
      name: 'Sprint Workspace',
      notes: [
        {
          id: 'note-1',
          title: 'Design Wireframes',
          content: 'Sketch layout ideas for Canvas and Kanban views.\nEnsure beautiful glassmorphic aesthetics!',
          bgColor: 'hsla(270, 65%, 25%, 0.6)',
          fontColor: '#f0f6fc',
          fontSize: '14px',
          status: 'completed',
          x: 100,
          y: 200,
          drawing: { strokes: [] },
          activeTab: 'text'
        },
        {
          id: 'note-2',
          title: 'Implement Canvas Mode',
          content: 'Develop infinite grid panning, zooming, and card coordinates.\nAdd SVG connection layers.',
          bgColor: 'hsla(210, 70%, 25%, 0.6)',
          fontColor: '#f0f6fc',
          fontSize: '14px',
          status: 'in-progress',
          x: 480,
          y: 80,
          drawing: { strokes: [] },
          activeTab: 'text'
        },
        {
          id: 'note-3',
          title: 'Implement Kanban Mode',
          content: 'Build columns for Open, In Progress, and Completed.\nSync card drag and drop with Canvas.',
          bgColor: 'hsla(25, 75%, 25%, 0.6)',
          fontColor: '#e2e8f0',
          fontSize: '14px',
          status: 'open',
          x: 480,
          y: 350,
          drawing: { strokes: [] },
          activeTab: 'text'
        },
        {
          id: 'note-4',
          title: 'Review and Polish App',
          content: 'Verify localstorage persistence.\nAdd subtle animations and glowing states.',
          bgColor: 'hsla(140, 60%, 22%, 0.6)',
          fontColor: '#f0f6fc',
          fontSize: '14px',
          status: 'open',
          x: 850,
          y: 220,
          drawing: { strokes: [] },
          activeTab: 'text'
        },
        {
          id: 'note-5',
          title: 'Backlog Item A',
          content: 'This task is isolated. It resides in the Backlog.',
          bgColor: 'hsla(220, 15%, 15%, 0.6)',
          fontColor: '#f0f6fc',
          fontSize: '14px',
          status: 'open',
          x: 100,
          y: 500,
          drawing: { strokes: [] },
          activeTab: 'text'
        }
      ],
      connections: [
        { id: 'conn-1', from: 'note-1', to: 'note-2' },
        { id: 'conn-2', from: 'note-1', to: 'note-3' },
        { id: 'conn-3', from: 'note-2', to: 'note-4' },
        { id: 'conn-4', from: 'note-3', to: 'note-4' }
      ],
      sprints: [
        {
          id: 'sprint-demo-1',
          name: 'Core Implementation',
          category: 'Engineering',
          explicitNoteIds: ['note-2', 'note-3']
        }
      ]
    }
  ],
  activeFlowId: DEFAULT_FLOW_ID,
  currentView: 'canvas',
  canvasSubView: 'sprints',
  canvasGroupFilter: 'all',
  canvasStatusFilter: 'all',
  kanbanActiveView: 'sprint-sprint-demo-1',
  panX: window.innerWidth / 2 - 450,
  panY: window.innerHeight / 2 - 250,
  zoom: 1.0,
  sidebarOpen: false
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

// Drawing context options
const BRUSH_COLORS = ['#f0f6fc', '#58a6ff', '#3fb950', '#d29922', '#f85149', '#c9d1d9'];
const BRUSH_SIZES = [2, 4, 8, 12];

// Active dragging states
let dragNode = null;
let dragNodeOffset = { x: 0, y: 0 };
let isPanning = false;
let panStart = { x: 0, y: 0 };
let panOffset = { x: 0, y: 0 };

// Active connection drawing states
let activePortSrc = null;
let currentDraftConnection = null;

// Kanban Task Selection state
let selectedNoteIds = new Set();

// Sprint modal editing state (null = creating new sprint, string = editing existing sprint id)
let editingSprintId = null;

// --- Persistence ---
let saveTimeout = null;

function flushToLocalStorage() {
  if (saveTimeout) {
    clearTimeout(saveTimeout);
    saveTimeout = null;
  }
  try {
    localStorage.setItem('flow_notes_state', JSON.stringify({
      flows: state.flows,
      activeFlowId: state.activeFlowId,
      currentView: state.currentView,
      canvasSubView: state.canvasSubView,
      canvasGroupFilter: state.canvasGroupFilter,
      canvasStatusFilter: state.canvasStatusFilter,
      kanbanActiveView: state.kanbanActiveView,
      panX: state.panX,
      panY: state.panY,
      zoom: state.zoom,
      sidebarOpen: state.sidebarOpen
    }));
  } catch (err) {
    console.error('Failed to save state to localStorage (quota exceeded or blocked):', err);
  }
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

function loadFromLocalStorage() {
  const saved = localStorage.getItem('flow_notes_state');
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed.flows) && parsed.flows.length > 0) {
        state.flows = parsed.flows;
      }
      state.activeFlowId = parsed.activeFlowId || state.activeFlowId;
      state.currentView = parsed.currentView || state.currentView;
      state.canvasSubView = parsed.canvasSubView || 'sprints';
      state.canvasGroupFilter = parsed.canvasGroupFilter || 'all';
      state.canvasStatusFilter = parsed.canvasStatusFilter || 'all';
      state.kanbanActiveView = parsed.kanbanActiveView || 'sprint-sprint-demo-1';
      state.panX = parsed.panX !== undefined ? parsed.panX : state.panX;
      state.panY = parsed.panY !== undefined ? parsed.panY : state.panY;
      state.zoom = parsed.zoom !== undefined ? parsed.zoom : state.zoom;
      state.sidebarOpen = parsed.sidebarOpen !== undefined ? parsed.sidebarOpen : state.sidebarOpen;
    } catch (e) {
      console.error('Failed to parse localStorage state:', e);
    }
  }
}

// Getters for currently active flow
function getActiveFlow() {
  return state.flows.find(f => f.id === state.activeFlowId) || state.flows[0];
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
document.addEventListener('DOMContentLoaded', () => {
  loadFromLocalStorage();
  initViewToggle();
  initSidebar();
  initCanvasListeners();
  initGlobalListeners();
  initKanbanStaticListeners();
  setupCanvasFilters();
  setupSelectionActions();
  populateFlowSelector();
  updateViewVisibility();
  
  if (state.currentView === 'canvas') {
    renderCanvas();
  } else {
    renderKanban();
  }
  
  window.addEventListener('resize', () => {
    if (state.currentView === 'canvas') {
      updateCanvasTransform();
    }
  });
});

// --- View Swapping ---
function initViewToggle() {
  const canvasBtn = document.getElementById('canvas-view-btn');
  const kanbanBtn = document.getElementById('kanban-view-btn');
  
  canvasBtn.addEventListener('click', () => switchView('canvas'));
  kanbanBtn.addEventListener('click', () => switchView('kanban'));
  
  document.getElementById('add-note-btn').addEventListener('click', () => {
    createNewNote();
  });
}

function switchView(viewName) {
  state.currentView = viewName;
  
  // Clear any active selections when view swaps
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
        id: 'flow-' + Date.now(),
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
      
      // Reset active views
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
  if (importBtn && importInput) {
    importBtn.addEventListener('click', () => importInput.click());
    importInput.addEventListener('change', importWorkspaceJSON);
  }
  
  updateSidebarUI();
}

function exportWorkspaceJSON() {
  flushToLocalStorage();
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    flows: state.flows,
    activeFlowId: state.activeFlowId
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateStr = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `snotes-backup-${dateStr}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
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
      if (confirm(`Import ${importedFlows.length} flow(s)? This will replace your current workspace.`)) {
        state.flows = importedFlows;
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
      item.appendChild(delBtn);
    }
    
    flowList.appendChild(item);
  });
}

// --- Canvas Controls & Navigation ---
function updateCanvasTransform() {
  canvasContent.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
  canvasGrid.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
}

function initCanvasListeners() {
  canvasContainer.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const isHeader = e.target.closest('.note-header') || e.target.closest('.drag-handle');
    const isPort = e.target.closest('.port');
    const isControl = e.target.closest('button') || e.target.closest('select') || e.target.closest('input') || e.target.closest('textarea') || e.target.closest('.color-picker-popover') || e.target.closest('.sketch-canvas');
    
    if (!isHeader && !isPort && !isControl) {
      isPanning = true;
      canvasContainer.style.cursor = 'grabbing';
      panStart.x = e.clientX;
      panStart.y = e.clientY;
      panOffset.x = state.panX;
      panOffset.y = state.panY;
    }
  });
  
  canvasContainer.addEventListener('wheel', (e) => {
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

  // noteId -> Set of sprintId
  const noteSprints = {};
  flow.notes.forEach(note => {
    noteSprints[note.id] = new Set();
  });
  
  // Clone user-defined sprints and prune any stale note IDs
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
        // Sort component IDs deterministically so auto-sprint IDs stay stable
        comp.sort();
        components.push(comp);
      }
    }
  });
  
  // --- 2. Merge/Create Implicit Sprints ---
  components.forEach(comp => {
    // Check if component notes overlap with any explicit sprint
    const overlappingSprints = sprints.filter(s => 
      comp.some(noteId => s.explicitNoteIds.includes(noteId))
    );
    
    if (overlappingSprints.length === 0) {
      // Create auto-generated flow sprint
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
      
      // Downstream propagation (always active)
      (downstreamAdjacency[curr] || []).forEach(child => {
        if (!visited.has(child)) {
          visited.add(child);
          queue.push(child);
        }
      });
      
      // Upstream propagation (blocks at boundary root nodes of OTHER sprints)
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

// --- Dynamic CRUD for notes ---
function createNewNote(status = 'open') {
  const flow = getActiveFlow();
  const computed = computeSprintsAndMembership(flow);
  
  const rect = canvasContainer.getBoundingClientRect();
  const centerX = (rect.width || window.innerWidth) / 2;
  const centerY = (rect.height || window.innerHeight) / 2;
  
  // Offset slightly if another note is already at the exact center
  const baseCanvasX = Math.round((centerX - state.panX) / state.zoom) - 140;
  const baseCanvasY = Math.round((centerY - state.panY) / state.zoom) - 160;
  const overlapCount = flow.notes.filter(n => Math.abs(n.x - baseCanvasX) < 40 && Math.abs(n.y - baseCanvasY) < 40).length;
  const canvasX = baseCanvasX + (overlapCount * 20);
  const canvasY = baseCanvasY + (overlapCount * 20);
  
  const id = 'note-' + Date.now();
  const colors = ['hsla(210, 70%, 25%, 0.6)', 'hsla(270, 65%, 25%, 0.6)', 'hsla(25, 75%, 25%, 0.6)', 'hsla(140, 60%, 22%, 0.6)'];
  const randomColor = colors[Math.floor(Math.random() * colors.length)];
  
  const newNote = {
    id: id,
    title: 'New Note',
    content: '',
    bgColor: randomColor,
    fontColor: '#f0f6fc',
    fontSize: '14px',
    status: status,
    x: canvasX,
    y: canvasY,
    drawing: { strokes: [] },
    activeTab: 'text'
  };
  
  flow.notes.push(newNote);
  
  // Assign sprint or switch subview so the newly created note is immediately visible
  if (state.currentView === 'kanban') {
    if (state.kanbanActiveView.startsWith('sprint-')) {
      const sprintId = state.kanbanActiveView.replace('sprint-', '');
      const manualSprint = flow.sprints.find(s => s.id === sprintId);
      if (manualSprint) {
        if (!manualSprint.explicitNoteIds) manualSprint.explicitNoteIds = [];
        manualSprint.explicitNoteIds.push(id);
      } else {
        // Viewing an auto-sprint in Kanban: promote it to a manual sprint or add note to backlog
        const autoSprint = computed.sprints.find(s => s.id === sprintId && s.isAuto);
        if (autoSprint) {
          const promoted = {
            id: 'sprint-' + Date.now(),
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
      // Find a matching manual sprint in the current filter, or switch to Backlog so note doesn't vanish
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
        // No active manual sprint available: switch to Backlog subview so user sees their new note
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

function deleteNote(id) {
  const flow = getActiveFlow();
  flow.notes = flow.notes.filter(n => n.id !== id);
  flow.connections = flow.connections.filter(c => c.from !== id && c.to !== id);
  
  // Remove from explicit sprints list
  if (flow.sprints) {
    flow.sprints.forEach(s => {
      if (s.explicitNoteIds) {
        s.explicitNoteIds = s.explicitNoteIds.filter(nid => nid !== id);
      }
    });
  }
  
  selectedNoteIds.delete(id);
  
  saveToLocalStorage();
  
  if (state.currentView === 'canvas') {
    renderCanvas();
  } else {
    renderKanban();
  }
}

// --- Connections Rendering (Bézier Curves) ---
function renderConnections() {
  const flow = getActiveFlow();
  
  const paths = connectionsSvg.querySelectorAll('path:not([id]):not(.active-drag)');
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
        
        path.addEventListener('click', () => {
          if (confirm('Delete this connection link?')) {
            flow.connections = flow.connections.filter(c => c.id !== conn.id);
            saveToLocalStorage();
            renderCanvas();
          }
        });
        
        connectionsSvg.appendChild(path);
      }
    }
  });
}

function getPortCanvasCoords(portElement) {
  const node = portElement.closest('.note-node');
  const noteId = node.dataset.id;
  const flow = getActiveFlow();
  const note = flow.notes.find(n => n.id === noteId);
  
  const isInput = portElement.classList.contains('port-input');
  const portX = note.x + (isInput ? 0 : 280);
  const portY = note.y + 160;
  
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
  
  // Clean nodes from DOM
  const existingNotes = canvasContent.querySelectorAll('.note-node');
  existingNotes.forEach(n => n.remove());
  
  updateCanvasTransform();
  
  // Filter notes based on canvas view filters
  let notesToRender = [];
  if (state.canvasSubView === 'backlog') {
    notesToRender = computed.backlogNotes;
  } else if (state.canvasSubView === 'archive') {
    const archivedNoteIds = new Set(computed.archivedNotes.map(n => n.id));
    computed.archivedSprints.forEach(s => s.noteIds.forEach(id => archivedNoteIds.add(id)));
    notesToRender = flow.notes.filter(n => archivedNoteIds.has(n.id));
  } else {
    // Sprints Sub-View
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
  
  window.visibleNoteIdsOnCanvas = new Set(notesToRender.map(n => n.id));
  
  notesToRender.forEach(note => {
    const nodeEl = createNoteDOMNode(note);
    canvasContent.appendChild(nodeEl);
    initVectorCanvas(note, nodeEl);
  });
  
  renderConnections();
  updateCanvasFiltersUI(computed);
}

function createNoteDOMNode(note) {
  const div = document.createElement('div');
  div.className = `note-node status-${note.status}`;
  div.dataset.id = note.id;
  div.style.left = `${note.x}px`;
  div.style.top = `${note.y}px`;
  div.style.borderLeftColor = note.bgColor.replace('0.6', '0.9');
  
  // Ports allow connecting notes in Sprints and Backlog views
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
  
  const { header } = buildNoteEditorBody(note, div, false);

  header.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (e.target.closest('button') || e.target.closest('select') || e.target.closest('input')) return;
    e.preventDefault();
    
    dragNode = note;
    dragNodeOffset.x = e.clientX - note.x * state.zoom;
    dragNodeOffset.y = e.clientY - note.y * state.zoom;
    div.style.zIndex = 1000;
  });
  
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
    dot.style.background = c;
    dot.style.borderRadius = '2px';
    dot.addEventListener('click', () => {
      note.fontColor = c;
      const textarea = cardEl.querySelector('.note-textarea');
      if (textarea) textarea.style.color = c;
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

// --- Vector Drawings (HiDPI & Downsampled) ---
function resizeCanvasBacking(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const cssWidth = canvas.clientWidth || 280;
  const cssHeight = canvas.clientHeight || 200;
  canvas.width = Math.max(1, Math.round(cssWidth * dpr));
  canvas.height = Math.max(1, Math.round(cssHeight * dpr));
}

function redrawVectorCanvas(canvas, strokes) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  
  const scaleX = canvas.width / CANVAS_WIDTH_VIRTUAL;
  const scaleY = canvas.height / CANVAS_HEIGHT_VIRTUAL;
  
  strokes.forEach(stroke => {
    if (!stroke.points || stroke.points.length < 1) return;
    
    ctx.beginPath();
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width * scaleX;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    
    const p0 = stroke.points[0];
    ctx.moveTo(p0.x * scaleX, p0.y * scaleY);
    
    if (stroke.points.length === 1) {
      ctx.lineTo(p0.x * scaleX + 0.1, p0.y * scaleY + 0.1);
    } else {
      for (let i = 1; i < stroke.points.length; i++) {
        const p = stroke.points[i];
        ctx.lineTo(p.x * scaleX, p.y * scaleY);
      }
    }
    ctx.stroke();
  });
}

function initVectorCanvas(note, cardEl) {
  const canvas = cardEl.querySelector('.sketch-canvas');
  if (!canvas) return;
  
  let drawingStroke = null;
  
  if (note.activeTab === 'sketch') {
    resizeCanvasBacking(canvas);
    redrawVectorCanvas(canvas, note.drawing.strokes);
  }
  
  canvas.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    canvas.setPointerCapture(e.pointerId);
    cardEl.classList.add('drawing-active');
    
    if (canvas.width <= 1 || canvas.height <= 1) {
      resizeCanvasBacking(canvas);
    }

    const rect = canvas.getBoundingClientRect();
    const scaleX = CANVAS_WIDTH_VIRTUAL / (rect.width || 1);
    const scaleY = CANVAS_HEIGHT_VIRTUAL / (rect.height || 1);
    
    const ptX = Math.round((e.clientX - rect.left) * scaleX * 10) / 10;
    const ptY = Math.round((e.clientY - rect.top) * scaleY * 10) / 10;
    
    drawingStroke = {
      color: note.brushColor || '#f0f6fc',
      width: note.brushSize || 2,
      points: [{ x: ptX, y: ptY }]
    };
    
    note.drawing.strokes.push(drawingStroke);
    redrawVectorCanvas(canvas, note.drawing.strokes);
  });
  
  canvas.addEventListener('pointermove', (e) => {
    if (!drawingStroke) return;
    e.stopPropagation();
    
    const rect = canvas.getBoundingClientRect();
    const scaleX = CANVAS_WIDTH_VIRTUAL / (rect.width || 1);
    const scaleY = CANVAS_HEIGHT_VIRTUAL / (rect.height || 1);
    
    const ptX = Math.round((e.clientX - rect.left) * scaleX * 10) / 10;
    const ptY = Math.round((e.clientY - rect.top) * scaleY * 10) / 10;
    
    // Downsample points that are closer than 1.5 virtual units to prevent localStorage bloat
    const lastPt = drawingStroke.points[drawingStroke.points.length - 1];
    const distSq = (ptX - lastPt.x) ** 2 + (ptY - lastPt.y) ** 2;
    if (distSq < 2.25) return;

    drawingStroke.points.push({ x: ptX, y: ptY });
    redrawVectorCanvas(canvas, note.drawing.strokes);
  });
  
  const stopDrawing = (e) => {
    if (drawingStroke) {
      e.stopPropagation();
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
      cardEl.classList.remove('drawing-active');
      drawingStroke = null;
      saveToLocalStorage();
    }
  };
  
  canvas.addEventListener('pointerup', stopDrawing);
  canvas.addEventListener('pointercancel', stopDrawing);
}

// --- Connections and Interactions ---
function initGlobalListeners() {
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
    if (isPanning) {
      const dx = e.clientX - panStart.x;
      const dy = e.clientY - panStart.y;
      state.panX = panOffset.x + dx;
      state.panY = panOffset.y + dy;
      updateCanvasTransform();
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
      renderConnections();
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
            id: 'conn-' + Date.now(),
            from: srcNodeId,
            to: destNodeId
          });
          // If connected inside Backlog, switch to Sprints view so the newly formed Flow Sprint is shown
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
      renderCanvas(); // Forces refresh of computed sprints & connections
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
    
    // Populate Group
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
    
    // Restore status selection
    const statusSelect = document.getElementById('filter-status-select');
    statusSelect.value = state.canvasStatusFilter;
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
  
  // Validate that state.kanbanActiveView still exists in current computed options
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
  
  // Show/hide Sprint edit/delete buttons for manual sprints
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

// --- Kanban Mode Rendering ---
function renderKanban() {
  const flow = getActiveFlow();
  const computed = computeSprintsAndMembership(flow);
  
  updateKanbanSprintDropdown(computed);
  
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
      const card = createKanbanCardDOM(note);
      listEl.appendChild(card);
    });
  });
  
  updateFloatingSelectBar();
}

function createKanbanCardDOM(note) {
  const card = document.createElement('div');
  card.className = 'kanban-card';
  card.draggable = true;
  card.dataset.id = note.id;
  card.style.borderLeft = `4px solid ${note.bgColor.replace('0.6', '0.9')}`;
  
  // Drag events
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
    if (confirm('Delete this card?')) {
      deleteNote(note.id);
    }
  });
  headerControls.appendChild(delBtn);

  header.appendChild(headerControls);
  card.appendChild(header);
  
  // Preview
  if (note.activeTab === 'sketch' && note.drawing.strokes.length > 0) {
    const previewCanvas = document.createElement('canvas');
    previewCanvas.className = 'kanban-sketch-preview';
    card.appendChild(previewCanvas);
    
    setTimeout(() => {
      resizeCanvasBacking(previewCanvas);
      redrawVectorCanvas(previewCanvas, note.drawing.strokes);
    }, 10);
  } else if (note.content) {
    const preview = document.createElement('p');
    preview.className = 'kanban-card-preview';
    preview.textContent = note.content;
    card.appendChild(preview);
  } else {
    const preview = document.createElement('p');
    preview.className = 'kanban-card-preview';
    preview.style.fontStyle = 'italic';
    preview.style.color = 'var(--text-muted)';
    preview.textContent = 'Empty card';
    card.appendChild(preview);
  }
  
  // Footer
  const footer = document.createElement('div');
  footer.className = 'kanban-card-footer';
  
  const badge = document.createElement('span');
  badge.className = `status-badge ${note.status}`;
  badge.textContent = note.status.replace('-', ' ');
  footer.appendChild(badge);
  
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
      
      // Find the card that now follows the dropped card in the visible column
      const cardElements = Array.from(columnListEl.querySelectorAll('.kanban-card'));
      const droppedDomIndex = cardElements.findIndex(el => el.dataset.id === noteId);
      const nextCardEl = droppedDomIndex !== -1 ? cardElements[droppedDomIndex + 1] : null;
      const nextNoteId = nextCardEl ? nextCardEl.dataset.id : null;
      
      // Remove note from current position in flow.notes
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
  
  // Cancel selection
  clearBtn.onclick = () => {
    selectedNoteIds.clear();
    document.querySelectorAll('.card-select-checkbox').forEach(cb => cb.checked = false);
    updateFloatingSelectBar();
  };
  
  // Add to existing sprint
  addSelect.onchange = (e) => {
    const sprintId = e.target.value;
    const flow = getActiveFlow();
    const sprint = flow.sprints.find(s => s.id === sprintId);
    
    if (sprint) {
      if (!sprint.explicitNoteIds) sprint.explicitNoteIds = [];
      
      selectedNoteIds.forEach(nid => {
        if (!sprint.explicitNoteIds.includes(nid)) {
          sprint.explicitNoteIds.push(nid);
        }
      });
      
      selectedNoteIds.clear();
      saveToLocalStorage();
      renderKanban();
    }
  };

  // Remove selected tasks from active manual sprint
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
  
  // Open Create Sprint Modal
  createBtn.onclick = () => {
    editingSprintId = null;
    document.getElementById('sprint-modal-title').textContent = 'Create New Sprint';
    document.getElementById('modal-sprint-name').value = '';
    document.getElementById('modal-sprint-group').value = '';
    document.getElementById('create-sprint-modal').classList.remove('hidden');
    document.getElementById('modal-sprint-name').focus();
  };
  
  // Modal Cancel
  document.getElementById('modal-cancel-btn').onclick = () => {
    editingSprintId = null;
    document.getElementById('create-sprint-modal').classList.add('hidden');
    document.getElementById('modal-sprint-name').value = '';
    document.getElementById('modal-sprint-group').value = '';
  };
  
  // Modal Submit (Create or Edit Sprint)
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
        id: 'sprint-' + Date.now(),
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
    
    // Allow creating a sprint with 1 or more selected tasks
    createBtn.disabled = false;
    createBtn.style.opacity = '1';
    createBtn.style.pointerEvents = 'auto';
    
    const editSideBtn = document.getElementById('action-edit-side-btn');
    if (editSideBtn) {
      editSideBtn.classList.toggle('hidden', selectedNoteIds.size !== 2);
    }

    const flow = getActiveFlow();
    const computed = computeSprintsAndMembership(flow);

    // Show "Remove from Sprint" if viewing a manual sprint and selected notes are explicitly in it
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
    
    // Populate dropdown with user-defined sprints
    addSelect.innerHTML = '<option value="" disabled selected>Add to existing sprint...</option>';
    computed.sprints.forEach(s => {
      if (s.status !== 'completed' && !s.isAuto) {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = `${s.name} (${s.category})`;
        addSelect.appendChild(opt);
      }
    });
  } else {
    bar.classList.add('hidden');
  }
}

function buildNoteEditorBody(note, div, isModal = false) {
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

  if (isModal) {
    dragHandle.style.display = 'none';
  } else {
    const fsBtn = document.createElement('button');
    fsBtn.className = 'tool-btn fullscreen-note-btn';
    fsBtn.title = 'Expand Note';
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
    if (confirm('Delete this sticky note card?')) {
      deleteNote(note.id);
      if (isModal) {
        document.getElementById('note-editor-modal').classList.add('hidden');
      }
    }
  });
  controls.appendChild(delBtn);
  
  header.appendChild(controls);
  div.appendChild(header);
  
  // Toolbar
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
  
  // Status Selector
  const statusSel = document.createElement('select');
  statusSel.className = 'status-select';
  statusSel.style.background = 'transparent';
  statusSel.style.border = 'none';
  statusSel.style.fontSize = '11px';
  statusSel.style.padding = '0';
  statusSel.style.color = 'var(--text-secondary)';
  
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
    opt.style.background = '#161b22';
    statusSel.appendChild(opt);
  });
  
  statusSel.addEventListener('change', (e) => {
    note.status = e.target.value;
    if (!isModal) {
      div.className = `note-node status-${note.status}`;
      div.style.borderLeftColor = note.bgColor.replace('0.6', '0.9');
    }
    saveToLocalStorage();
    
    if (!isModal && state.currentView === 'canvas') {
      setTimeout(() => renderCanvas(), 10);
    }
  });
  
  toolbar.appendChild(statusSel);
  div.appendChild(toolbar);
  
  // Note Body
  const body = document.createElement('div');
  body.className = 'note-body';
  
  const textWrapper = document.createElement('div');
  textWrapper.className = 'note-textarea-wrapper';
  if (note.activeTab !== 'text') textWrapper.style.display = 'none';
  
  const textarea = document.createElement('textarea');
  textarea.className = 'note-textarea';
  textarea.value = note.content;
  textarea.placeholder = 'Type details here...';
  textarea.style.color = note.fontColor || '#f0f6fc';
  textarea.style.fontSize = note.fontSize || '14px';
  textarea.addEventListener('input', (e) => {
    note.content = e.target.value;
    saveToLocalStorage();
  });
  textWrapper.appendChild(textarea);
  body.appendChild(textWrapper);
  
  const sketchWrapper = document.createElement('div');
  sketchWrapper.className = 'note-textarea-wrapper';
  if (note.activeTab !== 'sketch') sketchWrapper.style.display = 'none';
  
  const sketchToolbar = document.createElement('div');
  sketchToolbar.className = 'sketch-toolbar';
  
  const brushColorGrp = document.createElement('div');
  brushColorGrp.className = 'brush-color-picker';
  
  note.brushColor = note.brushColor || BRUSH_COLORS[0];
  note.brushSize = note.brushSize || BRUSH_SIZES[0];
  
  BRUSH_COLORS.forEach(c => {
    const dot = document.createElement('div');
    dot.className = `brush-color-btn ${note.brushColor === c ? 'active' : ''}`;
    dot.style.background = c;
    dot.addEventListener('click', () => {
      note.brushColor = c;
      brushColorGrp.querySelectorAll('.brush-color-btn').forEach(btn => btn.classList.remove('active'));
      dot.classList.add('active');
      saveToLocalStorage();
    });
    brushColorGrp.appendChild(dot);
  });
  sketchToolbar.appendChild(brushColorGrp);
  
  const sizeSelect = document.createElement('select');
  sizeSelect.style.fontSize = '10px';
  sizeSelect.style.padding = '2px';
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
  
  const clearBtn = document.createElement('button');
  clearBtn.className = 'tool-btn';
  clearBtn.title = 'Wipe drawing';
  clearBtn.style.marginLeft = 'auto';
  clearBtn.innerHTML = `
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
    </svg>
  `;
  sketchToolbar.appendChild(clearBtn);
  sketchWrapper.appendChild(sketchToolbar);
  
  const canvasContainerEl = document.createElement('div');
  canvasContainerEl.className = 'sketch-canvas-container';
  canvasContainerEl.style.top = '25px';
  canvasContainerEl.style.height = 'calc(100% - 25px)';
  
  const canvasEl = document.createElement('canvas');
  canvasEl.className = 'sketch-canvas';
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
      redrawVectorCanvas(canvasEl, note.drawing.strokes);
    }, 10);
  });
  
  clearBtn.addEventListener('click', () => {
    if (confirm('Clear sketch?')) {
      note.drawing.strokes = [];
      saveToLocalStorage();
      redrawVectorCanvas(canvasEl, []);
    }
  });

  if (isModal && note.activeTab === 'text') {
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
  
  noteIds.forEach(id => {
    const note = flow.notes.find(n => n.id === id);
    if (!note) return;
    
    const pane = document.createElement('div');
    pane.className = 'note-editor-pane';
    pane.style.borderLeft = `4px solid ${note.bgColor.replace('0.6', '0.9')}`;
    
    const { canvasEl } = buildNoteEditorBody(note, pane, true);
    
    setTimeout(() => {
      initVectorCanvas(note, pane);
      resizeCanvasBacking(canvasEl);
      redrawVectorCanvas(canvasEl, note.drawing.strokes);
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

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeNoteEditorModal();
    const sprintModal = document.getElementById('create-sprint-modal');
    if (sprintModal && !sprintModal.classList.contains('hidden')) {
      editingSprintId = null;
      sprintModal.classList.add('hidden');
    }
  }
});
