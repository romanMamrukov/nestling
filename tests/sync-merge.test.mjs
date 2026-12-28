import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const ctx={};vm.runInNewContext(readFileSync(new URL('../sync-merge.js',import.meta.url),'utf8'),ctx);
const {merge}=ctx.NestlingSyncMerge;
const s=(id,start)=>({id,start,end:start+100});
const snap=(sessions=[],extra={})=>({version:1,baby:{name:'Child',dob:'2026-04-01'},bedtime:'19:30',sessions,active:null,...extra});
const ids=result=>result.sessions.map(s=>s.id).join(',');
test('joining an existing room preserves an additional local session',()=>{
  assert.equal(ids(merge(null,snap([s('a',100),s('b',300)]),snap([s('a',100)]))),'a,b');
});
test('joining with different additions retains both',()=>{
  assert.equal(ids(merge(null,snap([s('a',100),s('b',300)]),snap([s('a',100),s('c',500)]))),'a,b,c');
});
test('same session edited differently refuses silent overwrite',()=>{
  assert.throws(()=>merge(null,snap([s('a',100)]),snap([s('a',200)])),/syncConflict/);
});
test('concurrent independent additions merge',()=>{
  assert.equal(ids(merge(snap([s('a',100)]),snap([s('a',100),s('b',300)]),snap([s('a',100),s('c',500)]))),'a,b,c');
});
test('deletion on one device and untouched on other retains deletion',()=>{
  assert.equal(ids(merge(snap([s('a',100)]),snap([]),snap([s('a',100)]))),'');
});
test('deletion versus edit is conflict',()=>{
  assert.throws(()=>merge(snap([s('a',100)]),snap([]),snap([s('a',200)])),/syncConflict/);
});
test('same edit on both parents is accepted',()=>{
  assert.equal(ids(merge(snap([s('a',100)]),snap([s('a',200)]),snap([s('a',200)]))),'a');
});
test('separate updates to profile and sessions merge',()=>{
  const result=merge(snap([s('a',100)]),snap([s('a',100)],{bedtime:'20:00'}),snap([s('a',100),s('b',300)]));
  assert.equal(result.bedtime,'20:00');assert.equal(ids(result),'a,b');
});
test('concurrent changes to active timer conflict',()=>{
  assert.throws(()=>merge(snap(),snap([],{active:{start:10}}),snap([],{active:{start:20}})),/syncConflict/);
});
test('joining compatible profile with blank device succeeds',()=>{
  const remote=snap([s('a',100)]);const blank={version:1,baby:null,bedtime:'19:30',sessions:[],active:null};
  assert.equal(ids(merge(null,blank,remote)),'a');
});
