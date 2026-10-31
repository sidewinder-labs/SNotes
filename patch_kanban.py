with open('app.js', 'r') as f:
    content = f.read()

# Add editBtn to createKanbanCardDOM
edit_btn_code = """
  const editBtn = document.createElement('button');
  editBtn.className = 'tool-btn edit-note-btn';
  editBtn.title = 'Edit Note';
  editBtn.style.padding = '2px';
  editBtn.innerHTML = `
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M12 20h9"></path>
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
    </svg>
  `;
  editBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openNoteEditorModal([note.id]);
  });
  header.appendChild(editBtn);
"""

# Insert before delBtn
del_btn_str = "  const delBtn = document.createElement('button');"
if del_btn_str in content:
    content = content.replace(del_btn_str, edit_btn_code + "\n" + del_btn_str)

# Add setupSelectionActions edit side btn
setup_actions_str = "function setupSelectionActions() {\n  const clearBtn = document.getElementById('action-clear-select-btn');\n  const createBtn = document.getElementById('action-create-sprint-btn');\n  const addSelect = document.getElementById('action-add-sprint');"
setup_actions_repl = setup_actions_str + """
  const editSideBtn = document.getElementById('action-edit-side-btn');
  if (editSideBtn) {
    editSideBtn.onclick = () => {
      if (selectedNoteIds.size === 2) {
        openNoteEditorModal(Array.from(selectedNoteIds));
      }
    };
  }
"""
if setup_actions_str in content:
    content = content.replace(setup_actions_str, setup_actions_repl)

# Add updateFloatingSelectBar edit side btn
update_bar_str = "    createBtn.style.pointerEvents = selectedNoteIds.size < 2 ? 'none' : 'auto';"
update_bar_repl = update_bar_str + """
    
    const editSideBtn = document.getElementById('action-edit-side-btn');
    if (editSideBtn) {
      if (selectedNoteIds.size === 2) {
        editSideBtn.classList.remove('hidden');
      } else {
        editSideBtn.classList.add('hidden');
      }
    }
"""
if update_bar_str in content:
    content = content.replace(update_bar_str, update_bar_repl)

with open('app.js', 'w') as f:
    f.write(content)

print("Kanban patch applied.")
