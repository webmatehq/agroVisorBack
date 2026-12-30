import test from 'node:test';
import assert from 'node:assert/strict';
import {previousWindow,searchFurtherBack} from '../src/backfill.js';

const now=new Date('2026-12-30T17:00:00Z');
const job={id:'j1',organization_id:'o',parcel_id:'p',geometry_version:1,from_date:'2026-11-30',to_date:'2026-12-30'};

/** Minimal PostgREST stand-in: filters are ignored, each table answers with the given rows. */
function fakeDb(clear:any[],jobs:any[]){
  const inserted:any[]=[];
  const from=(table:string)=>{
    const rows=table==='processing_jobs'?jobs:clear;let data:any=rows;
    const q:any={then:(ok:any,ko:any)=>Promise.resolve({data,error:null}).then(ok,ko)};
    for(const m of ['select','eq','not','limit'])q[m]=()=>q;
    q.upsert=(row:any)=>{inserted.push(row);data=[{id:'new'}];return q;};
    return q;
  };
  return{db:{from} as any,inserted};
}

test('previousWindow walks back by calendar month and stops after a year',()=>{
  assert.deepEqual(previousWindow('2026-11-30',now),{from:'2026-11-01',to:'2026-11-29'});
  assert.deepEqual(previousWindow('2026-11-01',now),{from:'2026-10-01',to:'2026-10-31'});
  assert.deepEqual(previousWindow('2026-01-01',now),{from:'2025-12-01',to:'2025-12-31'});
  assert.equal(previousWindow('2025-12-01',now),null);
});

test('queues the previous period when there is no clear image',async()=>{
  const{db,inserted}=fakeDb([],[{...job,status:'processing'}]);
  assert.deepEqual(await searchFurtherBack(db,job,now),{from:'2026-11-01',to:'2026-11-29'});
  assert.equal(inserted.length,1);
  assert.equal(inserted[0].geometry_version,1);
});

test('stops when a clear image exists or another reading is pending',async()=>{
  const found=fakeDb([{id:'obs'}],[]);
  assert.equal(await searchFurtherBack(found.db,job,now),null);
  const pending=fakeDb([],[{id:'j2',status:'queued',from_date:'2026-10-01',to_date:'2026-12-30'}]);
  assert.equal(await searchFurtherBack(pending.db,job,now),null);
  assert.equal(found.inserted.length+pending.inserted.length,0);
});

test('skips months already read and ends when the whole year is covered',async()=>{
  const done:any[]=[];let window=previousWindow(job.from_date,now);
  while(window){done.push({id:window.from,status:'completed',from_date:window.from,to_date:window.to});window=previousWindow(window.from,now);}
  const partial=fakeDb([],done.slice(0,2));
  assert.deepEqual(await searchFurtherBack(partial.db,job,now),{from:'2026-09-01',to:'2026-09-30'});
  const all=fakeDb([],done);
  assert.equal(await searchFurtherBack(all.db,job,now),null);
  assert.equal(all.inserted.length,0);
});
