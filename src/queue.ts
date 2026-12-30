import type {SupabaseClient} from '@supabase/supabase-js';
import {checked} from './db.js';

/** Longest a finished drain run stays up for a retry; later ones are left to the next scheduled run. */
export const MAX_RETRY_WAIT=5*60_000;
/** While waiting, the queue is checked at least this often, so new requests are not held up. */
const POLL=15_000;

/**
 * With nothing left to claim, how long to wait before looking again because a failed job is due for a retry soon.
 * Null when no retry is due within MAX_RETRY_WAIT or before the run's deadline.
 */
export async function retryWait(db:SupabaseClient,deadline:number,now=Date.now()){
  const next=checked(await db.from('processing_jobs').select('available_at').eq('status','queued').lt('attempts',5).order('available_at').limit(1)) as any[];
  if(!next.length)return null;
  const due=Date.parse(next[0].available_at);
  if(due-now>MAX_RETRY_WAIT||due>=deadline)return null;
  return Math.max(1000,Math.min(POLL,due-now+500));
}
