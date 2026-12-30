import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';

const id='11111111-1111-4111-8111-111111111111';
const geometry={type:'Polygon',coordinates:[[[-79.7,-1.8],[-79.69,-1.8],[-79.69,-1.81],[-79.7,-1.8]]]};
const moved={type:'Polygon',coordinates:[[[-79.7,-1.8],[-79.68,-1.8],[-79.69,-1.81],[-79.7,-1.8]]]};

test('saving a parcel queues its first reading only when the contour is new', async () => {
  const enqueued:any[]=[];let enqueueFails=false;
  const parcel={id,organization_id:id,farm_id:id,name:'Lote',geometry_geojson:geometry,geometry_version:1};
  // Minimal Supabase stand-in: auth, parcels, save_parcel (bumps the version when the contour changes) and enqueue_ndvi.
  const server=createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;const body=raw?JSON.parse(raw):null;const url=req.url||'';
    const send=(status:number,value:unknown)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value));};
    if(url.startsWith('/auth/v1/user'))return send(200,{id,email:'t@example.invalid',aud:'authenticated'});
    if(url.includes('/rpc/save_parcel'))return send(200,{...parcel,name:body.p_name,geometry_version:body.p_id&&JSON.stringify(body.p_geometry)!==JSON.stringify(geometry)?2:1});
    if(url.includes('/rpc/enqueue_ndvi')){if(enqueueFails)return send(500,{message:'boom'});enqueued.push(body);return send(200,{id,status:'queued'});}
    if(url.includes('/processing_jobs'))return send(200,[{id,status:'queued'}]);
    if(url.includes('/satellite_observations'))return send(200,[]);
    if(url.includes('/parcels'))return send(200,req.headers.accept?.includes('pgrst.object')?parcel:[parcel]);
    send(404,{message:url});
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  Object.assign(process.env,{SUPABASE_URL:`http://127.0.0.1:${(server.address() as AddressInfo).port}`,SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'service',CDSE_CLIENT_ID:'x',CDSE_CLIENT_SECRET:'x',GH_DISPATCH_TOKEN:''});
  const {buildApp}=await import('../src/app.js');const app=await buildApp();
  const call=(method:'GET'|'POST'|'PATCH',url:string,payload?:any)=>app.inject({method,url:'/api/v1'+url,headers:{authorization:'Bearer t'},payload});
  try{
    const body={organization_id:id,farm_id:id,name:'Lote',geometry};
    assert.equal((await call('POST','/parcels',body)).statusCode,201);
    assert.equal(enqueued.length,1);
    assert.equal(Date.parse(enqueued[0].p_to)-Date.parse(enqueued[0].p_from),90*86400000);
    assert.equal((await call('PATCH','/parcels/'+id,{name:'Otro nombre',geometry})).statusCode,200);
    assert.equal(enqueued.length,1,'renaming must not queue a reading');
    assert.equal((await call('PATCH','/parcels/'+id,{geometry:moved})).statusCode,200);
    assert.equal(enqueued.length,2,'a new contour must queue a reading');
    assert.equal((await call('GET',`/parcels/${id}/ndvi`)).json().job.status,'queued');
    enqueueFails=true;
    assert.equal((await call('POST','/parcels',body)).statusCode,201,'a queue failure must not lose the parcel');
  }finally{await app.close();server.closeAllConnections();server.close();}
});
