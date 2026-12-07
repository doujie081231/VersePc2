const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawn}=require('node:child_process');
const directory=path.resolve(__dirname,'..');
const pluginDirectory=path.join(directory,'plugin');
const evidenceDirectory=path.join(os.tmpdir(),'verse-startup-personalize-verification');
fs.mkdirSync(evidenceDirectory,{recursive:true});
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'verse-image-crop-'));
let chromiumPath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
if(!chromiumPath){try{chromiumPath=require('playwright').chromium.executablePath();}catch{}}
if(!chromiumPath||!fs.existsSync(chromiumPath))throw Error('Install Playwright Chromium or set PLAYWRIGHT_CHROMIUM_EXECUTABLE.');
const chrome=spawn(chromiumPath,['--headless=new','--remote-debugging-port=0','--no-first-run','--no-default-browser-check','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
 let ws;
 try{
  const portFile=path.join(profile,'DevToolsActivePort');
  for(let i=0;!fs.existsSync(portFile)&&i<100;i++)await pause(40);
  const port=fs.readFileSync(portFile,'utf8').split('\n')[0];
  const targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  ws=new WebSocket(targets.find(target=>target.type==='page').webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
  let id=0;const pending=new Map(),errors=[];
  ws.addEventListener('message',event=>{const message=JSON.parse(event.data);if(message.id){const task=pending.get(message.id);pending.delete(message.id);message.error?task.reject(Error(JSON.stringify(message.error))):task.resolve(message.result);}else if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails);});
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{const serial=++id;pending.set(serial,{resolve,reject});ws.send(JSON.stringify({id:serial,method,params}));});
  const evaluate=async expression=>{const result=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));return result.result.value;};
  const screenshot=async name=>{const result=await cdp('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(evidenceDirectory,name),Buffer.from(result.data,'base64'));};
  await cdp('Runtime.enable');await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  const html='<html><head><meta charset="utf-8"></head><body><div id="page-settings-personalize"><div class="page-header"><h2>个性化设置</h2></div><div class="settings-container"><div class="form-actions"><button type="button">保存设置</button><button type="button">重置默认</button></div></div></div></body></html>';
  await cdp('Page.navigate',{url:'data:text/html;base64,'+Buffer.from(html).toString('base64')});await pause(100);
  await evaluate('(()=>{const s=document.createElement("style");s.textContent='+JSON.stringify(fs.readFileSync(path.join(pluginDirectory,'style.css'),'utf8'))+';document.head.append(s)})()');
  await evaluate("window.PluginBridge={async invoke(command,args){const store=window.__cropStore||(window.__cropStore={});if(command==='store_get')return store[args.key]??null;if(command==='store_set'){store[args.key]=args.value;return true;}if(command==='store_delete'){delete store[args.key];return true;}return true;}};");
  const source=fs.readFileSync(path.join(pluginDirectory,'main.js'),'utf8');
  await evaluate('(()=>{'+source+'\n})()');
  console.log('module loaded');
  for(let i=0;i<100;i++){if(await evaluate('window.VerseStartupPersonalize?.ready'))break;await pause(30);}
  if(!await evaluate('window.VerseStartupPersonalize.ready'))throw Error('Settings module did not initialize');
  console.log('module ready');
  await pause(120);
  if(await evaluate('VerseStartupPersonalize.normalizeConfig(null).size')!==120)throw Error('New startup logo default should be 120 px');
  await evaluate("(()=>{const reset=[...document.querySelectorAll('.vsa-page-actions button')].find(b=>b.textContent.trim()==='重置默认');if(!reset)throw Error('Unified reset button did not move next to the page title: '+JSON.stringify({page:!!document.querySelector('#page-settings-personalize'),heading:!!document.querySelector('#page-settings-personalize .page-header'),actions:!!document.querySelector('#page-settings-personalize .settings-container > .form-actions'),found:!!document.querySelector('.vsa-page-actions'),buttons:[...document.querySelectorAll('#page-settings-personalize button')].map(b=>b.textContent.trim())}));reset.addEventListener('click',()=>{const modal=document.createElement('div');modal.className='modal';modal.innerHTML='<h3 id=\"confirm-dialog-title\">重置设置</h3><div class=\"modal-body\">确定要重置个性化设置为默认值吗?</div><button class=\"confirm-cancel\">取消</button><button class=\"confirm-ok\">重置</button>';modal.querySelector('.confirm-cancel').addEventListener('click',()=>modal.remove());modal.querySelector('.confirm-ok').addEventListener('click',()=>modal.remove());document.body.append(modal)})})()");
  if(await evaluate('!!document.querySelector("[data-vsa-card=default] p")'))throw Error('Default animation helper caption should be absent');
  if(await evaluate('document.querySelector("[data-vsa-status]")?.textContent.trim()'))throw Error('Default helper status should be absent');
  if(await evaluate('document.querySelector("[for=vsa-size]")?.textContent')!=='启动 Logo 大小')throw Error('Logo size control label is missing');
  await evaluate("(()=>{const slider=document.querySelector('[data-vsa-size]');slider.value='144';slider.dispatchEvent(new Event('input',{bubbles:true}));VerseStartupPersonalize.preview(null)})()");
  if(await evaluate('document.querySelector(".vsa-preview-mark").style.width')!=='144px')throw Error('Default animation preview did not use the selected logo size');
  await evaluate('document.querySelector("[data-preview-close]").click()');
  await evaluate('VerseStartupPersonalize.preview(null)');
  if(await evaluate('!!document.querySelector(".vsa-preview-foot span")'))throw Error('Preview helper caption should be absent');
  await evaluate('document.querySelector("[data-preview-close]").click()');
  console.log('helper captions removed');
  const cards=await evaluate("Array.from(document.querySelectorAll('.vsa-choice>span')).map(n=>n.textContent)");
  if(cards.join('|')!=='默认动画|自定义')throw Error('Settings card order regressed');
  const sourcePng=await evaluate("(()=>{const c=document.createElement('canvas');c.width=200;c.height=120;const x=c.getContext('2d');x.fillStyle='#e53935';x.fillRect(0,0,100,60);x.fillStyle='#39a852';x.fillRect(100,0,100,60);x.fillStyle='#2878dc';x.fillRect(0,60,100,60);x.fillStyle='#f1bd31';x.fillRect(100,60,100,60);return c.toDataURL('image/png')})()");
  const base64=sourcePng.split(',')[1];
  const imageFile="new File([Uint8Array.from(atob('"+base64+"'),c=>c.charCodeAt(0))],'quadrants.png',{type:'image/png'})";
  await evaluate('void (window.__cropPromise=VerseStartupPersonalize.importFile('+imageFile+",'image'))");
  console.log('crop import invoked');
  for(let i=0;i<80;i++){if(await evaluate('!!document.querySelector(".vsa-crop-overlay")'))break;await pause(20);}
  if(!await evaluate('!!document.querySelector(".vsa-crop-overlay")'))throw Error('Crop editor did not open after image import');
  await screenshot('01-square-default.png');
  console.log('square preview ready');
  const square=await evaluate("new Promise(resolve=>{const c=document.querySelector('[data-crop-canvas]');requestAnimationFrame(()=>{const x=c.getContext('2d'),a=x.getImageData(6,6,1,1).data,b=x.getImageData(160,160,1,1).data;resolve({shape:document.querySelector('[data-crop-shape=\"square\"]').classList.contains('active')?'square':'wrong',featherDisabled:document.querySelector('[data-crop-feather]').disabled,cornerAlpha:a[3],centerAlpha:b[3],width:c.width,height:c.height})})})");
  if(square.shape!=='square'||!square.featherDisabled||square.cornerAlpha<250||square.centerAlpha<250)throw Error('Square crop preview failed: '+JSON.stringify(square));
  await evaluate("document.querySelector('[data-crop-shape=\"circle\"]').click();const f=document.querySelector('[data-crop-feather]');f.value='32';f.dispatchEvent(new Event('input',{bubbles:true}));const z=document.querySelector('[data-crop-zoom]');z.value='1.7';z.dispatchEvent(new Event('input',{bubbles:true}));");
  const rect=await evaluate("(()=>{const r=document.querySelector('[data-crop-canvas]').getBoundingClientRect();return{x:r.x,y:r.y,cx:r.x+r.width/2,cy:r.y+r.height/2}})()");
  await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:rect.cx,y:rect.cy,button:'left',buttons:1,clickCount:1});
  await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:rect.cx+32,y:rect.cy+14,button:'left',buttons:1});
  await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:rect.cx+32,y:rect.cy+14,button:'left',buttons:0});
  await pause(80);await screenshot('02-circular-feather-preview.png');
  console.log('circle preview ready');
  const circle=await evaluate("new Promise(resolve=>{const c=document.querySelector('[data-crop-canvas]');requestAnimationFrame(()=>{const x=c.getContext('2d'),a=x.getImageData(0,0,1,1).data,b=x.getImageData(160,160,1,1).data,e=x.getImageData(159,5,1,1).data;resolve({active:document.querySelector('[data-crop-shape=\"circle\"]').classList.contains('active'),featherDisabled:document.querySelector('[data-crop-feather]').disabled,feather:Number(document.querySelector('[data-crop-feather]').value),zoom:Number(document.querySelector('[data-crop-zoom]').value),cornerAlpha:a[3],centerAlpha:b[3],edgeAlpha:e[3]})})})");
  if(!circle.active||circle.featherDisabled||circle.feather!==32||circle.zoom<1.69||circle.cornerAlpha!==0||circle.centerAlpha<250||circle.edgeAlpha<1||circle.edgeAlpha>=250)throw Error('Circular feather preview failed: '+JSON.stringify(circle));
  await evaluate("document.querySelector('[data-crop-confirm]').click()");
  await evaluate('(async()=>{await window.__cropPromise;return true})()');
  console.log('circle crop confirmed');
  const normalized=await evaluate('VerseStartupPersonalize.config');
  console.log('normalized settings read');
  if(normalized.custom.crop.shape!=='circle'||normalized.custom.crop.feather!==32||!normalized.custom.sourceDataUrl)throw Error('Cropped image metadata/source persistence is missing');
  fs.writeFileSync(path.join(evidenceDirectory,'circle-crop.png'),Buffer.from(normalized.custom.dataUrl.split(',')[1],'base64'));
  const mask=await evaluate("(async()=>{const im=new Image();im.src=VerseStartupPersonalize.config.custom.dataUrl;await im.decode();const c=document.createElement('canvas');c.width=c.height=512;const x=c.getContext('2d');x.drawImage(im,0,0);const d=x.getImageData(0,0,512,512).data;return{width:im.naturalWidth,height:im.naturalHeight,corner:d[3],center:d[(256*512+256)*4+3],softEdge:d[(4*512+256)*4+3]}})()");
  if(mask.width!==512||mask.height!==512||mask.corner!==0||mask.center<250||mask.softEdge<=0||mask.softEdge>=250)throw Error('Saved circular alpha edge failed: '+JSON.stringify(mask));
  await evaluate('VerseStartupPersonalize.save()');
  const saved=await evaluate("PluginBridge.invoke('store_get',{key:'versepc_startup_animation_v1'})");
  if(saved.custom.crop.shape!=='circle'||saved.custom.crop.feather!==32||!saved.custom.sourceDataUrl)throw Error('Crop options were not persisted');
  const dragApplied=await evaluate("(async()=>{const im=new Image();im.src=VerseStartupPersonalize.config.custom.sourceDataUrl;await im.decode();return VerseStartupPersonalize.cropCanvas(im,512,{shape:'circle',feather:32},0,0,1.7).toDataURL('image/png')!==VerseStartupPersonalize.config.custom.dataUrl})()");
  if(!dragApplied)throw Error('Dragging the crop preview did not change the selected crop');
  await evaluate("document.querySelector('[data-vsa-edit-crop]').click()");
  for(let i=0;i<80;i++){if(await evaluate('!!document.querySelector(\".vsa-crop-overlay\")'))break;await pause(20);}
  if(!await evaluate('!!document.querySelector(\".vsa-crop-overlay\")'))throw Error('Edit crop button did not reopen the editor');
  if(await evaluate("document.querySelector('[data-crop-feather]').value")!=='32')throw Error('Reopening crop editor did not restore feather setting');
  await evaluate("document.querySelector('[data-crop-shape=\"square\"]').click();document.querySelector('[data-crop-confirm]').click()");
  const squareAgain=await evaluate('VerseStartupPersonalize.config.custom.crop');
  if(squareAgain.shape!=='square'||squareAgain.feather!==0)throw Error('Switch back to square failed');
  await evaluate('VerseStartupPersonalize.save()');
  await evaluate("document.querySelector('[data-vsa-edit-crop]').click()");
  for(let i=0;i<80;i++){if(await evaluate('!!document.querySelector(\".vsa-crop-overlay\")'))break;await pause(20);}
  await evaluate("document.querySelector('[data-crop-cancel]').click()");
  if(await evaluate('VerseStartupPersonalize.config.custom.crop.shape')!=='square')throw Error('Cancel replaced existing crop');
  const beforeReset=JSON.stringify(await evaluate('VerseStartupPersonalize.config'));
  await evaluate("document.querySelector('.vsa-page-actions button:last-child').click();document.querySelector('.modal .confirm-cancel').click()");
  if(JSON.stringify(await evaluate('VerseStartupPersonalize.config'))!==beforeReset)throw Error('Cancelling unified reset changed startup settings');
  await evaluate("document.querySelector('.vsa-page-actions button:last-child').click();document.querySelector('.modal .confirm-ok').click()");
  for(let i=0;i<80;i++){if(await evaluate("VerseStartupPersonalize.config.mode==='default'&&VerseStartupPersonalize.config.size===120&&document.querySelector('[data-vsa-size]').value==='120'"))break;await pause(30);}
  const reset=await evaluate('VerseStartupPersonalize.config');
  const resetStored=await evaluate("PluginBridge.invoke('store_get',{key:'versepc_startup_animation_v1'})");
  if(reset.mode!=='default'||reset.size!==120||reset.custom?.type!=='image'||resetStored.size!==120||await evaluate("document.querySelector('[data-vsa-size]').value")!=='120')throw Error('Confirmed unified reset did not set both saved and visible size to 120 px while preserving the imported image');
  if(errors.length)throw Error(JSON.stringify(errors));
  const result={cardOrder:cards,square,circle,savedMask:mask,persistedCrop:saved.custom.crop,editableSourceRestored:true,squareSwitchBack:true,cancelKeepsPreviousImage:true,dragPointerDelta:{x:32,y:14},dragAppliedToSavedCrop:dragApplied,runtimeErrors:errors.length};
  fs.writeFileSync(path.join(evidenceDirectory,'crop-verification.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));await cdp('Browser.close');
 }finally{
  if(ws)ws.close();
  if(chrome.exitCode===null){const exited=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await Promise.race([exited,pause(3000)]);}
  for(let attempt=0;attempt<8;attempt++){try{fs.rmSync(profile,{recursive:true,force:true});break;}catch(error){if(attempt===7)throw error;await pause(200);}}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
