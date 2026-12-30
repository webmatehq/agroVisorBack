import {adminClient,checked,resource} from './db.js';
import {satelliteConfigured} from './config.js';
import {searchFurtherBack} from './backfill.js';
import {retryWait} from './queue.js';
import {satelliteStatistics,satelliteImage,ndviValues,ProviderError} from './providers.js';

if(!satelliteConfigured())throw new Error('Worker requiere Supabase service role y credenciales CDSE');

// Modes:
// - default (local / always-on server): loop forever, polling the queue every 5 s.
// - WORKER_DRAIN=1 (GitHub Actions / cron): schedule the daily refreshes, process every queued job (waiting for retries due within minutes), then exit.
//   WORKER_MAX_MINUTES (default 25) stops claiming new jobs before the runner's time limit.
const drain=process.env.WORKER_DRAIN==='1';
const deadline=Date.now()+Number(process.env.WORKER_MAX_MINUTES||25)*60_000;
const db=adminClient();
let running=true;let scheduled=0;let queueFailures=0;let processed=0;
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{running=false;});
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));

async function processJob(job:any){
  console.log(JSON.stringify({job_id:job.id,status:'processing',from:job.from_date,to:job.to_date}));
  try{
    const parcel=await resource(db,'parcels',job.parcel_id);
    if(parcel.geometry_version!==job.geometry_version)throw new ProviderError('La geometría ha cambiado',false);
    const rows=await satelliteStatistics(parcel.geometry_geojson,job.from_date,job.to_date);
    console.log(JSON.stringify({job_id:job.id,observations:rows.length}));
    for(const row of rows){
      let raster_path:string|null=null,ndvi_raster_path:string|null=null,bounds:number[]|null=null;
      if(row.valid_fraction>0){
        console.log(JSON.stringify({job_id:job.id,date:row.from_date,status:'downloading'}));
        // RGB photo stays rendered by Copernicus; NDVI comes as raw values the app paints itself.
        const [rgb,values]=await Promise.all([
          satelliteImage(parcel.geometry_geojson,row.from_date,row.to_date),
          ndviValues(parcel.geometry_geojson,row.from_date,row.to_date),
        ]);
        raster_path=`${job.organization_id}/${parcel.id}/${job.geometry_version}/${row.from_date}-${job.lease_token}.webp`;
        ndvi_raster_path=raster_path.replace('.webp','-ndvi-values.png');
        bounds=rgb.bounds;
        checked(await db.storage.from('ndvi-rasters').upload(raster_path,rgb.bytes,{contentType:'image/webp',upsert:true}));
        checked(await db.storage.from('ndvi-rasters').upload(ndvi_raster_path,values.bytes,{contentType:'image/png',upsert:true}));
        console.log(JSON.stringify({job_id:job.id,date:row.from_date,status:'uploaded'}));
      }
      const committed=checked(await db.rpc('commit_satellite_observation',{p_job_id:job.id,p_lease_token:job.lease_token,p_observation:{...row,raster_path,bounds,processing_version:'rgb-ndvi-v2'}}));
      if(!committed){
        const paths=[raster_path,ndvi_raster_path].filter(Boolean) as string[];
        if(paths.length)await db.storage.from('ndvi-rasters').remove(paths);
        throw new ProviderError('Trabajo caducado o geometría obsoleta',false);
      }
    }
    // Queued before this job is marked as completed, so the app can follow the search from one job to the next.
    try{const further=await searchFurtherBack(db,job);if(further)console.log(JSON.stringify({job_id:job.id,status:'searching-further-back',...further}));}
    catch{console.error(JSON.stringify({job_id:job.id,error:'No se pudo continuar la búsqueda hacia atrás'}));}
    checked(await db.rpc('complete_processing_job',{p_id:job.id,p_lease_token:job.lease_token,p_error:null,p_retry:false}));
    console.log(JSON.stringify({job_id:job.id,status:'completed'}));
  }catch(error){
    const retry=!(error instanceof ProviderError)||error.retryable;
    const message=error instanceof ProviderError?error.message:'Fallo temporal de procesamiento';
    checked(await db.rpc('complete_processing_job',{p_id:job.id,p_lease_token:job.lease_token,p_error:message,p_retry:retry}));
    console.error(JSON.stringify({job_id:job.id,error:message}));
  }
}

while(running){
  try{
    // schedule_ndvi_jobs is idempotent (one job per parcel per day), so drain runs may call it every time.
    if(process.env.NDVI_DISABLE_SCHEDULER!=='1' && Date.now()-scheduled>3600000){
      const created=checked(await db.rpc('schedule_ndvi_jobs'));
      scheduled=Date.now();
      if(drain)console.log(JSON.stringify({scheduled:created}));
    }
    if(drain && Date.now()>deadline){console.log(JSON.stringify({status:'deadline',processed}));break;}
    const job=checked(await db.rpc('claim_processing_job'));
    queueFailures=0;
    if(!job?.id){
      if(drain){
        const wait=await retryWait(db,deadline);
        if(wait===null){console.log(JSON.stringify({status:'queue-empty',processed}));break;}
        console.log(JSON.stringify({status:'waiting-retry',seconds:Math.round(wait/1000)}));
        await sleep(wait);continue;
      }
      await sleep(5000);continue;
    }
    await processJob(job);processed++;
  }catch{
    queueFailures++;
    console.error('Worker no pudo consultar la cola; reintentando');
    if(drain && queueFailures>=3){console.error('Worker abandona tras 3 fallos consecutivos de la cola');process.exitCode=1;break;}
    await sleep(10000);
  }
}
