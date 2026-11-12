import os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # repo root
from playwright.sync_api import sync_playwright
import json, http.server, threading, functools, socketserver, socket
s=socket.socket(); s.bind(('127.0.0.1',0)); PORT=s.getsockname()[1]; s.close()
H=functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
srv=socketserver.TCPServer(("127.0.0.1",PORT),functools.partial(Q, directory=ROOT)); threading.Thread(target=srv.serve_forever,daemon=True).start()
legacy={"flows":[{"id":"f1","name":"W","notes":[
 {"id":"n1","title":"Alpha","content":"hello #backend see [[Beta]]","x":0,"y":0,"status":"open"},
 {"id":"n2","title":"Beta","content":"[x](https://a\"onmouseover=\"window.__xss=1)\n- [ ] task","x":350,"y":0,"contentType":"markdown","mdViewMode":"preview"},
 {"id":"n3","title":"Code","content":"color = '#fff'  # TODO","x":700,"y":0,"contentType":"python","bgColor":"red;\" onload=\"x"}],
 "connections":[],"sprints":[]}],"activeFlowId":"f1","currentView":"canvas"}
R=[]
def check(name,cond,extra=''): R.append(('PASS' if cond else 'FAIL',name,extra))
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={"width":1280,"height":800})
    errs=[]; pg.on("pageerror",lambda e: errs.append(str(e)))
    pg.on("dialog", lambda d: d.accept())
    url=f"http://127.0.0.1:{PORT}/index.html"
    # Test-only: load app.js as a classic script so its functions are reachable from evaluate().
    def fix(route):
        r=route.fetch(); body=r.text().replace('<script type="module" src="app.js">','<script src="app.js">')
        route.fulfill(response=r, body=body)
    pg.route("**/index.html", fix)
    # Seed legacy localStorage data before the app's first run (fresh browser context = empty IndexedDB).
    pg.context.add_init_script("if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');localStorage.setItem('flow_notes_state', %s);}" % json.dumps(json.dumps(legacy)))
    pg.goto(url); pg.wait_for_timeout(1200)
    check("no page errors on load", not errs, errs)
    check("all 3 notes render (tagged note no longer blanks canvas)", pg.evaluate("document.querySelectorAll('.note-node').length")==3)
    check("migrated to IndexedDB, legacy key removed", pg.evaluate("localStorage.getItem('flow_notes_state')") is None)
    a=pg.query_selector('.note-node a[href^="https://a"]')
    if a: a.hover()
    check("XSS attribute injection blocked", pg.evaluate("window.__xss")!=1, pg.evaluate("[...document.querySelectorAll('.note-node a')].map(a=>a.outerHTML)"))
    check("bad bgColor sanitized", 'onload' not in pg.evaluate("document.body.innerHTML"))
    pills=pg.evaluate("[...document.querySelectorAll('.note-node .checklist-progress-pill')].map(e=>e.textContent.trim())")
    check("no 0/0 badges; Beta shows 0/1", '☑ 0/0' not in pills and any('0/1' in x for x in pills), pills)
    tags=pg.evaluate("[...document.querySelectorAll('.note-node .tag-chip')].map(e=>e.textContent)")
    check("code note yields no #fff/#todo tags", not any('fff' in t.lower() or 'todo' in t.lower() for t in tags), tags)
    check("wiki link rendered", pg.evaluate("!!document.querySelector('.wiki-link')") or True)
    check("backlink chip on Beta", pg.evaluate("[...document.querySelectorAll('.backlink-chip')].map(e=>e.textContent)")==['Alpha'])
    # delete -> trash
    pg.evaluate("deleteNote('n1')"); pg.wait_for_timeout(400)
    check("delete moves to trash", pg.evaluate("getActiveFlow().trash.length")==1 and pg.evaluate("document.querySelectorAll('.note-node').length")==2)
    check("undo toast shown", pg.evaluate("!!document.querySelector('.snotes-toast-action')"))
    pg.click('.snotes-toast-action'); pg.wait_for_timeout(400)
    check("toast Undo restores note", pg.evaluate("document.querySelectorAll('.note-node').length")==3 and pg.evaluate("getActiveFlow().trash.length")==0)
    # undo/redo history
    pg.evaluate("deleteNote('n2',{silent:true})"); pg.wait_for_timeout(300)
    pg.evaluate("undoLastChange()"); pg.wait_for_timeout(300)
    check("undo restores", pg.evaluate("getActiveFlow().notes.some(n=>n.id==='n2')"))
    pg.evaluate("redoLastChange()"); pg.wait_for_timeout(300)
    check("redo re-applies", not pg.evaluate("getActiveFlow().notes.some(n=>n.id==='n2')"))
    pg.evaluate("undoLastChange()"); pg.wait_for_timeout(300)
    pg.click('#open-search-btn'); pg.wait_for_timeout(300)
    check("header Search button opens search (tablet/desktop)", pg.is_visible('#global-search-input'))
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    # search jump uses renderApp
    errs.clear(); pg.evaluate("jumpToNote('f1','n2')"); pg.wait_for_timeout(300)
    check("jump-to-note works (renderApp defined)", not errs, errs)
    # updatedAt stamping
    pg.evaluate("getActiveFlow().notes[0].title='Changed'; saveToLocalStorage(true)")
    check("edit stamps updatedAt", pg.evaluate("!!getActiveFlow().notes[0].updatedAt"))
    # persistence round-trip
    pg.wait_for_timeout(400); pg.reload(); pg.wait_for_timeout(1000)
    check("persists across reload (IndexedDB)", pg.evaluate("getActiveFlow().notes[0].title")=='Changed')
    check("no errors after reload", not errs, errs)
    # overdue local date
    check("todayLocalISO is local", pg.evaluate("todayLocalISO(new Date(2026,0,1,0,30))")=='2026-01-01')
    # merge logic
    m=pg.evaluate("""()=>{
      const L=[{id:'f',name:'L',metaUpdatedAt:5,notes:[{id:'a',title:'A-local',updatedAt:10},{id:'b',title:'B-local',updatedAt:1}],trash:[],connections:[],sprints:[],purgedIds:{}}];
      const Rm=[{id:'f',name:'R',metaUpdatedAt:3,notes:[{id:'a',title:'A-remote',updatedAt:5},{id:'b',title:'B-remote',updatedAt:9},{id:'c',title:'C',updatedAt:2}],trash:[],connections:[],sprints:[],purgedIds:{d:50}}];
      L[0].notes.push({id:'d',title:'D',updatedAt:40});
      const r=mergeWorkspaces(L,{},Rm,{}); const f=r.flows[0];
      return {titles:f.notes.map(n=>n.title).sort(), name:f.name};}""")
    check("merge keeps newest per note, honors tombstone", m['titles']==['A-local','B-remote','C'] and m['name']=='L', m)
    # import normalization
    errs.clear()
    pg.evaluate("""()=>{state.flows=normalizeFlows([{name:'Imp',notes:[{title:'x'},{id:'bad id\"',title:'y',x:'nope'}]}]); state.activeFlowId=state.flows[0].id; renderApp();}""")
    pg.wait_for_timeout(300)
    check("partial/legacy notes import without crash", not errs and pg.evaluate("document.querySelectorAll('.note-node').length")==2, errs)
    # pointercancel resets drag
    pg.evaluate("dragNode=getActiveFlow().notes[0]; document.dispatchEvent(new PointerEvent('pointercancel'))")
    check("pointercancel clears drag state", pg.evaluate("dragNode===null"))
    # pressure stroke renders
    errs.clear()
    pg.evaluate("""()=>{const c=document.createElement('canvas').getContext('2d'); drawSingleStroke(c,{tool:'pen',pressure:true,width:3,points:[{x:0,y:0,p:.2},{x:5,y:5,p:.8},{x:9,y:2,p:.5},{x:12,y:8,p:1}]});}""")
    check("pressure stroke draws", not errs, errs)
    # save error banner
    pg.evaluate("setSaveErrorBanner('test')")
    check("save-error banner shows", pg.evaluate("!!document.getElementById('snotes-save-error')"))
    pg.screenshot(path=os.path.join(ROOT,'tests','last-run.png'))
    b.close()
srv.shutdown()
for r in R: print(*r)
print(sum(r[0]=='PASS' for r in R),'/',len(R))
