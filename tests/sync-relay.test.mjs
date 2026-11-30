import test from "node:test";
import assert from "node:assert/strict";
import worker from "../sync-relay/worker.js";
import {webcrypto} from "node:crypto";
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const token="a".repeat(64),origin="https://romanmamrukov.github.io",url="https://sync.example.workers.dev/sync";
const sealed={version:1,iv:"ABCDEFGHIJKLMNOP",data:"YWJjZA"};
function fixture(){
 const rows=new Map();
 const db={prepare(sql){return{args:[],bind(...args){this.args=args;return this},
 async first(){const row=rows.get(this.args[0]);return row?{revision:row.revision,ciphertext:row.ciphertext}:null},
 async run(){
  if(sql.startsWith("INSERT")){const [key,body]=this.args;if(rows.has(key))return{meta:{changes:0}};rows.set(key,{revision:1,ciphertext:body});return{meta:{changes:1}}}
  if(sql.startsWith("UPDATE")){const [body,key,rev]=this.args;const row=rows.get(key);if(!row||row.revision!==rev)return{meta:{changes:0}};row.revision++;row.ciphertext=body;return{meta:{changes:1}}}
  throw Error("Unexpected query");
 }}}}};
 const env={DB:db,ALLOWED_ORIGIN:origin};
 async function call(method,{body,rev,originHeader=origin,auth=token}={}){
 const headers={"Origin":originHeader,Authorization:"Bearer "+auth};
 if(rev!==undefined)headers["If-Match"]=String(rev);
 if(body!==undefined)headers["Content-Type"]="application/json";
 return worker.fetch(new Request(url,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}),env);
 }
 return{call,rows};
}
test("relay only accepts the configured browser origin and room token",async()=>{
 const x=fixture();
 assert.equal((await x.call("GET",{originHeader:"https://evil.example"})).status,403);
 assert.equal((await x.call("GET",{auth:"not-a-token"})).status,401);
 assert.equal((await x.call("GET")).status,200);
});
test("relay requires If-Match on all writes",async()=>{
 const x=fixture();
 assert.equal((await x.call("PUT",{body:sealed})).status,400);
});
test("encrypted snapshot revision checks prevent stale overwrites",async()=>{
 const x=fixture();
 const created=await x.call("PUT",{body:sealed,rev:0});
 assert.equal(created.status,200);assert.equal((await created.json()).revision,1);
 const downloaded=await x.call("GET");assert.equal(downloaded.status,200);
 const snapshot=await downloaded.json();assert.equal(snapshot.revision,1);assert.deepEqual(snapshot.sealed,sealed);
 assert.equal((await x.call("PUT",{body:sealed,rev:0})).status,409);
 const updated=await x.call("PUT",{body:sealed,rev:1});assert.equal(updated.status,200);assert.equal((await updated.json()).revision,2);
 assert.equal((await x.call("PUT",{body:sealed,rev:1})).status,409);
});
test("relay rejects plaintext and malformed envelopes",async()=>{
 const x=fixture();
 assert.equal((await x.call("PUT",{body:{baby:{name:"private"},sessions:[]},rev:0})).status,400);
});
test("preflight responds only to the authorized site",async()=>{
 const x=fixture();
 const good=await x.call("OPTIONS");assert.equal(good.status,204);assert.equal(good.headers.get("Access-Control-Allow-Origin"),origin);
 const bad=await x.call("OPTIONS",{originHeader:"https://evil.example"});assert.equal(bad.status,403);
});
