import {readFileSync,existsSync} from 'node:fs';
export function readBankMethods(path){
 if(!existsSync(path))return [];
 const config=JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
 if(config.enabled!==true||config.providerApproved!==true)return [];
 if(!Array.isArray(config.methods))throw Error('Invalid private bank configuration');
 return config.methods.map(m=>{
  if(!['alif','dc','mastercard'].includes(m.id)||typeof m.details!=='string'||!/^[+\d ()-]{8,30}$/.test(m.details)||typeof m.recipient!=='string'||!m.recipient.trim()||m.recipient.length>90)throw Error('Invalid private bank method');
  if(m.id==='dc'){
   const u=new URL(m.link);
   if(u.protocol!=='https:'||u.hostname!=='pay.dc.tj'||u.pathname!=='/'||u.username||u.password||u.port||!/^\d+$/.test(u.searchParams.get('a')||'')||u.searchParams.get('f1')!=='133')throw Error('Invalid DC link');
  }else if(m.id==='alif'&&m.link!=='https://app.adjust.com/18b07et6?adgroup=alifmobi&creative=120stran')throw Error('Unverified Alif link');
  else if(m.id==='mastercard'&&m.link)throw Error('Card application link is not configured');
  return {id:m.id,name:{alif:'Alif Mobi',dc:'DC City',mastercard:'Mastercard'}[m.id],details:m.details,recipient:m.recipient,link:m.link||'',funds:'bank'};
 });
}
export function bankLink(method,amount){
 if(!Number.isSafeInteger(amount)||amount<100||amount>10000000)throw Error('Invalid bank amount');
 if(!method.link)return '';
 const url=new URL(method.link);
 if(method.id==='dc')url.searchParams.set('s',`${Math.floor(amount/100)}.${String(amount%100).padStart(2,'0')}`);
 return url.toString();
}
