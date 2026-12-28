/* Nestling optional, end-to-end-encrypted two-caregiver synchronization.
   A Cloudflare Worker relays encrypted snapshots only. No account is required.
   No automatic conflict resolution: concurrent edits must never silently erase data. */
(function(root){
"use strict";
const KEY="nestling-family-sync-v1", PREFIX="NESTLING1", POLL=30000;
const encoder=new TextEncoder(),decoder=new TextDecoder();
let config=null,adapter=null,busy=false,pending=false,poll=null,latestRemote=null;
const $=sel=>document.querySelector(sel);
const t=key=>root.NestlingLocale?.t(key,document.documentElement.lang)||key;
const base64url=bytes=>{let s="";for(let i=0;i<bytes.length;i+=16000)s+=String.fromCharCode(...bytes.slice(i,i+16000));return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=/g,"")};
const from64=value=>{let b=value.replace(/-/g,"+").replace(/_/g,"/");return Uint8Array.from(atob(b.padEnd(Math.ceil(b.length/4)*4,"=")),c=>c.charCodeAt(0))};
const hex=bytes=>[...bytes].map(x=>x.toString(16).padStart(2,"0")).join("");
const keyBytes=()=>crypto.getRandomValues(new Uint8Array(32));
const tokenHex=()=>hex(keyBytes());
const codeFor=c=>PREFIX+"."+c.token+"."+c.secret;
function parseCode(value){const parts=value.trim().split(".");if(parts.length!==3||parts[0]!==PREFIX||!/^[a-f0-9]{64}$/.test(parts[1])||!/^[A-Za-z0-9_-]{43}$/.test(parts[2])||from64(parts[2]).length!==32)throw Error(t("syncInvalidCode"));return{token:parts[1],secret:parts[2]}}
function endpoint(raw){let u;try{u=new URL(raw.trim())}catch{throw Error(t("syncInvalidUrl"))}
if(u.protocol!=="https:"||u.username||u.password||u.search||u.hash||u.port||u.pathname!=="/"&&u.pathname!=="")throw Error(t("syncInvalidUrl"));
return u.origin+"/sync"}
function load(){try{const x=JSON.parse(localStorage.getItem(KEY)||"null");if(!x)return null;if(!/^https:\/\//.test(x.endpoint)||!/^[a-f0-9]{64}$/.test(x.token)||from64(x.secret).length!==32)return null;return x}catch{return null}}
function persist(){try{if(config)localStorage.setItem(KEY,JSON.stringify(config));else localStorage.removeItem(KEY)}catch{throw Error(t("syncStorageError"))}}
function shared(state){return{version:1,baby:state.baby||null,bedtime:state.prefs?.bedtime||"19:30",sessions:[...(state.sessions||[])].sort((a,b)=>a.start-b.start||a.id.localeCompare(b.id)),active:state.active||null}}
function stable(sharedState){return JSON.stringify(sharedState)}
async function digest(payload){const hash=await crypto.subtle.digest("SHA-256",encoder.encode(stable(payload)));return hex(new Uint8Array(hash))}
async function aes(c){return crypto.subtle.importKey("raw",from64(c.secret),{name:"AES-GCM"},false,["encrypt","decrypt"])}
async function seal(value,c){const iv=crypto.getRandomValues(new Uint8Array(12)),cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv},await aes(c),encoder.encode(stable(value)));return{version:1,iv:base64url(iv),data:base64url(new Uint8Array(cipher))}}
async function unseal(payload,c){if(payload?.version!==1||typeof payload.iv!=="string"||typeof payload.data!=="string"||payload.data.length>1200000)throw Error(t("syncDecryptFailed"));try{
const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:from64(payload.iv)},await aes(c),from64(payload.data));
const data=JSON.parse(decoder.decode(plain));
if(data.version!==1||typeof data.bedtime!=="string"||!Array.isArray(data.sessions))throw Error("Invalid payload");
return data
}catch{throw Error(t("syncDecryptFailed"))}}
async function api(method,body,revision){const headers={Authorization:"Bearer "+config.token};if(method==="PUT"){headers["Content-Type"]="application/json";headers["If-Match"]=String(revision)}
const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),12000);
try{const response=await fetch(config.endpoint,{method,headers,body:method==="PUT"?JSON.stringify(body):undefined,signal:controller.signal,cache:"no-store"});
let json={};try{json=await response.json()}catch{}
if(response.status===409){const e=Error("remote_conflict");e.conflict=true;throw e}
if(!response.ok)throw Error(t("syncNetworkError")+" ("+response.status+")");
return json
}finally{clearTimeout(timeout)}}
function status(message,problem=false){let el=$("#syncStatus");if(el){el.textContent=message;el.dataset.error=problem?"true":"false"}}
function display(){const connected=!!config;$("#syncConnectForm").hidden=connected;$("#syncConnected").hidden=!connected;
 if(connected){$("#syncEndpointView").textContent=config.endpoint.replace(/\/sync$/,"");
 const token=config.token;
 crypto.subtle.digest("SHA-256",encoder.encode(token)).then(hash=>{
   if(config?.token===token)$("#syncRoomView").textContent=t("syncRoomId")+": "+hex(new Uint8Array(hash)).slice(0,12);
 }).catch(()=>{$("#syncRoomView").textContent=""});
 }else $("#syncRoomView").textContent="";
}
async function apply(data){
 const current=adapter.getState(),expectedSnapshot=stable(shared(current));
 const candidate={...current,baby:data.baby,prefs:{...current.prefs,bedtime:data.bedtime},sessions:data.sessions,active:data.active};
 const validated=root.NestlingDB.check(candidate);
 await adapter.applyRemote(validated,expectedSnapshot);
}
function remembered(revision,data){
  // The baseline identifies deletions and edits on either parent since last sync.
  config.revision=revision;config.base=JSON.parse(JSON.stringify(data));config.fingerprint=null;persist();
}
function validateMerged(data){
  const current=adapter.getState();
  root.NestlingDB.check({...current,baby:data.baby,prefs:{...current.prefs,bedtime:data.bedtime},sessions:data.sessions,active:data.active});
  return data;
}
async function install(data){
  if(stable(shared(adapter.getState()))!==stable(data))await apply(data);
}
async function sync(){
 if(!config||busy||document.visibilityState==="hidden")return;
 busy=true;status(t("syncWorking"));
 try{
  const local=shared(adapter.getState()),initial=stable(local);
  const remote=await api("GET"),rev=remote.revision;
  if(!Number.isSafeInteger(rev)||rev<0)throw Error(t("syncNetworkError"));
  if(!rev){
   if(config.revision!==null&&config.revision!==0)throw Error(t("syncRoomMissing"));
   const result=await api("PUT",await seal(local,config),0);
   remembered(result.revision,local);latestRemote=null;$("#syncAdopt").hidden=true;status(t("syncUpToDate"));return;
  }
  if(!remote.sealed)throw Error(t("syncNetworkError"));
  const incoming=validateMerged(await unseal(remote.sealed,config));
  if(config.revision===null){
    // Joining two existing histories: only merge identical or distinct sessions.
    // Unknown modifications to a matching ID, timer or profile remain conflicts.
    let combined;
    try{combined=validateMerged(root.NestlingSyncMerge.merge(null,local,incoming))}
    catch(e){latestRemote={revision:rev,shared:incoming};$("#syncAdopt").hidden=false;status(t("syncExistingData"),true);return}
    if(initial!==stable(shared(adapter.getState())))throw Error(t("syncConflict"));
    let nextRevision=rev;
    if(stable(combined)!==stable(incoming)){
      const result=await api("PUT",await seal(combined,config),rev);nextRevision=result.revision;
    }
    await install(combined);remembered(nextRevision,combined);
    latestRemote=null;$("#syncAdopt").hidden=true;status(t("syncUpToDate"));return;
  }
  if(rev===config.revision){
    if(stable(local)===stable(incoming)){remembered(rev,incoming);status(t("syncUpToDate"));return}
    // The local snapshot must be based on the version we last synced.
    // Do not upload if another device replaced the room without advancing revision.
    if(config.base&&stable(config.base)!==stable(incoming))throw Error(t("syncConflict"));
    if(initial!==stable(shared(adapter.getState())))throw Error(t("syncConflict"));
    const result=await api("PUT",await seal(local,config),rev);
    remembered(result.revision,local);status(t("syncUpToDate"));return;
  }
  // Old installations have only a fingerprint. Upgrade safely if unchanged.
  let combined;
  if(!config.base){
    if(config.fingerprint&&await digest(local)===config.fingerprint)combined=incoming;
    else throw Error(t("syncConflict"));
  }else combined=validateMerged(root.NestlingSyncMerge.merge(config.base,local,incoming));
  if(initial!==stable(shared(adapter.getState())))throw Error(t("syncConflict"));
  let nextRevision=rev;
  if(stable(combined)!==stable(incoming)){
    const result=await api("PUT",await seal(combined,config),rev);nextRevision=result.revision;
  }
  await install(combined);remembered(nextRevision,combined);
  latestRemote=null;$("#syncAdopt").hidden=true;status(t("syncUpToDate"));
 }catch(err){
   status(err.conflict||err.message==="syncConflict"?t("syncConflict"):err.message||t("syncNetworkError"),true)
 }finally{busy=false}
}
async function adopt(){
 if(!latestRemote||!config)return;
 const existing=adapter.getState();
 if((existing.baby||existing.sessions?.length||existing.active)&&!confirm(t("syncAdoptWarning")))return;
 try{await adapter.exportBackup();await apply(latestRemote.shared);remembered(latestRemote.revision,latestRemote.shared);latestRemote=null;$("#syncAdopt").hidden=true;status(t("syncUpToDate"))}catch(err){status(err.message,true)}
}
function hookEvents(){
 $("#syncConnectForm").onsubmit=async event=>{
  event.preventDefault();const f=event.target;
  try{
   if(config)throw Error(t("syncAlreadyConnected"));
   const relay=endpoint(f.elements.relay.value);
   const entered=f.elements.code.value.trim();
   const credentials=entered?parseCode(entered):{token:tokenHex(),secret:base64url(keyBytes())};
   config={endpoint:relay,...credentials,revision:null,fingerprint:null};persist();display();
   status(entered?t("syncConnected"):t("syncRoomCreated"));
   await sync();
  }catch(err){status(err.message,true)}
 };
 $("#syncNow").onclick=()=>sync();
 $("#syncAdopt").onclick=()=>adopt();
 $("#syncCopyCode").onclick=async()=>{
  if(!config)return;
  try{await navigator.clipboard.writeText(codeFor(config));status(t("syncCodeCopied"))}
  catch{prompt(t("syncCopyManually"),codeFor(config))}
 };
 $("#syncDisconnect").onclick=()=>{
  if(!confirm(t("syncDisconnectWarning")))return;
  config=null;latestRemote=null;persist();display();status(t("syncDisconnected"));$("#syncAdopt").hidden=true;
 };
}
function start(adapt){adapter=adapt;config=load();hookEvents();display();if(config)sync();if(poll)clearInterval(poll);poll=setInterval(()=>sync(),POLL);document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")sync()})}
function localChanged(){if(config){if(pending)return;pending=true;setTimeout(()=>{pending=false;sync()},800)}}
root.NestlingSync={start,localChanged,shared,parseCode,endpoint,seal,unseal,isConnected:()=>!!config};
})(window);
