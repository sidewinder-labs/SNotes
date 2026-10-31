import re

with open('app.js', 'r') as f:
    content = f.read()

# The start string
start_str = "  // Header\n  const header = document.createElement('header');"
# The end string
end_str = "  header.addEventListener('mousedown', (e) => {"

start_idx = content.find(start_str)
end_idx = content.find(end_str)

if start_idx == -1 or end_idx == -1:
    print("Could not find blocks")
    exit(1)

extracted_code = content[start_idx:end_idx]

# Replace the block
new_call = "  const { header } = buildNoteEditorBody(note, div, false);\n\n"
content = content[:start_idx] + new_call + content[end_idx:]

new_function = f"""
function buildNoteEditorBody(note, div, isModal = false) {{
{extracted_code}

  if (isModal) {{
    dragHandle.style.display = 'none';
  }} else {{
    const fsBtn = document.createElement('button');
    fsBtn.className = 'tool-btn fullscreen-note-btn';
    fsBtn.title = 'Fullscreen';
    fsBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <polyline points="15 3 21 3 21 9"></polyline>
      <polyline points="9 21 3 21 3 15"></polyline>
      <line x1="21" y1="3" x2="14" y2="10"></line>
      <line x1="3" y1="21" x2="10" y2="14"></line>
    </svg>`;
    fsBtn.addEventListener('click', (e) => {{
      e.stopPropagation();
      openNoteEditorModal([note.id]);
    }});
    controls.appendChild(fsBtn);
  }}

  if (isModal && note.activeTab === 'text') {{
    setTimeout(() => textarea.focus(), 50);
  }}

  return {{ header, canvasEl }};
}}

// --- Note Editor Modal (Fullscreen/Split Screen) ---
function openNoteEditorModal(noteIds) {{
  const modal = document.getElementById('note-editor-modal');
  const grid = document.getElementById('note-editor-grid');
  grid.innerHTML = '';
  
  const flow = getActiveFlow();
  
  noteIds.forEach(id => {{
    const note = flow.notes.find(n => n.id === id);
    if (!note) return;
    
    const pane = document.createElement('div');
    pane.className = 'note-editor-pane';
    pane.style.borderLeft = `4px solid ${{note.bgColor.replace('0.6', '0.9')}}`;
    
    const {{ canvasEl }} = buildNoteEditorBody(note, pane, true);
    
    // For sketch init
    setTimeout(() => {{
       initVectorCanvas(note, pane);
       resizeCanvasBacking(canvasEl);
       redrawVectorCanvas(canvasEl, note.drawing.strokes);
    }}, 50);
    
    grid.appendChild(pane);
  }});
  
  modal.classList.remove('hidden');
}}

document.getElementById('close-editor-modal-btn').addEventListener('click', () => {{
  document.getElementById('note-editor-modal').classList.add('hidden');
  saveToLocalStorage();
  renderCanvas();
  renderKanban();
}});
"""

with open('app.js', 'w') as f:
    f.write(content + "\n" + new_function)

print("Refactoring done.")
