import os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # repo root
from playwright.sync_api import sync_playwright
import json, http.server, threading, functools, socketserver, socket, re
s=socket.socket(); s.bind(('127.0.0.1',0)); PORT=s.getsockname()[1]; s.close()
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
srv=socketserver.TCPServer(("127.0.0.1",PORT),functools.partial(Q, directory=ROOT)); threading.Thread(target=srv.serve_forever,daemon=True).start()
drive={'folder':None,'file':None,'content':None,'version':0,'refreshes':0,'fail401':0}
def handler(route):
    req=route.request; u=req.url; m=req.method
    auth=req.headers.get('authorization','')
    if 'oauth2.googleapis.com/token' in u:
        drive['refreshes']+=1
        return route.fulfill(status=200, content_type='application/json', body=json.dumps({'access_token':'fresh','expires_in':3600}))
    if drive['fail401'] and auth!='Bearer fresh':
        return route.fulfill(status=401, body='{}')
    if '/upload/drive/v3/files' in u:
        body=req.post_data
        if m=='POST':
            payload=body.split('\r\n\r\n')[2].rsplit('\r\n--',1)[0]
            drive['file']='file1'
        else: payload=body
        drive['content']=payload; drive['version']+=1
        return route.fulfill(status=200, content_type='application/json', body=json.dumps({'id':'file1','version':str(drive['version'])}))
    if 'alt=media' in u:
        return route.fulfill(status=200, content_type='application/json', body=drive['content'])
    if re.search(r'/drive/v3/files/folder1\?', u):
        return route.fulfill(status=200, content_type='application/json', body=json.dumps({'id':'folder1','trashed':False}))
    if re.search(r'/drive/v3/files/file1\?', u):
        return route.fulfill(status=200, content_type='application/json', body=json.dumps({'id':'file1','trashed':False,'version':str(drive['version'])}))
    if '/drive/v3/files?q=' in u:
        from urllib.parse import unquote
        if 'google-apps.folder' in unquote(u): return route.fulfill(status=200, content_type='application/json', body=json.dumps({'files':[{'id':'folder1'}] if drive['folder'] else []}))
        return route.fulfill(status=200, content_type='application/json', body=json.dumps({'files':[{'id':'file1'}] if drive['file'] else []}))
    if '/drive/v3/files?fields=id' in u and m=='POST':
        drive['folder']='folder1'; return route.fulfill(status=200, content_type='application/json', body=json.dumps({'id':'folder1'}))
    return route.fulfill(status=404, body='?')
R=[]
def check(n,c,x=''): R.append(('PASS' if c else 'FAIL',n,x))
def mkdev(b):
    ctx=b.new_context(); pg=ctx.new_page()
    errs=[]; pg.on("pageerror",lambda e: errs.append(str(e))); pg.on("dialog",lambda d:d.accept())
    def fix(route):
        r=route.fetch(); route.fulfill(response=r, body=r.text().replace('<script type="module" src="app.js">','<script src="app.js">'))
    pg.route("**/index.html", fix); pg.route(re.compile(r"https://(www|oauth2)\.googleapis\.com/.*"), handler)
    pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_timeout(700)
    pg.evaluate("saveGDriveConfig(Object.assign(loadGDriveConfig(),{accessToken:'stale',clientId:'cid',refreshToken:'rt',tokenExpiry:Date.now()+3e6}))")
    return pg,errs
with sync_playwright() as p:
    b=p.chromium.launch()
    A,ea=mkdev(b); B,eb=mkdev(b)
    A.evaluate("addNoteProgrammatically({title:'from A'})"); A.evaluate("gdriveSync('push',true)"); A.wait_for_timeout(800)
    check("A uploads", drive['version']>=1 and 'from A' in (drive['content'] or ''))
    B.evaluate("addNoteProgrammatically({title:'from B'})"); B.evaluate("gdriveSync('push',true)"); B.wait_for_timeout(800)
    rem=json.loads(drive['content']); titles=sorted(n['title'] for f in rem['flows'] for n in f['notes'])
    check("B merges A's note instead of overwriting", 'from A' in titles and 'from B' in titles, titles)
    A.evaluate("gdriveSync('pull',true)"); A.wait_for_timeout(800)
    check("A pulls B's note", A.evaluate("getActiveFlow().notes.some(n=>n.title==='from B')"))
    # deletion propagates
    idB=A.evaluate("getActiveFlow().notes.find(n=>n.title==='from B').id")
    A.evaluate(f"deleteNote('{idB}',{{silent:true}})"); A.evaluate("gdriveSync('push',true)"); A.wait_for_timeout(800)
    B.evaluate("gdriveSync('push',true)"); B.wait_for_timeout(800)
    check("delete on A reaches B (as trash)", not B.evaluate(f"getActiveFlow().notes.some(n=>n.id==='{idB}')") and B.evaluate(f"getActiveFlow().trash.some(n=>n.id==='{idB}')"))
    # 401 -> refresh
    drive['fail401']=1; before=drive['refreshes']
    A.evaluate("getActiveFlow().notes[0].title='edited'; saveToLocalStorage(true)"); A.evaluate("gdriveSync('push',true)"); A.wait_for_timeout(800)
    check("401 triggers real token refresh and succeeds", drive['refreshes']>before and 'edited' in drive['content'], drive['refreshes'])
    # no redundant upload
    v=drive['version']; A.evaluate("gdriveSync('push',true)"); A.wait_for_timeout(600)
    check("no upload when nothing changed", drive['version']==v)
    # pending push not dropped
    v=drive['version']
    A.evaluate("getActiveFlow().notes[0].title='e1'; flushToLocalStorage(); gdriveSync('push',true); getActiveFlow().notes[0].title='e2'; flushToLocalStorage(); gdriveSync('push',true)")
    A.wait_for_timeout(2000)
    check("second push during sync is queued, not lost", '"e2"' in drive['content'])
    check("no page errors", not ea and not eb, ea+eb)
    b.close()
srv.shutdown()
for r in R: print(*r)
print(sum(r[0]=='PASS' for r in R),'/',len(R))
