import {servicePackages} from './service-packages.mjs';
export const defaults={rate:0.1126,purchaseFee:0,saleFee:0,fixedFee:0,markup:9.7,steamExtraRub:10,support:'vvewrix',version:1};
export function settings(db){const row=db.prepare('SELECT value FROM pricing_settings WHERE id=1').get();return row?JSON.parse(row.value):{...defaults};}
export function validate(s){return s&&['rate','purchaseFee','saleFee','fixedFee','markup','steamExtraRub'].every(k=>typeof s[k]==='number'&&Number.isFinite(s[k])&&s[k]>=0)&&s.rate>0&&s.rate<=100&&s.purchaseFee<=100&&s.saleFee<=99&&['purchaseFee','saleFee','fixedFee','markup','steamExtraRub'].every(k=>Math.abs(s[k]*100-Math.round(s[k]*100))<0.000001)&&s.fixedFee<=10000&&s.markup<=1000&&s.steamExtraRub<=10000&&typeof s.support==='string'&&/^@?[A-Za-z][A-Za-z0-9_]{4,31}$/.test(s.support);}
export function estimate(s,kind,units,currency='RUB'){
 const purchaseRub=kind==='steam'&&currency==='USD'?({500:448,1000:888})[units]:(Object.hasOwn(servicePackages,kind)?servicePackages[kind]:[])?.find?.(([n])=>n===units)?.[1];
 if(!purchaseRub)return null;
 const cost=Math.ceil(purchaseRub*s.rate*(1+s.purchaseFee/100)*100);
 const fixedFee=Math.ceil(s.fixedFee*100),feeBps=Math.round(s.saleFee*100);
 const profitTarget=kind==='steam'?Math.ceil(s.steamExtraRub*s.rate*100):Math.floor(cost*s.markup/100);
 const amount=Math.ceil((cost+fixedFee+profitTarget)*10000/(10000-feeBps));
 const fee=Math.ceil(amount*feeBps/10000);
 return {purchaseRub,cost,fixedFee,feeBps,amount,fee,profit:amount-cost-fixedFee-fee,version:s.version};
}
export function packages(s){return Object.fromEntries(['stars','premium','steam'].map(kind=>[kind,(kind==='steam'?[500,1000]:servicePackages[kind].map(([n])=>n)).map(units=>({units,amount:estimate(s,kind,units,kind==='steam'?'USD':'RUB').amount}))]));}
export function pricingRoutes(app,db){
 app.get('/api/owner/pricing',(req,res)=>{if(!req.identity.owner)return res.sendStatus(403);const s=settings(db);res.json({...s,examples:Object.fromEntries(['stars','premium','steam'].map(k=>[k,estimate(s,k,k==='stars'?100:k==='premium'?3:500,k==='steam'?'USD':'RUB')]))});});
 app.put('/api/owner/pricing',(req,res)=>{if(!req.identity.owner)return res.sendStatus(403);if(!validate(req.body))return res.status(400).json({error:'invalid'});const old=settings(db);if(req.body.version!==old.version)return res.status(409).json({error:'conflict'});const s=Object.fromEntries(Object.keys(defaults).map(k=>[k,req.body[k]]));s.support=s.support.replace(/^@/,'');s.version=old.version+1;db.prepare('INSERT INTO pricing_settings VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(JSON.stringify(s));res.json(s);});
 app.get('/api/owner/orders/:id/economics',(req,res)=>{if(!req.identity.owner)return res.sendStatus(403);const q=db.prepare('SELECT * FROM service_quotes WHERE orderId=?').get(Number(req.params.id));res.json(q?{...q,profit:q.amount-q.cost-q.fixedFee-Math.ceil(q.amount*q.feeBps/10000)}:null);});
}
