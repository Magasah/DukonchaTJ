import {once} from 'node:events';
import {createApp} from '../server/app.mjs';
import {openDatabase} from '../server/database.mjs';
export async function fixture(options={}){
 const db=openDatabase(':memory:',true);
 const server=createApp(db,{serveUI:false,ownerKey:'test-only-owner-key-123456789',...options}).listen(0,'127.0.0.1');
 await once(server,'listening');
 const url=`http://127.0.0.1:${server.address().port}`;
 function client(channel='web'){
  const cookies={};
  const request=async(path,method='GET',body)=>{
   const r=await fetch(url+'/api'+path,{method,headers:{
    'Content-Type':Buffer.isBuffer(body)?'image/png':'application/json',
    'x-dukoncha-channel':channel,cookie:Object.entries(cookies).map(([k,v])=>k+'='+v).join('; ')
   },body:Buffer.isBuffer(body)?body:body?JSON.stringify(body):undefined,redirect:'manual'});
   for(const c of r.headers.getSetCookie()){const [k,v]=c.split(';')[0].split('=');cookies[k]=v;}
   return {status:r.status,data:r.headers.get('content-type')?.includes('json')?await r.json():await r.arrayBuffer()};
  };
  request.setCookie=(name,value)=>{cookies[name]=value;};
  return request;
 }
 return {db,client,close:()=>{server.close();db.close();}};
}
