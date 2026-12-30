import test from 'node:test';
import assert from 'node:assert/strict';
import {retryWait} from '../src/queue.js';

const now=Date.parse('2026-12-25T22:24:10Z');const deadline=now+20*60_000;
function fakeDb(rows:any[]){const q:any={then:(ok:any,ko:any)=>Promise.resolve({data:rows,error:null}).then(ok,ko)};for(const m of ['select','eq','lt','order','limit'])q[m]=()=>q;return{from:()=>q} as any;}
const due=(ms:number)=>fakeDb([{available_at:new Date(now+ms).toISOString()}]);

test('a drain run waits for a retry due soon, polling meanwhile',async()=>{
  assert.equal(await retryWait(due(60_000),deadline,now),15_000);
  assert.equal(await retryWait(due(5_000),deadline,now),5_500);
  assert.equal(await retryWait(due(-10),deadline,now),1000);
});
test('a drain run ends when nothing is due soon',async()=>{
  assert.equal(await retryWait(fakeDb([]),deadline,now),null);
  assert.equal(await retryWait(due(8*60_000),deadline,now),null);
  assert.equal(await retryWait(due(60_000),now+30_000,now),null);
});
