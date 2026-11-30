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
function display(){const connected=!!config;$("#syncConnectForm").hidden=connected;$("#syncConnected").hidden=!connected;if(connected)$("#syncEndpointView").textContent=config.endpoint.replace(/\/sync$/,"");}
async function apply(data){
 const current=adapter.getState(),expectedSnapshot=stable(shared(current));
 const candidate={...current,baby:data.baby,prefs:{...current.prefs,bedtime:data.bedtime},sessions:data.sessions,active:data.active};
 const validated=root.NestlingDB.check(candidate);
 await adapter.applyRemote(validated,expectedSnapshot);
}
async function sync(){
 if(!config||busy||document.visibilityState==="hidden")return;
 busy=true;status(t("syncWorking"));
 try{
  const local=shared(adapter.getState()),fingerprint=await digest(local);
  const remote=await api("GET"),rev=remote.revision;
  if(!Number.isSafeInteger(rev)||rev<0)throw Error(t("syncNetworkError"));
  if(!rev){
   if(config.revision!==null&&config.revision!==0)throw Error(t("syncRoomMissing"));
   const result=await api("PUT",await seal(local,config),0);
   config.revision=result.revision;config.fingerprint=fingerprint;persist();latestRemote=null;status(t("syncUpToDate"));return;
  }
  if(!remote.sealed)throw Error(t("syncNetworkError"));
  const incoming=await unseal(remote.sealed,config);
  // Validation before writing, including rejecting overlaps and corrupted sessions.
  root.NestlingDB.check({...adapter.getState(),baby:incoming.baby,prefs:{...adapter.getState().prefs,bedtime:incoming.bedtime},sessions:incoming.sessions,active:incoming.active});
  if(config.revision===null){
    if(fingerprint===await digest(incoming)){config.revision=rev;config.fingerprint=fingerprint;persist();status(t("syncUpToDate"));return}
    const empty=!local.baby&&!local.sessions.length&&!local.active;
    if(!empty){latestRemote={revision:rev,shared:incoming};status(t("syncExistingData"),true);$("#syncAdopt").hidden=false;return;}
    if(fingerprint!==await digest(shared(adapter.getState())))throw Error(t("syncConflict"));
    await apply(incoming);
    config.revision=rev;config.fingerprint=await digest(incoming);persist();status(t("syncUpToDate"));return;
  }
  if(rev!==config.revision){
    if(fingerprint===await digest(incoming)){config.revision=rev;config.fingerprint=fingerprint;persist();status(t("syncUpToDate"));return}
    if(fingerprint!==config.fingerprint){latestRemote={revision:rev,shared:incoming};status(t("syncConflict"),true);return}
    if(fingerprint!==await digest(shared(adapter.getState())))throw Error(t("syncConflict"));
    await apply(incoming);config.revision=rev;config.fingerprint=await digest(incoming);persist();status(t("syncUpToDate"));return;
  }
  if(fingerprint===config.fingerprint){status(t("syncUpToDate"));return}
  const out=await api("PUT",await seal(local,config),rev);config.revision=out.revision;config.fingerprint=fingerprint;persist();status(t("syncUpToDate"));
 }catch(err){status(err.conflict?t("syncConflict"):err.message||t("syncNetworkError"),true)}
 finally{busy=false;}
}
async function adopt(){
 if(!latestRemote||!config)return;
 const existing=adapter.getState();
 if((existing.baby||existing.sessions?.length||existing.active)&&!confirm(t("syncAdoptWarning")))return;
 try{await adapter.exportBackup();await apply(latestRemote.shared);config.revision=latestRemote.revision;config.fingerprint=await digest(latestRemote.shared);persist();latestRemote=null;$("#syncAdopt").hidden=true;status(t("syncUpToDate"))}catch(err){status(err.message,true)}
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
