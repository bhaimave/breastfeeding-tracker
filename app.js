const DB_NAME = "feeding-tracker-db";
const STORE = "state";
const STATE_KEY = "main";
let db, state, tickHandle, showAll = false;

const $ = id => document.getElementById(id);
const now = () => Date.now();
const sideName = s => s === "left" ? "Left" : "Right";
const fmtTime = ms => new Date(ms).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false});
const fmtDate = ms => new Date(ms).toLocaleDateString([], {weekday:"short",day:"numeric",month:"short",year:"numeric"});
const fmtDuration = ms => {
  const mins = Math.max(0, Math.round(ms/60000));
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins/60)}h ${mins%60}m`;
};
// Live timers show elapsed time as total minutes and seconds (MM:SS).
const fmtClockDuration = ms => {
  const total = Math.max(0, Math.floor(ms/1000));
  const m = String(Math.floor(total/60)).padStart(2,"0");
  const s = String(total%60).padStart(2,"0");
  return `${m}:${s}`;
};
const elapsed = (a,b) => Math.max(0,b-a);
function openDB(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB_NAME,1);
    req.onupgradeneeded=()=>req.result.createObjectStore(STORE);
    req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error);
  });
}
function readState(){
  return new Promise((resolve,reject)=>{
    const req=db.transaction(STORE,"readonly").objectStore(STORE).get(STATE_KEY);
    req.onsuccess=()=>resolve(req.result||{feeds:[],active:null,prefs:{theme:"green",showTimer:true}});
    req.onerror=()=>reject(req.error);
  });
}
function saveState(){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,"readwrite");
    tx.objectStore(STORE).put(state,STATE_KEY);
    tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
  });
}
function activeSegment(){return state.active?.segments.find(x=>x.end===null)||null;}
function prefs(){return state.prefs||(state.prefs={theme:"green",showTimer:true});}
function activeElapsed(feed,at=now()){
  return (feed?.segments||[]).reduce((sum,s)=>sum+segmentDuration(s,at),0);
}
function recommendation(){
  const completed=state.feeds.filter(f=>f.completed && f.segments?.length).sort((a,b)=>b.end-a.end);
  if(!completed.length)return {side:"left",reason:"Default starting side — change it any time"};
  const last=completed[0];
  const used=[...last.segments].sort((a,b)=>a.start-b.start);
  const unique=new Set(used.map(s=>s.side));
  const lastSide=used[used.length-1].side;
  if(unique.size>1)return {side:lastSide,reason:"Both sides used last time — start on the side you finished on"};
  return {side:lastSide==="left"?"right":"left",reason:"One side used last time — start on the opposite side"};
}
function startOrSwitch(side){
  const t=now();
  if(!state.active){
    state.active={id:crypto.randomUUID(),start:t,end:null,currentSide:side,paused:false,segments:[{side,start:t,end:null}]};
  }else{
    const current=activeSegment();
    if(current?.side===side)return;
    if(current)current.end=t;
    state.active.segments.push({side,start:t,end:null});
    state.active.currentSide=side;
    state.active.paused=false;
  }
  saveState().then(render);
}
async function togglePause(){
  if(!state.active)return;
  const t=now();
  if(state.active.paused){
    const side=state.active.currentSide||state.active.segments.at(-1)?.side||"left";
    state.active.segments.push({side,start:t,end:null});
    state.active.paused=false;
  }else{
    const current=activeSegment();
    if(current)current.end=t;
    state.active.currentSide=current?.side||state.active.currentSide||"left";
    state.active.paused=true;
  }
  await saveState();render();
}
async function completeFeed(){
  if(!state.active)return;
  const t=now(), seg=activeSegment();
  if(seg)seg.end=t;
  const feed={...state.active,end:t,completed:true};
  state.feeds.push(feed);state.active=null;
  await saveState();toast("Feeding saved");render();
}
async function discardActive(){
  if(!state.active)return;
  if(!confirm("Discard this unfinished feeding? It won't be added to history."))return;
  state.active=null;await saveState();render();toast("Unfinished feed discarded");
}
function segmentDuration(seg,at=now()){return elapsed(seg.start,seg.end??at);}
function feedDuration(feed){return (feed.segments||[]).reduce((sum,s)=>sum+segmentDuration(s,feed.end||now()),0);}
function feedSummary(feed){
  const segs=[...(feed.segments||[])].sort((a,b)=>a.start-b.start);
  const sides=[...new Set(segs.map(s=>s.side))].map(sideName).join(" + ");
  return `${sides} · ${fmtDuration(feedDuration(feed))}`;
}
function render(){
  const rec=recommendation();
  $("recommended-side").textContent=rec.side.toUpperCase();
  $("recommend-reason").textContent=rec.reason;
  const active=state.active, current=activeSegment(), p=prefs();
  document.body.dataset.theme=p.theme||"green";
  $("app-status").textContent=!active?"Ready":active.paused?"Paused":"Feeding active";
  $("live-dot").classList.toggle("active",!!active&&!active.paused);
  $("session-timer").classList.toggle("hidden",!p.showTimer);
  $("session-timer").textContent=active?fmtClockDuration(activeElapsed(active)):"00:00";
  const displayedSide=current?.side||active?.currentSide;
  $("session-caption").textContent=active?`Started ${fmtTime(active.start)} · ${active.paused?"Paused on "+sideName(displayedSide):sideName(displayedSide)+" active"}`:"No feeding in progress";
  for(const side of ["left","right"]){
    const isActive=current?.side===side;
    const used=active?.segments.filter(s=>s.side===side)||[];
    const total=used.reduce((n,s)=>n+segmentDuration(s),0);
    const btn=$(side+"-button");
    btn.classList.toggle("active",!!isActive);
    btn.setAttribute("aria-pressed",String(!!isActive));
    $(side+"-state").textContent=isActive?"Currently feeding":used.length?"Used in this session":"Tap to start";
    $(side+"-time").textContent=used.length?fmtClockDuration(total):"";
  }
  $("complete-button").disabled=!active;
  $("pause-button").disabled=!active;
  $("pause-button").textContent=active?.paused?"Resume feeding":"Pause feeding";
  $("pause-button").classList.toggle("hidden",!active);
  $("discard-button").classList.toggle("hidden",!active);
  $("switch-hint").textContent=active?.paused?"Paused. Tap either breast to resume on that side, or use Resume feeding to continue the current side.":active?"Tap the other breast to switch. The current side will be timed automatically.":"Tap the recommended side, or choose either breast to start.";
  $("show-timer-setting").checked=!!p.showTimer;
  $("theme-setting").value=p.theme||"green";
  renderStats();renderHistory();
}
function renderStats(){
  const today=new Date();today.setHours(0,0,0,0);
  const todays=state.feeds.filter(f=>f.completed&&f.start>=today.getTime());
  $("today-count").textContent=todays.length;
  $("today-duration").textContent=fmtDuration(todays.reduce((n,f)=>n+feedDuration(f),0));
  let left=0,right=0;
  for(const f of state.feeds)for(const s of f.segments||[]){if(s.side==="left")left+=segmentDuration(s);else right+=segmentDuration(s);}
  $("left-total").textContent=fmtDuration(left);$("right-total").textContent=fmtDuration(right);
  const sum=left+right;
  $("left-bar").style.width=sum?`${left/sum*100}%`:"0%";
  $("right-bar").style.width=sum?`${right/sum*100}%`:"0%";
}
function renderHistory(){
  const feeds=[...state.feeds].filter(f=>f.completed).sort((a,b)=>b.start-a.start);
  const visible=showAll?feeds:feeds.slice(0,5);
  $("history-list").innerHTML="";
  $("history-empty").classList.toggle("hidden",feeds.length>0);
  for(const f of visible){
    const el=document.createElement("div");el.className="history-item";
    const main=document.createElement("div");main.className="history-main";
    const date=document.createElement("div");date.className="history-date";date.textContent=fmtDate(f.start);
    const meta=document.createElement("div");meta.className="history-meta";meta.textContent=`${fmtTime(f.start)} – ${fmtTime(f.end)} · ${feedSummary(f)}`;
    main.append(date,meta);
    const side=document.createElement("div");side.className="history-side";
    const last=[...f.segments].sort((a,b)=>a.start-b.start).at(-1)?.side;
    side.textContent=`Ended ${last?sideName(last):"—"}`;
    const edit=document.createElement("button");edit.textContent="Edit";edit.addEventListener("click",()=>openEdit(f.id));
    side.append(document.createElement("br"),edit);el.append(main,side);$("history-list").append(el);
  }
  $("show-all-button").textContent=showAll?"Show recent":"View all";
  $("show-all-button").classList.toggle("hidden",feeds.length<=5);
}
function toast(msg){
  const t=$("toast");t.textContent=msg;t.classList.add("show");
  setTimeout(()=>t.classList.remove("show"),2100);
}
function localInput(ms){
  const d=new Date(ms),pad=n=>String(n).padStart(2,"0");
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function parseInput(v){return new Date(v).getTime();}
function openEdit(id){
  const f=state.feeds.find(x=>x.id===id);if(!f)return;
  $("edit-id").value=id;$("edit-start").value=localInput(f.start);$("edit-end").value=localInput(f.end);
  const holder=$("edit-segments");holder.innerHTML="";
  f.segments.forEach((s,i)=>{
    const box=document.createElement("div");box.className="segment-edit";box.dataset.index=i;
    const title=document.createElement("strong");title.textContent=`${sideName(s.side)} breast · interval ${i+1}`;
    const side=document.createElement("select");side.innerHTML='<option value="left">Left</option><option value="right">Right</option>';side.value=s.side;side.className="segment-side";
    const start=document.createElement("input");start.type="datetime-local";start.step="1";start.value=localInput(s.start);start.className="segment-start";
    const end=document.createElement("input");end.type="datetime-local";end.step="1";end.value=localInput(s.end);end.className="segment-end";
    box.append(title,side,start,end);holder.append(box);
  });
  $("edit-dialog").showModal();
}
async function saveEdit(){
  const f=state.feeds.find(x=>x.id===$("edit-id").value);if(!f)return;
  const start=parseInput($("edit-start").value),end=parseInput($("edit-end").value);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start){toast("Check the session start and end times");return;}
  const segments=[...$("edit-segments").children].map(box=>({
    side:box.querySelector(".segment-side").value,
    start:parseInput(box.querySelector(".segment-start").value),
    end:parseInput(box.querySelector(".segment-end").value)
  }));
  if(!segments.length||segments.some(s=>!Number.isFinite(s.start)||!Number.isFinite(s.end)||s.end<=s.start||s.start<start||s.end>end)){
    toast("Check each breast interval");return;
  }
  segments.sort((a,b)=>a.start-b.start);
  f.start=start;f.end=end;f.segments=segments;
  await saveState();$("edit-dialog").close();render();toast("Feeding updated");
}
async function deleteFeed(){
  const id=$("edit-id").value;
  if(!confirm("Delete this feeding from history?"))return;
  state.feeds=state.feeds.filter(f=>f.id!==id);
  await saveState();$("edit-dialog").close();render();toast("Feeding deleted");
}
function download(name,content,type){
  const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
}
function exportJSON(){
  download(`feeding-tracker-backup-${new Date().toISOString().slice(0,10)}.json`,JSON.stringify({format:"feeding-tracker-backup",version:1,exportedAt:now(),feeds:state.feeds,active:state.active},null,2),"application/json");
}
function exportCSV(){
  const rows=[["Session date","Session start","Session end","Session duration minutes","Breast","Breast start","Breast end","Breast duration minutes"]];
  for(const f of [...state.feeds].sort((a,b)=>a.start-b.start)){
    for(const s of f.segments||[])rows.push([new Date(f.start).toLocaleDateString(),fmtTime(f.start),fmtTime(f.end),(feedDuration(f)/60000).toFixed(1),s.side,fmtTime(s.start),fmtTime(s.end),(segmentDuration(s)/60000).toFixed(1)]);
  }
  const csv=rows.map(r=>r.map(v=>`"${String(v).replaceAll('"','""')}"`).join(",")).join("\r\n");
  download(`feeding-tracker-history-${new Date().toISOString().slice(0,10)}.csv`,csv,"text/csv;charset=utf-8");
}
async function importJSON(file){
  try{
    const data=JSON.parse(await file.text());
    if(data.format!=="feeding-tracker-backup"||!Array.isArray(data.feeds))throw Error("This doesn't look like a tracker backup.");
    if(!confirm(`Restore ${data.feeds.length} saved feeding sessions? This will replace the history currently on this iPhone.`))return;
    state={feeds:data.feeds,active:data.active||null,prefs:state.prefs||{theme:"green",showTimer:true}};
    await saveState();render();toast("Backup restored");
  }catch(e){alert(e.message||"Could not read that backup.");}
}
function wire(){
  $("left-button").addEventListener("click",()=>startOrSwitch("left"));
  $("right-button").addEventListener("click",()=>startOrSwitch("right"));
  $("complete-button").addEventListener("click",completeFeed);
  $("pause-button").addEventListener("click",togglePause);
  $("show-timer-setting").addEventListener("change",async e=>{prefs().showTimer=e.target.checked;await saveState();render();});
  $("theme-setting").addEventListener("change",async e=>{prefs().theme=e.target.value;await saveState();render();});
  $("discard-button").addEventListener("click",discardActive);
  $("show-all-button").addEventListener("click",()=>{showAll=!showAll;renderHistory();});
  $("export-json").addEventListener("click",exportJSON);
  $("export-csv").addEventListener("click",exportCSV);
  $("import-file").addEventListener("change",e=>{if(e.target.files[0])importJSON(e.target.files[0]);e.target.value="";});
  $("save-edit").addEventListener("click",saveEdit);
  $("delete-feed").addEventListener("click",deleteFeed);
}
async function init(){
  try{
    db=await openDB();state=await readState();if(!state.prefs)state.prefs={theme:"green",showTimer:true};
    wire();render();
    tickHandle=setInterval(()=>{if(state.active)render();},1000);
    if("serviceWorker" in navigator)navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"}).catch(()=>{});
  }catch(e){$("storage-note").textContent="Local storage could not be opened. Please use Safari and try again.";console.error(e);}
}
init();
