# Implementation Plan - FlowNotes Sprint Management & Filtering

We are expanding FlowNotes to support structured sprint management, automatic flow-to-sprint conversion, backlog and archive tracking, sprint categorizations (groups), and enhanced viewport filtering in Canvas and Kanban modes.

---

## User Review Required

> [!IMPORTANT]
> **Key Behavioral Specifications:**
> 1. **Implicit vs. Explicit Sprints**: 
>    - **Implicit (Flow mode)**: Any connected component of notes (size $\ge 2$) in Canvas mode automatically becomes a sprint.
>    - **Explicit (Kanban mode)**: Users can select notes via checkboxes and group them into a named, categorized sprint.
> 2. **Downstream Sprint Propagation**: If a note $C$ is connected downstream from two parent notes $A$ (in Sprint 1) and $B$ (in Sprint 2) (i.e. $A \to C$ and $B \to C$), then $C$ will propagate and appear in *both* sprints. However, $A$ and $B$ remain isolated in their respective sprints.
> 3. **Sprint Status Inheritance**:
>    - **Completed**: All notes in the sprint are `completed`.
>    - **In Progress**: At least one note is `in-progress`, or there is a mix of `completed` and `open` notes.
>    - **Open**: All notes in the sprint are `open`.
> 4. **Backlog & Archive**:
>    - **Backlog**: All `open` notes that are "on their own" (not connected to other tasks and not assigned to any sprint).
>    - **Archive**: All completed sprints (where all tasks are completed) and completed notes on their own.

---

## Proposed Changes

We will modify `index.html`, `styles.css`, and `app.js` in the workspace:

### [MODIFY] [index.html](file:///home/evan/snap/antigravity/5/.gemini/antigravity/scratch/canvas-kanban-notes/index.html)
- Add top-level view selectors in Canvas mode: **Sprints / Backlog / Archive**.
- Add filters for **Group / Category** and **Sprint Status** in Sprints view.
- Add active selection panel (floating bar) for Kanban card grouping.
- Add an overlay modal for "Create New Sprint" (prompting for Name and Group/Category).

### [MODIFY] [styles.css](file:///home/evan/snap/antigravity/5/.gemini/antigravity/scratch/canvas-kanban-notes/styles.css)
- Add styling for the Kanban card checkboxes.
- Add styling for the floating actions bar (bottom of screen) for sprint actions.
- Add styling for the New Sprint overlay modal.
- Add responsive styling for header filters.

### [MODIFY] [app.js](file:///home/evan/snap/antigravity/5/.gemini/antigravity/scratch/canvas-kanban-notes/app.js)
- **Data Model Update**: Add `sprints` list inside each flow containing `{ id, name, category, explicitNoteIds }`.
- **Graph Traversal Algorithm**: Implement `computeSprintsAndMembership()`:
  - Finds connected components in flow graph.
  - Automatically spawns flow-sprints for components not mapped to user-defined sprints.
  - Propagates sprint memberships downstream using a custom BFS traversal.
  - Computes sprint statuses.
  - Identifies backlog and archived elements.
- **Kanban Logic**:
  - Add task selection tracker.
  - Render card checkboxes.
  - Show floating action panel when cards are checked.
  - Manage "Add to existing sprint" and "Create new sprint" operations.
- **Rendering & Filters**:
  - Render Canvas nodes and connections based on the active Canvas View Mode (Sprints / Backlog / Archive) and filters (Group, Status).
  - Update Kanban selection lists to switch between Sprints (grouped by Category), Backlog, and Archive.

---

## Verification Plan

### Automated Tests
- Test membership propagation in JavaScript manually via DevTools console checks.

### Manual Verification
1. Run `python3 server.py` and access `http://localhost:8085/`.
2. Verify **Downstream Propagation**:
   - Create Note A (Sprint 1) and Note B (Sprint 2).
   - Draw links $A \to C$ and $B \to C$.
   - Switch to Kanban mode. Select Sprint 1. Confirm A and C are visible.
   - Select Sprint 2. Confirm B and C are visible.
3. Verify **Status Inheritance**:
   - Create Sprint 1. Set all tasks to `open`. Confirm Sprint status is "Open".
   - Move one task to `in-progress`. Confirm Sprint status is "In Progress".
   - Move all tasks to `completed`. Confirm Sprint is archived automatically.
4. Verify **Backlog & Archive**:
   - Verify that single open notes reside in the Backlog.
   - Verify that completed notes/sprints move to the Archive.
5. Verify **Canvas Filtering**:
   - Switch Canvas filters (Group/Status) and verify that only matching sprint notes and active connection paths remain visible.
