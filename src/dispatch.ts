import {config} from './config.js';

/**
 * Asks GitHub Actions to run the NDVI worker now, so a queued refresh does not wait
 * for the next scheduled run. Optional: does nothing unless GH_DISPATCH_TOKEN is set (GH_REPO defaults to webmatehq/agroVisorBack).
 * Fire-and-forget; a failed dispatch is logged and the scheduled run still drains the queue.
 */
let lastDispatch=0;
export function dispatchWorker(log:{warn:(o:object,msg:string)=>void,info?:(o:object,msg:string)=>void}){
  if(!config.ghToken){log.warn({},'GH_DISPATCH_TOKEN no está configurado: el trabajo espera al siguiente run programado');return;}
  // The workflow runs one at a time; one dispatch per minute is plenty.
  if(Date.now()-lastDispatch<60_000)return;
  lastDispatch=Date.now();
  fetch(`https://api.github.com/repos/${config.ghRepo}/actions/workflows/${config.ghWorkflow}/dispatches`,{
    method:'POST',
    headers:{Authorization:`Bearer ${config.ghToken}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'surcovisor-api'},
    body:JSON.stringify({ref:config.ghRef}),
  }).then(async r=>{if(r.ok)log.info?.({repo:config.ghRepo},'Worker lanzado en GitHub Actions');else log.warn({status:r.status,repo:config.ghRepo,body:(await r.text().catch(()=>'')).slice(0,200)},'No se pudo lanzar el worker en GitHub Actions');})
    .catch(()=>log.warn({},'No se pudo lanzar el worker en GitHub Actions'));
}
