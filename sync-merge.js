/* Conservative, deterministic three-way merge of encrypted Nestling family snapshots.
   No silent resolution of concurrent edits to the same field or sleep session. */
(function(root){
"use strict";
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const conflict=()=>{throw new Error("syncConflict")};
function field(base,local,remote){
  if(equal(local,remote))return local;
  if(equal(local,base))return remote;
  if(equal(remote,base))return local;
  return conflict();
}
function merge(base,local,remote){
  // base=null means a device is joining an existing family for the first time.
  // Do not infer deletions without a verified common ancestor.
  const joining=base===null;
  const baby=joining ? (equal(local.baby,remote.baby)?local.baby:
    local.baby===null?remote.baby:remote.baby===null?local.baby:conflict()) : field(base.baby,local.baby,remote.baby);
  const bedtime=joining ? (local.bedtime===remote.bedtime?local.bedtime:
    local.bedtime==="19:30"?remote.bedtime:remote.bedtime==="19:30"?local.bedtime:conflict()) : field(base.bedtime,local.bedtime,remote.bedtime);
  const active=joining ? (equal(local.active,remote.active)?local.active:
    local.active===null?remote.active:remote.active===null?local.active:conflict()) : field(base.active,local.active,remote.active);
  const b=new Map((base?.sessions||[]).map(s=>[s.id,s]));
  const l=new Map(local.sessions.map(s=>[s.id,s]));
  const r=new Map(remote.sessions.map(s=>[s.id,s]));
  const merged=[];
  for(const id of new Set([...b.keys(),...l.keys(),...r.keys()])){
    const bv=b.get(id),lv=l.get(id),rv=r.get(id);
    let next;
    if(joining){
      if(lv&&rv&&!equal(lv,rv))conflict();
      next=lv||rv;
    }else{
      // undefined represents a removed session. Deletion wins only when the
      // other parent has not changed that session relative to common base.
      next=field(bv,lv,rv);
    }
    if(next!==undefined)merged.push(next);
  }
  merged.sort((x,y)=>x.start-y.start||x.id.localeCompare(y.id));
  // Caller must run NestlingDB.check to reject overlapping or invalid sessions.
  return {version:1,baby,bedtime,sessions:merged,active};
}
root.NestlingSyncMerge={merge};
})(globalThis);
