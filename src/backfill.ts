import type {SupabaseClient} from '@supabase/supabase-js';
import {checked} from './db.js';

const DAY=86400000;
const iso=(ms:number)=>new Date(ms).toISOString().slice(0,10);
/** How far back the search for a clear image goes, in days. */
export const LOOKBACK_DAYS=365;

/** The period right before `from`, back to the start of its calendar month; null once it is older than the limit. */
export function previousWindow(from:string,now=new Date()){
  const end=Date.parse(from)-DAY;
  if(end<Date.parse(iso(now.getTime()))-LOOKBACK_DAYS*DAY)return null;
  const to=iso(end);
  return{from:to.slice(0,8)+'01',to};
}

/**
 * When a parcel still has no clear image carrying every index, queues the period before the one just read. Each job
 * calls it again, so the search walks back month by month and stops at the first clear image or at the limit.
 * Whole months are read once per contour: the ones already read are skipped, so daily runs do not repeat them.
 */
export async function searchFurtherBack(db:SupabaseClient,job:any,now=new Date()){
  const clear=checked(await db.from('satellite_observations').select('id').eq('parcel_id',job.parcel_id).eq('geometry_version',job.geometry_version).eq('processing_version','rgb-ndvi-v2').eq('quality','valid').not('indices->ndmi->>mean','is',null).not('indices->ndre->>mean','is',null).limit(1)) as any[];
  if(clear.length)return null;
  const jobs=checked(await db.from('processing_jobs').select('id,from_date,to_date,status').eq('parcel_id',job.parcel_id).eq('geometry_version',job.geometry_version)) as any[];
  // Another reading of this contour is already waiting or running; it will continue the search itself.
  if(jobs.some(j=>j.id!==job.id&&['queued','processing'].includes(j.status)))return null;
  let window=previousWindow(job.from_date,now);
  while(window&&jobs.some(j=>j.from_date===window!.from&&j.to_date===window!.to))window=previousWindow(window.from,now);
  if(!window)return null;
  checked(await db.from('processing_jobs').upsert({organization_id:job.organization_id,parcel_id:job.parcel_id,geometry_version:job.geometry_version,from_date:window.from,to_date:window.to},{onConflict:'parcel_id,geometry_version,type,from_date,to_date',ignoreDuplicates:true}).select('id'));
  return window;
}
