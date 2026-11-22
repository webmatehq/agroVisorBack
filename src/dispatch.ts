import {config} from './config.js';

/**
 * Asks GitHub Actions to run the NDVI worker now, so a queued refresh does not wait
 * for the next scheduled run. Optional: does nothing unless GH_DISPATCH_TOKEN and GH_REPO are set.
 * Fire-and-forget; a failed dispatch is logged and the scheduled run still drains the queue.
 */
let lastDispatch=0;
export function dispatchWorker(log:{warn:(o:object,msg:string)=>void}){
  if(!config.ghToken||!config.ghRepo)return;
  // The workflow runs one at a time; one dispatch per minute is plenty.
  if(Date.now()-lastDispatch<60_000)return;
  lastDispatch=Date.now();
  fetch(`https://api.github.com/repos/${config.ghRepo}/actions/workflows/${config.ghWorkflow}/dispatches`,{
    method:'POST',
    headers:{Authorization:`Bearer ${config.ghToken}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'surcovisor-api'},
    body:JSON.stringify({ref:config.ghRef}),
  }).then(r=>{if(!r.ok)log.warn({status:r.status},'No se pudo lanzar el worker en GitHub Actions');})
    .catch(()=>log.warn({},'No se pudo lanzar el worker en GitHub Actions'));
}
