import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";
import { TextEncoder, TextDecoder } from "node:util";
const source=readFileSync(new URL("../sync.js",import.meta.url),"utf8");
const store=new Map();
const window={};
const doc={documentElement:{lang:"en"},visibilityState:"hidden",querySelector:()=>({hidden:false,value:"",textContent:"",addEventListener(){}}),addEventListener(){}};
const context={
 window,document:doc,crypto:webcrypto,TextEncoder,TextDecoder,Uint8Array,JSON,Number,Array,Object,Date,
 btoa:s=>Buffer.from(s,"binary").toString("base64"),atob:s=>Buffer.from(s,"base64").toString("binary"),
 localStorage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
 setTimeout,clearTimeout,setInterval:()=>1,clearInterval:()=>{},
 URL,console,fetch:()=>{throw Error("unexpected network call")},
 navigator:{clipboard:{writeText:async()=>{}}},prompt:()=>{},confirm:()=>true
};
runInNewContext(source,context);
const sync=window.NestlingSync;
function config(){return{token:"a".repeat(64),secret:Buffer.alloc(32,7).toString("base64url")}}
const snap={version:1,baby:{name:"Sample",dob:"2026-03-01"},bedtime:"19:30",sessions:[{id:"s",start:100000,end:200000}],active:null};
test("pairing-code format validates both 256-bit secrets",()=>{
 const c=config(),parsed=sync.parseCode("NESTLING1."+c.token+"."+c.secret);
 assert.equal(parsed.token,c.token);assert.equal(parsed.secret,c.secret);
 assert.throws(()=>sync.parseCode("NESTLING1."+"a".repeat(64)+".wrong"));
 assert.throws(()=>sync.parseCode("BAD."+c.token+"."+c.secret));
});
test("relay URL must be HTTPS, origin only",()=>{
 assert.equal(sync.endpoint("https://example.workers.dev"),"https://example.workers.dev/sync");
 assert.throws(()=>sync.endpoint("http://example.workers.dev"));
 assert.throws(()=>sync.endpoint("https://example.workers.dev/path"));
 assert.throws(()=>sync.endpoint("https://user:pass@example.workers.dev"));
});
test("sync snapshot avoids transferring per-device preferences",()=>{
 const state={baby:snap.baby,sessions:snap.sessions,active:null,prefs:{bedtime:"19:30",reminder:30,language:"ru",backupReminder:"daily"}};
 const shared=sync.shared(state);
 assert.equal(shared.bedtime,"19:30");assert.equal(shared.sessions.length,1);
 assert.equal(Object.hasOwn(shared,"prefs"),false);
 assert.equal(JSON.stringify(shared).includes("language"),false);
});
test("encrypted snapshots round trip without exposing baby names or birthdays",async()=>{
 const c=config(),sealed=await sync.seal(snap,c);
 assert.equal(sealed.version,1);assert.equal(typeof sealed.data,"string");
 assert.equal(JSON.stringify(sealed).includes("Sample"),false);
 const restored=await sync.unseal(sealed,c);
 assert.equal(restored.baby.name,"Sample");
 assert.equal(restored.sessions.length,1);
});
test("incorrect key or modified ciphertext fails authentication",async()=>{
 const c=config(),sealed=await sync.seal(snap,c);
 const wrong={...c,secret:Buffer.alloc(32,8).toString("base64url")};
 await assert.rejects(sync.unseal(sealed,wrong));
 const changed={...sealed,data:"A"+sealed.data.slice(1)};
 await assert.rejects(sync.unseal(changed,c));
});
