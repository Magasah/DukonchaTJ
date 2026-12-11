import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApp} from '../server/app.mjs';
import {openDatabase} from '../server/database.mjs';
import {fixture} from './account-fixture.mjs';
test('web demo session survives refresh, does not gain owner, logout revokes it',async()=>{const f=await fixture();try{const c=f.client();assert.equal((await c('/access/demo','POST',{})).status,200);assert.equal((await c('/session')).data.channel,'web');assert.equal((await c('/session')).data.owner,false);assert.equal(f.db.prepare('SELECT count(*) n FROM profiles').get().n,1);await c('/session');assert.equal(f.db.prepare('SELECT count(*) n FROM profiles').get().n,1);assert.equal((await c('/owner')).status,403);await c('/access/logout','POST',{});assert.equal((await c('/session')).status,401);}finally{f.close();}});
test('Google callback rejects unsolicited state and passkey rejects missing challenge',async()=>{const f=await fixture();try{const c=f.client();assert.equal((await c('/access/google/callback?state=wrong&code=test')).status,400);assert.equal((await c('/access/keys/login','POST',{id:'wrong'})).status,401);}finally{f.close();}});
import {generateKeyPair,SignJWT} from 'jose';
import {verifyGoogle} from '../server/accounts.mjs';
test('Google ID token requires signature, issuer, audience, nonce and fresh issuance',async()=>{
 const {privateKey,publicKey}=await generateKeyPair('RS256');
 const token=async(payload={},issuer='https://accounts.google.com',audience='test-client')=>new SignJWT({sub:'stable-google-sub',nonce:'test-nonce',auth_time:Math.floor(Date.now()/1000),...payload}).setProtectedHeader({alg:'RS256'}).setIssuedAt().setExpirationTime('5m').setIssuer(issuer).setAudience(audience).sign(privateKey);
 await assert.rejects(async()=>verifyGoogle(await token({auth_time:Math.floor(Date.now()/1000)-400}),'test-client','test-nonce',publicKey));
 assert.equal((await verifyGoogle(await token(),'test-client','test-nonce',publicKey)).sub,'stable-google-sub');
 await assert.rejects(()=>verifyGoogle(token,'test-client','test-nonce',publicKey));
 await assert.rejects(async()=>verifyGoogle(await token(),'test-client','wrong',publicKey));
 await assert.rejects(async()=>verifyGoogle(await token({},'https://invalid.example'),'test-client','test-nonce',publicKey));
 await assert.rejects(async()=>verifyGoogle(await token({},undefined,'other-client'),'test-client','test-nonce',publicKey));
 const wrong=await generateKeyPair('RS256');await assert.rejects(async()=>verifyGoogle(await token(),'test-client','test-nonce',wrong.publicKey));
});
test('confirmed Google linking is one-use, session-bound and never merges another profile',async()=>{
 const f=await fixture();try{
  const c=f.client();await c('/access/demo','POST',{});
  const session=f.db.prepare('SELECT * FROM web_sessions').get();
  const confirm=(id,sub,buyer=session.buyer,token=session.token)=>{
   f.db.prepare('INSERT INTO challenges VALUES(?,?,?,?,?)').run(id,'link-confirm',buyer,JSON.stringify({sub,session:token}),Math.floor(Date.now()/1000)+100);c.setCookie('dukoncha_challenge',id);
  };
  confirm('test-link-1','google-sub-one');assert.equal((await c('/access/link/confirm','POST',{})).status,200);
  assert.equal((await c('/access/link/confirm','POST',{})).status,401);
  confirm('test-link-2','google-sub-two');assert.equal((await c('/access/link/confirm','POST',{})).status,409);
  confirm('test-link-3','google-sub-three','another-profile');assert.equal((await c('/access/link/confirm','POST',{})).status,401);
  confirm('test-link-4','google-sub-four',session.buyer,'another-session');assert.equal((await c('/access/link/confirm','POST',{})).status,401);
  assert.equal(f.db.prepare('SELECT count(*) n FROM google_accounts').get().n,1);
  assert.equal((await c('/session')).data.owner,false);
 }finally{f.close();}
});
