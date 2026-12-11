import {randomBytes,createHash} from 'node:crypto';
import {createRemoteJWKSet,jwtVerify} from 'jose';
import {generateRegistrationOptions,verifyRegistrationResponse,generateAuthenticationOptions,verifyAuthenticationResponse} from '@simplewebauthn/server';
import {register} from './rewards.mjs';


export const digest = value => createHash('sha256').update(value).digest('hex');
const random = () => randomBytes(32).toString('base64url');
const now = () => Math.floor(Date.now()/1000);
const cookie = (req,name) => req.get('cookie')?.split(';').map(v=>v.trim()).find(v=>v.startsWith(name+'='))?.slice(name.length+1) || '';
const fail = (res,code=400) => res.status(code).json({error:code===401?'auth':'invalid'});
const jwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
export async function verifyGoogle(token,clientId,nonce,keySet=jwks) {
  const {payload} = await jwtVerify(token,keySet,{issuer:['https://accounts.google.com','accounts.google.com'],audience:clientId,algorithms:['RS256'],maxTokenAge:'10m'});
  if (payload.nonce !== nonce || typeof payload.sub!=='string' || !payload.sub || payload.sub.length>255 || (Array.isArray(payload.aud)&&payload.aud.length>1&&!payload.azp) || (payload.azp && payload.azp!==clientId) || !Number.isSafeInteger(payload.auth_time) || now()-payload.auth_time>300 || payload.auth_time>now()+30) throw new Error('Invalid identity');
  return payload;
}

export function accounts(db,{demo,origin='',googleId='',googleSecret=''}){
  const configured = !!(origin && googleId && googleSecret && new URL(origin).protocol==='https:');
  const cookieOptions={httpOnly:true,sameSite:'lax',secure:origin.startsWith('https:'),path:'/'};
  function session(req) {
    const token=digest(cookie(req,'dukoncha_web'));
    const row=db.prepare('SELECT * FROM web_sessions WHERE token=? AND expires>?').get(token,now());
    return row && {...row,token,owner:false,channel:'web'};
  }
  function issue(res,buyer,name='',avatar=''){
    register(db,buyer);
    const profile=db.prepare('SELECT name,avatar FROM account_profiles WHERE buyer=?').get(buyer);
    if(name || avatar) db.prepare('INSERT INTO account_profiles VALUES(?,?,?) ON CONFLICT(buyer) DO UPDATE SET name=excluded.name,avatar=excluded.avatar').run(buyer,name,avatar);
    else if(profile) {name=profile.name;avatar=profile.avatar;}
    const raw=random();
    db.prepare('INSERT INTO web_sessions VALUES(?,?,?,?,?,?)').run(digest(raw),buyer,now()+86400,now(),name,avatar);
    res.cookie('dukoncha_web',raw,{...cookieOptions,maxAge:86400000});
  }
  function challenge(res,type,buyer,payload){
    const id=random();
    db.prepare('DELETE FROM challenges WHERE expires<?').run(now());
    db.prepare('INSERT INTO challenges VALUES(?,?,?,?,?)').run(id,type,buyer,JSON.stringify(payload),now()+300);
    res.cookie('dukoncha_challenge',id,{...cookieOptions,maxAge:300000});
    return id;
  }
  function consume(req,type){
    const id=cookie(req,'dukoncha_challenge');
    const row=db.prepare('DELETE FROM challenges WHERE id=? AND type=? RETURNING *').get(id,type);
    return row && row.expires>now() ? {...row,...JSON.parse(row.payload)} : null;
  }
  function rp(req){
    const local=demo && req.hostname==='localhost';
    const expected=local ? 'http://'+req.get('host') : origin;
    if (!expected || (!local && !expected.startsWith('https:'))) throw new Error('Configure HTTPS origin');
    return {origin:expected,id:new URL(expected).hostname};
  }
  function fresh(req){
    const current=session(req);
    return current && current.confirmed>now()-300 ? current : null;
  }
  function middleware(req,res,next){
    const current=session(req);
    if(current) req.webIdentity=current;
    next();
  }
  function publicRoutes(app){
    const attempts=new Map();
    app.use('/api/access',(req,res,next)=>{
      if(req.method==='GET')return next();
      const time=now(),key=req.socket.remoteAddress;
      for(const [address,entry] of attempts)if(entry.until<time)attempts.delete(address);
      const entry=attempts.get(key)||{count:0,until:time+60};
      entry.count++;attempts.set(key,entry);
      if(entry.count>60){res.set('Retry-After','60');return res.status(429).json({error:'auth'});}next();
    });
    app.post('/api/access/handoff',(req,res)=>{
      const token=req.body?.token;
      if(typeof token!=='string'||token.length>100||req.get('x-telegram-init-data')) return fail(res,401);
      const pending=db.prepare("DELETE FROM challenges WHERE id=? AND type='handoff' RETURNING *").get(digest(token));
      if(!pending||pending.expires<now())return fail(res,401);
      const profile=JSON.parse(pending.payload);issue(res,pending.buyer,profile.name,profile.avatar);res.json({ok:true});
    });
    app.get('/api/access/status',(req,res)=>res.json({google:configured,demo,authenticated:!!session(req)}));
    app.post('/api/access/demo',(req,res)=>{
      if(!demo || req.get('x-telegram-init-data')) return fail(res,403);
      issue(res,'web-demo:'+random());
      res.json({ok:true});
    });
    app.post('/api/access/logout',(req,res)=>{
      db.prepare('DELETE FROM web_sessions WHERE token=?').run(digest(cookie(req,'dukoncha_web')));
      res.clearCookie('dukoncha_web',cookieOptions);
      res.json({ok:true});
    });
    app.post('/api/access/google/start',(req,res)=>{
      if(!configured || req.get('x-telegram-init-data')) return fail(res,403);
      const current=session(req);
      const link=req.body?.link===true;
      if(link && !fresh(req)) return fail(res,401);
      const state=random(),nonce=random(),verifier=random();
      challenge(res,'google',link ? current.buyer : '',{state,nonce,verifier,link,session:current?.token || ''});
      const query=new URLSearchParams({client_id:googleId,redirect_uri:origin+'/api/access/google/callback',
        response_type:'code',scope:'openid profile',state,nonce,code_challenge:createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method:'S256',prompt:'select_account',max_age:'0'});
      res.json({url:'https://accounts.google.com/o/oauth2/v2/auth?'+query});
    });
    app.get('/api/access/google/callback',async(req,res)=>{
      const pending=consume(req,'google');
      if(!configured || !pending || req.query.state!==pending.state || typeof req.query.code!=='string') return fail(res);
      try{
        if(pending.link && session(req)?.token!==pending.session) return fail(res,401);
        const response=await fetch('https://oauth2.googleapis.com/token',{method:'POST',
          body:new URLSearchParams({client_id:googleId,client_secret:googleSecret,code:req.query.code,code_verifier:pending.verifier,
            redirect_uri:origin+'/api/access/google/callback',grant_type:'authorization_code'}),signal:AbortSignal.timeout(15000)});
        if(!response.ok) return fail(res);
        const data=await response.json();
        const identity=await verifyGoogle(data.id_token,googleId,pending.nonce);
        const linked=db.prepare('SELECT buyer FROM google_accounts WHERE sub=?').get(identity.sub);
        if(pending.link){
          if(linked && linked.buyer!==pending.buyer) return fail(res,409);
          challenge(res,'link-confirm',pending.buyer,{sub:identity.sub,session:pending.session});
          return res.redirect('/web#security');
        }
        const buyer=linked?.buyer || 'google:'+identity.sub;
        db.prepare('INSERT OR IGNORE INTO google_accounts VALUES(?,?)').run(identity.sub,buyer);
        const picture=typeof identity.picture==='string' && /^https:\/\/(?:[a-z0-9-]+\.)*googleusercontent\.com\//i.test(identity.picture)?identity.picture:'';
        issue(res,buyer,typeof identity.name==='string'?identity.name:'',picture);
        res.redirect('/web#profile');
      }catch{return fail(res);}
    });
    app.post('/api/access/link/confirm',(req,res)=>{
      const current=fresh(req),pending=consume(req,'link-confirm');
      if(!current || !pending || pending.buyer!==current.buyer || pending.session!==current.token) return fail(res,401);
      try{db.prepare('INSERT INTO google_accounts VALUES(?,?)').run(pending.sub,current.buyer);}
      catch{return fail(res,409);}
      res.json({ok:true});
    });
    app.get('/api/access/keys',(req,res)=>{
      const current=session(req);
      if(!current) return fail(res,401);
      res.json({keys:db.prepare('SELECT id,name FROM passkeys WHERE buyer=?').all(current.buyer),
        google:!!db.prepare('SELECT 1 FROM google_accounts WHERE buyer=?').get(current.buyer),
        pending:!!db.prepare("SELECT 1 FROM challenges WHERE id=? AND type='link-confirm' AND buyer=? AND expires>?")
          .get(cookie(req,'dukoncha_challenge'),current.buyer,now())});
    });
    app.post('/api/access/keys/options',async(req,res)=>{
      const current=fresh(req);
      if(!current) return fail(res,401);
      try {
        const relying=rp(req);
        const options=await generateRegistrationOptions({rpName:'Dukoncha',rpID:relying.id,
          userName:current.name || 'Dukoncha',userID:new Uint8Array(createHash('sha256').update(current.buyer).digest()),
          supportedAlgorithmIDs:[-7,-257],attestationType:'none',authenticatorSelection:{residentKey:'required',userVerification:'required'},
          excludeCredentials:db.prepare('SELECT id FROM passkeys WHERE buyer=?').all(current.buyer)});
        challenge(res,'register',current.buyer,{challenge:options.challenge,session:current.token});
        res.json(options);
      }catch{return fail(res);}
    });
    app.post('/api/access/keys/register',async(req,res)=>{
      const current=fresh(req),pending=consume(req,'register');
      if(!current || !pending || pending.buyer!==current.buyer || pending.session!==current.token) return fail(res,401);
      const name=req.body?.name?.trim();
      if(typeof name!=='string' || !name || name.length>60) return fail(res);
      try{
        const relying=rp(req);
        const result=await verifyRegistrationResponse({response:req.body.response,expectedChallenge:pending.challenge,
          expectedOrigin:relying.origin,expectedRPID:relying.id,requireUserVerification:true});
        if(!result.verified) return fail(res);
        const key=result.registrationInfo.credential;
        db.prepare('INSERT INTO passkeys VALUES(?,?,?,?,?,?)').run(key.id,current.buyer,name,Buffer.from(key.publicKey),key.counter,JSON.stringify(key.transports||[]));
        res.json({ok:true});
      }catch{return fail(res);}
    });
    app.post('/api/access/keys/login-options',async(req,res)=>{
      try{
        const relying=rp(req);
        const options=await generateAuthenticationOptions({rpID:relying.id,userVerification:'required'});
        challenge(res,'authenticate','',{challenge:options.challenge});
        res.json(options);
      }catch{return fail(res);}
    });
    app.post('/api/access/keys/login',async(req,res)=>{
      const pending=consume(req,'authenticate');
      if(!pending) return fail(res,401);
      const key=typeof req.body?.id==='string' && db.prepare('SELECT * FROM passkeys WHERE id=?').get(req.body.id);
      if(!key) return fail(res,401);
      try{
        const relying=rp(req);
        const result=await verifyAuthenticationResponse({response:req.body,expectedChallenge:pending.challenge,
          expectedOrigin:relying.origin,expectedRPID:relying.id,requireUserVerification:true,
          credential:{id:key.id,publicKey:new Uint8Array(key.publicKey),counter:key.counter,transports:JSON.parse(key.transports)}});
        if(!result.verified) return fail(res,401);
        const update=db.prepare('UPDATE passkeys SET counter=? WHERE id=? AND counter=?').run(result.authenticationInfo.newCounter,key.id,key.counter);
        if(!update.changes) return fail(res,401);
        const old=session(req);
        if(old) db.prepare('DELETE FROM web_sessions WHERE token=?').run(old.token);
        issue(res,key.buyer);
        res.json({ok:true});
      }catch{return fail(res,401);}
    });
    app.post('/api/access/keys/remove',(req,res)=>{
      const current=fresh(req);
      if(!current || req.body?.confirm!==true || typeof req.body.id!=='string') return fail(res,401);
      const count=db.prepare('SELECT count(*) AS n FROM passkeys WHERE buyer=?').get(current.buyer).n;
      if(count<=1 && !db.prepare('SELECT 1 FROM google_accounts WHERE buyer=?').get(current.buyer)) return fail(res,409);
      db.prepare('DELETE FROM passkeys WHERE id=? AND buyer=?').run(req.body.id,current.buyer);
      res.json({ok:true});
    });
  }
  return {middleware,publicRoutes,session};
}
