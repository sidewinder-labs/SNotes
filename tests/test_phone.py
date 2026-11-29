import os, json, functools, http.server, socketserver, threading, socket
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
s = socket.socket(); s.bind(('127.0.0.1', 0)); PORT = s.getsockname()[1]; s.close()
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Q, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()
st = {"flows": [{"id": "f1", "name": "Work", "notes": [
    {"id": "n1", "title": "Sprint planning", "content": "- [ ] one\n- [x] two #backend", "contentType": "markdown", "x": 40, "y": 40, "status": "open"},
    {"id": "n2", "title": "SQL query", "content": "SELECT 1", "contentType": "sql", "x": 400, "y": 60, "status": "in-progress"},
    {"id": "n3", "title": "Linked A", "content": "from node", "contentType": "markdown", "x": 20, "y": 180, "status": "open"},
    {"id": "n4", "title": "Linked B", "content": "to node", "contentType": "markdown", "x": 280, "y": 60, "status": "open"}],
    "connections": [{"id": "c-phone-1", "from": "n3", "to": "n4"}], "sprints": []}], "activeFlowId": "f1", "currentView": "canvas", "panX": 0, "panY": 0}
R = []
def check(n, c, x=''): R.append(('PASS' if c else 'FAIL', n, x))
with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    ctx.add_init_script("if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');localStorage.setItem('flow_notes_state', %s);}" % json.dumps(json.dumps(st)))
    pg = ctx.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_timeout(1200)
    hdr = pg.evaluate("document.querySelector('.app-header').getBoundingClientRect().height")
    check("phone header is one row", hdr < 70, hdr)
    check("no horizontal overflow", pg.evaluate("document.documentElement.scrollWidth") <= 390)
    check("template + theme moved to sidebar", pg.evaluate("!!document.querySelector('#sidebar-phone-tools #theme-switcher') && !!document.querySelector('#sidebar-phone-tools #template-note-select')"))
    check("filters folded", not pg.is_visible('#filter-priority-select'))
    pg.click('#phone-canvas-filter-btn'); check("Filters button reveals filters", pg.is_visible('#filter-priority-select'))
    pg.select_option('#filter-priority-select', 'high'); pg.wait_for_timeout(200)
    check("active-filter dot", pg.evaluate("document.getElementById('phone-canvas-filter-btn').classList.contains('has-active')"))
    pg.select_option('#filter-priority-select', 'all'); pg.click('#phone-canvas-filter-btn'); pg.wait_for_timeout(300)
    check("minimap starts minimized", pg.evaluate("document.getElementById('minimap-body').classList.contains('collapsed')"))
    # Verify connected cards in Sprints align with compact phone card ports and keep arrowhead
    pg.click('#subview-sprints-btn'); pg.wait_for_timeout(300)
    conn_info = pg.evaluate("""() => {
        const n3 = document.querySelector('.note-node[data-id="n3"]');
        const n4 = document.querySelector('.note-node[data-id="n4"]');
        const p = document.querySelector('#connections-svg > path:not([id])');
        const arrowPath = document.querySelector('#arrow path');
        if (!n3 || !n4 || !p) return { ok: false, n3: !!n3, n4: !!n4, p: !!p };
        const d = p.getAttribute('d') || '';
        const nums = d.match(/-?\\d+(?:\\.\\d+)?/g).map(Number);
        const [x1, y1, , , , , x2, y2] = nums;
        const ok = !!arrowPath
            && Math.abs(x1 - (20 + n3.offsetWidth)) < 1 && Math.abs(y1 - (180 + n3.offsetHeight / 2)) < 1
            && Math.abs(x2 - 280) < 1 && Math.abs(y2 - (60 + n4.offsetHeight / 2)) < 1;
        return { ok, d, n3W: n3.offsetWidth, n3H: n3.offsetHeight, n4W: n4.offsetWidth, n4H: n4.offsetHeight, arrow: !!arrowPath };
    }""")
    check("phone connection aligns with compact card ports", conn_info["ok"], conn_info)
    pg.click('#subview-backlog-btn'); pg.wait_for_timeout(300)
    pg.tap('.note-node[data-id="n1"]'); pg.wait_for_timeout(400)
    check("tap on card opens full-screen editor", pg.evaluate("!document.getElementById('note-editor-modal').classList.contains('hidden')"))
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    # Drag from the center of a compact phone card (not the 6-dot handle) and verify it moves without opening editor
    box = pg.locator('.note-node[data-id="n1"]').bounding_box()
    before_left = pg.evaluate("parseFloat(document.querySelector('.note-node[data-id=\"n1\"]').style.left)")
    pg.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    pg.mouse.down()
    pg.mouse.move(box['x'] + box['width'] / 2 + 60, box['y'] + box['height'] / 2 + 40, steps=6)
    pg.mouse.up(); pg.wait_for_timeout(200)
    after_left = pg.evaluate("parseFloat(document.querySelector('.note-node[data-id=\"n1\"]').style.left)")
    check("phone drag from card center moves note", after_left > before_left + 20 and pg.evaluate("document.getElementById('note-editor-modal').classList.contains('hidden')"), (before_left, after_left))
    pg.tap('#open-search-btn'); pg.wait_for_timeout(300)
    check("Search button opens search", pg.is_visible('#global-search-input'))
    pg.fill('#global-search-input', 'sql'); pg.wait_for_timeout(200)
    hits = pg.evaluate("document.querySelectorAll('#global-search-results .search-result-item').length")
    check("search finds note", hits >= 1, hits)
    if hits: pg.tap('#global-search-results .search-result-item'); pg.wait_for_timeout(400)
    check("tapping a result closes search", not pg.is_visible('#global-search-input'))
    check("no errors after search jump", not errs, errs)
    pg.click('#kanban-view-btn'); pg.wait_for_timeout(400)
    vis = pg.evaluate("[...document.querySelectorAll('.kanban-column')].filter(c=>c.offsetParent).map(c=>c.dataset.status)")
    check("kanban shows one column", vis == ['open'], vis)
    pg.click('.kanban-phone-tab[data-status="in-progress"]'); pg.wait_for_timeout(200)
    vis = pg.evaluate("[...document.querySelectorAll('.kanban-column')].filter(c=>c.offsetParent).map(c=>c.dataset.status)")
    check("tab switches column", vis == ['in-progress'], vis)
    check("tab counts", pg.evaluate("[...document.querySelectorAll('.kanban-phone-tab-count')].map(e=>e.textContent)") == ['1', '1', '0'])
    # rotate / resize to tablet: original layout restored
    pg.set_viewport_size({"width": 1024, "height": 768}); pg.wait_for_timeout(400)
    check("tablet: theme switch back in header", pg.evaluate("!!document.querySelector('.control-section #theme-switcher')"))
    check("tablet: template back next to Add Note", pg.evaluate("!!document.querySelector('.add-note-group #template-note-select')"))
    vis = pg.evaluate("[...document.querySelectorAll('.kanban-column')].filter(c=>c.offsetParent).length")
    check("tablet: all 3 kanban columns", vis == 3, vis)
    check("tablet: Filters button hidden", not pg.is_visible('#phone-kanban-filter-btn'))
    pg.click('#canvas-view-btn'); pg.wait_for_timeout(300)
    w = pg.evaluate("document.querySelector('.note-node').getBoundingClientRect().width")
    check("tablet: full-size note cards", w >= 290, w)
    check("no page errors", not errs, errs)
    b.close()
srv.shutdown()
for r in R: print(*r)
print(sum(r[0] == 'PASS' for r in R), '/', len(R))
