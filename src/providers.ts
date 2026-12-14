import {config} from './config.js';
export class ProviderError extends Error {constructor(message:string,public retryable=true){super(message);}}
export async function request(url:string,options:RequestInit={}){const response=await fetch(url,{...options,signal:AbortSignal.timeout(60000)});if(!response.ok)throw new ProviderError(`Proveedor respondió HTTP ${response.status}`,response.status===429||response.status>=500);return response;}
export async function weather(farm:any,pastDays=0){const url=new URL(config.weatherKey?'https://customer-api.open-meteo.com/v1/forecast':'https://api.open-meteo.com/v1/forecast');for(const[k,v]of Object.entries({latitude:farm.latitude,longitude:farm.longitude,timezone:farm.timezone,current:'temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m',daily:'temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,weather_code,wind_speed_10m_max',forecast_days:7,past_days:pastDays,...(config.weatherKey?{apikey:config.weatherKey}:{})}))url.searchParams.set(k,String(v));return(await request(url.toString())).json();}
const valid='s.dataMask && [4,5,6].includes(s.SCL) && (s.B08+s.B04)>0';
/** Normalised difference of two bands, 0 when both are zero. */
const nd='function nd(a,b){return (a+b)>0?(a-b)/(a+b):0;}';
export const STAT_SCRIPT=`//VERSION=3
// Output "ndvi" carries three bands: B0 = NDVI (B08/B04), B1 = NDMI moisture (B08/B11), B2 = NDRE chlorophyll (B08/B05).
function setup(){return {input:[{bands:["B04","B05","B08","B11","SCL","dataMask"]}],output:[{id:"ndvi",bands:3,sampleType:"FLOAT32"},{id:"available",bands:1,sampleType:"FLOAT32"},{id:"dataMask",bands:["ndvi","available"]}]};}
${nd}
function evaluatePixel(s){let ok=${valid};return {ndvi:ok?[nd(s.B08,s.B04),nd(s.B08,s.B11),nd(s.B08,s.B05)]:[0,0,0],available:[1],dataMask:[ok?1:0,s.dataMask]};}`;
export const IMAGE_SCRIPT=`//VERSION=3
function setup(){return {input:["B02","B03","B04","B08","SCL","dataMask"],output:{bands:4}};}
function evaluatePixel(s){if(!(${valid}))return [0,0,0,0];return [Math.pow(s.B04*2.5,0.8),Math.pow(s.B03*2.5,0.8),Math.pow(s.B02*2.5,0.8),1];}`;
export const NDVI_IMAGE_SCRIPT=`//VERSION=3
function setup(){return {input:["B04","B08","SCL","dataMask"],output:{bands:4}};}
function evaluatePixel(s){if(!(${valid}))return [0,0,0,0];let n=(s.B08-s.B04)/(s.B08+s.B04);let t=Math.max(0,Math.min(1,(n+0.2)/1.0));return [1-t,0.2+0.6*t,0.1,1];}`;
/**
 * Raw index values per pixel, no colours, as an RGBA PNG: R = NDVI, G = NDMI, B = NDRE, each round((v + 1) * 127.5)
 * (0..255, step ≈ 0.008); A = 255 where the pixel is valid (cloud/shadow/no-data → 0). The app paints it itself.
 */
export const NDVI_VALUE_SCRIPT=`//VERSION=3
function setup(){return {input:["B04","B05","B08","B11","SCL","dataMask"],output:{bands:4,sampleType:"UINT8"}};}
${nd}
function q(v){return Math.round((Math.max(-1,Math.min(1,v))+1)*127.5);}
function evaluatePixel(s){if(!(${valid}))return [0,0,0,0];return [q(nd(s.B08,s.B04)),q(nd(s.B08,s.B11)),q(nd(s.B08,s.B05)),255];}`;
let token='';let expires=0;
async function accessToken(){if(Date.now()<expires)return token;const response=await request('https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'client_credentials',client_id:config.cdseId,client_secret:config.cdseSecret})});const data=await response.json() as any;token=data.access_token;expires=Date.now()+(data.expires_in-60)*1000;return token;}
export function parseStatistics(items:any[]){return items.map(item=>{const band=item.outputs?.ndvi?.bands?.B0;const stats=band?.stats;const available=item.outputs?.available?.bands?.B0?.stats;const validCount=Math.max(0,(stats?.sampleCount||0)-(stats?.noDataCount||0));const availableCount=Math.max(0,(available?.sampleCount||0)-(available?.noDataCount||0));const validFraction=availableCount?Math.max(0,Math.min(1,validCount/availableCount)):0;const finite=(v:any)=>Number.isFinite(v)?v:null;const hist=(b:any)=>{const bins=b?.histogram?.bins;return Array.isArray(bins)?bins.map((bin:any)=>({low:finite(bin.lowEdge),high:finite(bin.highEdge),count:finite(bin.count)})):null;};const histogram=hist(band);const summary=(b:any)=>b?.stats?{mean:finite(b.stats.mean),min:finite(b.stats.min),max:finite(b.stats.max),stddev:finite(b.stats.stDev),median:finite(b.stats.percentiles?.['50.0']),histogram:hist(b)}:null;const ndmi=summary(item.outputs?.ndvi?.bands?.B1),ndre=summary(item.outputs?.ndvi?.bands?.B2);return{from_date:item.interval.from.slice(0,10),to_date:new Date(Date.parse(item.interval.to)-1).toISOString().slice(0,10),ndvi_mean:finite(stats?.mean),ndvi_min:finite(stats?.min),ndvi_max:finite(stats?.max),ndvi_stddev:finite(stats?.stDev),ndvi_median:finite(stats?.percentiles?.['50.0']),ndvi_histogram:histogram,indices:ndmi||ndre?{ndmi,ndre}:null,valid_fraction:validFraction,quality:validFraction===0?'no_data':validFraction>=config.validThreshold?'valid':'low_coverage'};});}
export function geometryBounds(geometry:any){const points=geometry.type==='Polygon'?geometry.coordinates.flat():geometry.coordinates.flat(2);const xs=points.map((p:number[])=>p[0]),ys=points.map((p:number[])=>p[1]);return[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];}
export async function satelliteStatistics(geometry:any,from:string,to:string){const body={input:{bounds:{geometry,properties:{crs:'http://www.opengis.net/def/crs/EPSG/0/4326'}},data:[{type:'sentinel-2-l2a',dataFilter:{mosaickingOrder:'leastCC'}}]},aggregation:{timeRange:{from:from+'T00:00:00Z',to:new Date(Date.parse(to)+86400000).toISOString()},aggregationInterval:{of:'P1D'},resx:0.0001,resy:0.0001,evalscript:STAT_SCRIPT},calculations:{ndvi:{statistics:{default:{percentiles:{k:[50]}}},histograms:{default:{nBins:20,lowEdge:-1.000001,highEdge:1.000001}}}}};const response=await request('https://sh.dataspace.copernicus.eu/api/v1/statistics',{method:'POST',headers:{Authorization:`Bearer ${await accessToken()}`,'content-type':'application/json'},body:JSON.stringify(body)});const data=await response.json() as any;if(data.error)throw new ProviderError('El proveedor no pudo calcular estadísticas');return parseStatistics(data.data||[]);}
export async function satelliteImage(geometry:any,from:string,to:string,evalscript=IMAGE_SCRIPT){const bounds=geometryBounds(geometry);const [x1,y1,x2,y2]=bounds;const aspect=Math.max(.02,Math.min(50,(x2-x1)*Math.cos((y1+y2)/2*Math.PI/180)/(y2-y1)));const baseSize=1024;const width=aspect>=1?baseSize:Math.max(1,Math.round(baseSize*aspect));const height=aspect>=1?Math.max(1,Math.round(baseSize/aspect)):baseSize;const body={input:{bounds:{bbox:bounds,geometry,properties:{crs:'http://www.opengis.net/def/crs/EPSG/0/4326'}},data:[{type:'sentinel-2-l2a',dataFilter:{timeRange:{from:from+'T00:00:00Z',to:new Date(Date.parse(to)+86400000).toISOString()},mosaickingOrder:'leastCC'},processing:{upsampling:'BICUBIC',downsampling:'BILINEAR'}}]},output:{width,height,responses:[{identifier:'default',format:{type:'image/webp'}}]},evalscript};const response=await request('https://sh.dataspace.copernicus.eu/api/v1/process',{method:'POST',headers:{Authorization:`Bearer ${await accessToken()}`,'content-type':'application/json'},body:JSON.stringify(body)});return{bytes:Buffer.from(await response.arrayBuffer()),bounds};}

/** NDVI values at Sentinel-2's native ~10 m grid (one output pixel per source pixel), clipped to the parcel. */
export async function ndviValues(geometry:any,from:string,to:string){
  const bounds=geometryBounds(geometry);const [x1,y1,x2,y2]=bounds;
  const lat=(y1+y2)/2*Math.PI/180;
  const width=Math.max(1,Math.min(2500,Math.round((x2-x1)*111320*Math.cos(lat)/10)));
  const height=Math.max(1,Math.min(2500,Math.round((y2-y1)*110574/10)));
  const body={input:{bounds:{bbox:bounds,geometry,properties:{crs:'http://www.opengis.net/def/crs/EPSG/0/4326'}},data:[{type:'sentinel-2-l2a',dataFilter:{timeRange:{from:from+'T00:00:00Z',to:new Date(Date.parse(to)+86400000).toISOString()},mosaickingOrder:'leastCC'}}]},output:{width,height,responses:[{identifier:'default',format:{type:'image/png'}}]},evalscript:NDVI_VALUE_SCRIPT};
  const response=await request('https://sh.dataspace.copernicus.eu/api/v1/process',{method:'POST',headers:{Authorization:`Bearer ${await accessToken()}`,'content-type':'application/json'},body:JSON.stringify(body)});
  return{bytes:Buffer.from(await response.arrayBuffer()),bounds,width,height};
}
