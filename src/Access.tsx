import {useState} from 'react';
import {startRegistration,startAuthentication,browserSupportsWebAuthn} from '@simplewebauthn/browser';
import {api,telegram} from './model';
import {Button,useResource} from './ui';
import type {Language} from './i18n';
export const accountCopy={ru:{security:'Безопасность',google:'Войти через Google',passkey:'Войти с ключом доступа',demo:'Тестовый вход',notice:'Локальное демо. Это не настоящий вход Google.',unconfigured:'Google пока не настроен.',add:'Добавить ключ доступа',name:'Название ключа',remove:'Удалить',confirm:'Подтвердить удаление',link:'Привязать Google',linked:'Google привязан',confirmLink:'Подтвердить привязку Google',error:'Действие не выполнено. Повторите вход. Последний способ входа удалить нельзя.',empty:'Ключи доступа ещё не добавлены.',unsupported:'Ключи доступа недоступны в этом браузере. Используйте Google.',browser:'Откройте отдельный сайт в обычном браузере для входа Google и ключей доступа.',preferences:'Язык и оформление',wallet:'Кошелёк',orders:'Мои заказы',help:'Поддержка'},tj:{security:'Амният',google:'Воридшавӣ бо Google',passkey:'Воридшавӣ бо калиди дастрасӣ',demo:'Воридшавии санҷишӣ',notice:'Намоиши маҳаллӣ. Ин воридшавии воқеии Google нест.',unconfigured:'Google ҳанӯз танзим нашудааст.',add:'Иловаи калиди дастрасӣ',name:'Номи калид',remove:'Нест кардан',confirm:'Тасдиқи несткунӣ',link:'Пайваст кардани Google',linked:'Google пайваст шуд',confirmLink:'Тасдиқи пайвасти Google',error:'Амал иҷро нашуд. Аз нав ворид шавед. Усули охирини воридшавиро нест карда намешавад.',empty:'Калидҳои дастрасӣ ҳанӯз илова нашудаанд.',unsupported:'Калиди дастрасӣ дар ин браузер дастрас нест. Google-ро истифода баред.',browser:'Барои Google ва калиди дастрасӣ сомонаро дар браузери муқаррарӣ кушоед.',preferences:'Забон ва намуди зоҳирӣ',wallet:'Ҳамён',orders:'Фармоишҳои ман',help:'Дастгирӣ'}};
export function Access({lang,security=false}:{lang:Language;security?:boolean}){
 const t=accountCopy[lang], status=useResource<{google:boolean;demo:boolean}>('/access/status');
 const keys=useResource<{keys:{id:string;name:string}[];google:boolean;pending:boolean}>('/access/keys');
 const [name,setName]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(false),[remove,setRemove]=useState('');
 async function run(fn:()=>Promise<unknown>){setBusy(true);setError(false);try{await fn();keys.refresh();}catch{setError(true);}finally{setBusy(false);}}
 async function login(){const options=await api<Parameters<typeof startAuthentication>[0]['optionsJSON']>('/access/keys/login-options','POST',{});const response=await startAuthentication({optionsJSON:options});await api('/access/keys/login','POST',response);location.reload();}
 async function google(){const result=await api<{url:string}>('/access/google/start','POST',{link:security});location.assign(result.url);}
 if(telegram?.initData) return <section><h1>{t.security}</h1><p>{t.browser}</p><Button loading={busy} onClick={()=>void run(async()=>{const result=await api<{url:string}>('/security/web-link','POST',{});telegram?.openLink?.(result.url);})}>{t.security}</Button>{error&&<p role="alert">{t.error}</p>}</section>;
 return <section className="profile"><h1>{security?t.security:'Dukoncha'}</h1>
 {status.data?.demo && <p className="notice">{t.notice}</p>}
 {error && <p role="alert">{t.error}</p>}
 {security ? <>
 <Button disabled={busy} onClick={()=>void run(login)}>{t.passkey}</Button><div className="settings">{keys.data?.keys.map(key=><div className="account-row" key={key.id}><span>{key.name}</span><Button disabled={busy} onClick={()=>remove===key.id?void run(()=>api('/access/keys/remove','POST',{id:key.id,confirm:true})):setRemove(key.id)}>{remove===key.id?t.confirm:t.remove}</Button></div>)}</div>
 {!keys.data?.keys.length && <p>{t.empty}</p>}
 {browserSupportsWebAuthn() ? <><label>{t.name}<input maxLength={60} value={name} onChange={e=>setName(e.target.value)}/></label><Button loading={busy} disabled={!name.trim()} onClick={()=>void run(async()=>{const options=await api<Parameters<typeof startRegistration>[0]['optionsJSON']>('/access/keys/options','POST',{});const response=await startRegistration({optionsJSON:options});await api('/access/keys/register','POST',{name,response});setName('');})}>{t.add}</Button></>:<p>{t.unsupported}</p>}
 {keys.data?.pending && <Button onClick={()=>void run(()=>api('/access/link/confirm','POST',{}))}>{t.confirmLink}</Button>}
 {keys.data?.google ? <p>{t.linked}</p>:<Button disabled={!status.data?.google || busy} onClick={()=>void run(google)}>{t.link}</Button>}
 </>:<>
 <Button loading={busy} disabled={!status.data?.google} onClick={()=>void run(google)}>{t.google}</Button>
 {!status.data?.google && <p className="muted">{t.unconfigured}</p>}
 <Button disabled={!browserSupportsWebAuthn() || busy} onClick={()=>void run(login)}>{t.passkey}</Button>
 {status.data?.demo && <Button onClick={()=>void run(async()=>{await api('/access/demo','POST',{});location.reload();})}>{t.demo}</Button>}
 </>}
 </section>;
}
