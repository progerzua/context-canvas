// Serve the actual self-contained Agent Hub example using its integration headers.
import {createServer} from "node:http";
import {once} from "node:events";
import {readFileSync} from "node:fs";
import {launch, connect, sleep} from "./cdp.mjs";
import assert from "node:assert/strict";

const html = readFileSync(process.argv[2] || "examples/agent-hub/out/index.html");
const path = "/canvas/demo/main/index.html";
const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts";
const requests = [];
const server = createServer((req,res)=>{
  requests.push(req.url);
  res.setHeader("Content-Type","text/html; charset=utf-8");
  if (req.url === "/") {
    res.end(`<!doctype html><style>iframe{position:fixed;inset:0;width:100%;height:100%;border:0}</style><script>window.reportMessages=0;addEventListener("message",()=>window.reportMessages++)</script><iframe src="${path}#tour=overview&step=1" sandbox="allow-scripts" referrerpolicy="no-referrer" allow="fullscreen"></iframe>`);
  } else if (req.url === path) {
    res.writeHead(200,{"Content-Security-Policy":csp,"X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Cache-Control":"no-store"});
    res.end(html);
  } else {res.writeHead(404);res.end();}
});
server.listen(0,"127.0.0.1");
await once(server,"listening");
const host = "http://127.0.0.1:"+server.address().port;
const watchdog=setTimeout(()=>{console.error("Sandbox test timed out");chrome?.kill();process.exit(1)},120000);
let chrome, client;
try {
  const browser = await launch(0,"sandbox");
  chrome=browser.chrome;
  const contexts=new Map(), extra=[];
  const monitor = m=>{
    if(m.method==="Runtime.executionContextCreated" && m.params.context.auxData?.isDefault)
      contexts.set(m.params.context.auxData.frameId,m.params.context.id);
    if(m.method==="Network.requestWillBeSent"){
      const u = new URL(m.params.request.url);
      if(["http:","https:"].includes(u.protocol) && u.origin!==host)extra.push(u.origin);
    }
  };
  client=await connect(browser.first, monitor);
  const {send,evIn,click,key}=client;
  for(const domain of ["Runtime","Page","Network"])await send(domain+".enable");
  for(const embedded of [true,false]){
    const url=host+(embedded?"/":path+"#tour=overview&step=1");
    await send("Page.navigate",{url});
    let id, child;
    if(embedded){
      for(let i=0;i<80;i++){
        const targets=await (await fetch("http://127.0.0.1:"+browser.port+"/json")).json();
        const t=targets.find(t=>t.type==="iframe"&&t.url.startsWith(host+path));
        if(t){
          child=await connect(t.webSocketDebuggerUrl, monitor);
          await child.send("Network.enable");
          await child.send("Runtime.enable");
          break;
        }
        if ((await send("Page.getFrameTree")).result.frameTree.childFrames?.some(f=>contexts.has(f.frame.id)))break;
        await sleep(100);
      }
    }
    const ev = expr=>child?child.ev(expr):evIn(id,expr);
    const check=async (name,expr)=>{
      for (let i=0;i<80;i++){
        if(await ev(expr)){console.log("PASS",embedded?"frame":"direct",name);return;}
        await sleep(60);
      }
      throw Error(name+" failed");
    };
    for(let i=0;!child && i<150;i++){
      const tree=(await send("Page.getFrameTree")).result.frameTree;
      const frame=embedded?tree.childFrames?.[0]?.frame:tree.frame;
      if(frame?.url.startsWith(host+path) && contexts.has(frame.id)){
        id=contexts.get(frame.id);
        if(await ev("window.__settled === true").catch(()=>false))break;
      }
      await sleep(80);
    }

    assert.ok(child||id,"report execution context");
    await check("ready","!!window.__settled");
    await check("opaque origin, storage denied",`self.origin === 'null' && ['localStorage','sessionStorage'].every(k=>{try{window[k];return false}catch(e){return e.name==='SecurityError'}})`);
    await check("report and embedded images",`document.querySelectorAll('.block').length===18 && document.images.length>=3 && [...document.images].every(i=>i.naturalWidth>0)`);
    await check("hash selects overview",`document.querySelector('[data-role=ttitle]').textContent==='One request'`);
    await click(80,400);
    await key("ArrowRight");
    await check("arrow advances and updates hash",`location.hash.includes('step=2') && document.querySelector('[data-role=ttitle]').textContent==='The file protocol'`);
    if(embedded) await client.ev("document.querySelector('iframe').src = '/canvas/demo/main/index.html#tour=overview&step=3'");
    else await ev("location.hash='tour=overview&step=3'");
    await check("change an existing hash", "document.querySelector('[data-role=ttitle]').textContent==='Available workers'");
    // Reload the report itself, rather than recreating the host from its original src.
    const oldDocument = await ev("performance.timeOrigin");
    await ev("setTimeout(()=>location.reload(),0),true");
    let restored = false;
    for(let i=0;i<200;i++){
      await sleep(60);
      if(!child){
        const tree=(await send("Page.getFrameTree")).result.frameTree;
        const frame=embedded?tree.childFrames?.[0]?.frame:tree.frame;
        if(!frame || !contexts.has(frame.id))continue;
        id=contexts.get(frame.id);
      }
      restored=await ev(`performance.timeOrigin !== ${oldDocument} && !!window.__settled && location.hash.includes('step=3') && document.querySelector('[data-role=ttitle]').textContent==='Available workers'`).catch(()=>false);
      if(restored)break;
    }
    assert.equal(restored,true,"reload of the report must reopen step 3");
    console.log("PASS",embedded?"frame":"direct","reload keeps the step in the report URL");
    await click(80,400);
    await key("Escape");
    await check("exit clears tour", "!location.hash.includes('tour=')");
    const dispatch=async(role)=>ev(`document.querySelector('[data-role="${role}"]').click(),true`);
    const transform="document.querySelector('[data-role=world]').style.transform";
    const before=await ev(transform);
    await send("Input.dispatchMouseEvent",{type:"mouseWheel",x:620,y:400,deltaX:22,deltaY:17});
    await check("pan",transform+"!=="+JSON.stringify(before));
    const after=await ev(transform);
    await send("Input.dispatchMouseEvent",{type:"mouseWheel",x:620,y:400,deltaX:0,deltaY:-40,modifiers:2});
    await check("zoom",transform+"!=="+JSON.stringify(after));
    const centre = `(() => {
      const vp = document.querySelector('[data-role=viewport]');
      const m = new DOMMatrix(getComputedStyle(vp.querySelector('[data-role=world]')).transform);
      return [(vp.clientWidth/2-m.e)/m.a,(vp.clientHeight/2-m.f)/m.d,m.a];
    })()`;
    const initial = await ev(centre);
    await dispatch("split");
    await check("two panes without child frames","document.querySelectorAll('.canvas-root').length===2 && !document.querySelector('iframe') && document.querySelectorAll('.block').length===36");
    await check("left pane preserves the zoomed centre", `(${centre}).every((n,i)=>Math.abs(n-${JSON.stringify(initial)}[i])<(i===2?0.0001:1))`);
    await dispatch("split");
    await check("close Split","document.querySelectorAll('.block').length===18");
    await ev("document.querySelector('a[href^=https]').click(),true");
    await check("external URL selectable", "document.activeElement.value?.startsWith('https://github.com/Valenookua/agent-hub')");
    await key("Escape");
    await ev(`Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true});document.execCommand=()=>false;document.querySelector('[data-mode=pin]').click();true`);
    await click(850,475);
    await check("pin in memory","!!document.querySelector('.pin')");
    await dispatch("split");
    await check("Split shares pins in memory", "document.querySelectorAll('.pin').length===2");
    await dispatch("split");
    await dispatch("copypins");
    await check("manual copy fallback",`(()=>{const a=document.activeElement;return a.matches('.pin-copy-fallback textarea') && a.readOnly && a.value.includes('P1') && a.selectionEnd===a.value.length})()`);
    if(embedded){
      assert.equal(await client.ev("window.reportMessages"),0);
      console.log("PASS no messages sent to the host");
    }
    if(child){child.ws.close();assert.deepEqual(child.exceptions,[]);}
  }
  assert.deepEqual(extra,[]);
  assert.deepEqual(requests.filter(x=>x!=="/favicon.ico"),["/",path,path,path,path]);
  assert.deepEqual(client.exceptions,[]);
  console.log("PASS no external HTTP requests or runtime exceptions");
}finally{
  clearTimeout(watchdog);
  client?.ws.close();chrome?.kill();server.close();
}
