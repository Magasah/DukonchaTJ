import {useState} from 'react';
import {api} from './model';
import {Button,useResource} from './ui';
import type {Language} from './i18n';
type Settings={rate:number;purchaseFee:number;saleFee:number;fixedFee:number;markup:number;steamExtraRub:number;support:string;version:number};
const names={ru:['Курс: TJS за 1 RUB','Комиссия закупки, %','Комиссия с продажи, %','Фиксированная комиссия, TJS','Наценка Stars / Premium, %','Прибыль Steam сверху, RUB','Поддержка в Telegram'],tj:['Қурб: TJS барои 1 RUB','Комиссияи харид, %','Комиссияи фурӯш, %','Комиссияи собит, TJS','Иловапулӣ Stars / Premium, %','Фоидаи Steam, RUB','Дастгирӣ дар Telegram']};
function Editor({initial,lang,saved}:{initial:Settings;lang:Language;saved:()=>void}){
 const [values,setValues]=useState(Object.fromEntries(Object.entries(initial).map(([k,v])=>[k,String(v)]))),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const keys=['rate','purchaseFee','saleFee','fixedFee','markup','steamExtraRub','support'] as const;
 const num=(k:string)=>Number(values[k].replace(',','.'));
 return <form className="panel service-form pricing-settings" onSubmit={async e=>{e.preventDefault();setBusy(true);setError(false);try{await api('/owner/pricing','PUT',Object.fromEntries(keys.map(k=>[k,k==='support'?values[k]:num(k)]).concat([['version',initial.version]])));saved();}catch{setError(true);}finally{setBusy(false);}}}>
 <h2>{lang==='ru'?'Курс и прибыль':'Қурб ва фоида'}</h2>
 {keys.map((k,i)=><label key={k}>{names[lang][i]}<input required value={values[k]} inputMode={k==='support'?'text':'decimal'} onChange={e=>setValues({...values,[k]:e.target.value})}/></label>)}
 <div className="pricing-reference">{[[100,170,'100 Stars'],[5,448,'Steam 5 USD'],[10,888,'Steam 10 USD']].map(([,rub,title])=>{const cost=Math.ceil(Number(rub)*num('rate')*(1+num('purchaseFee')/100)*100),fixed=Math.ceil(num('fixedFee')*100),profit=String(title).startsWith('Steam')?Math.ceil(num('steamExtraRub')*num('rate')*100):Math.floor(cost*num('markup')/100),feeBps=Math.round(num('saleFee')*100),price=Math.ceil((cost+fixed+profit)*10000/(10000-feeBps)),net=price-cost-fixed-Math.ceil(price*feeBps/10000);return <p key={title}>{title}: {Number.isFinite(price)&&feeBps<10000?<><strong>{(price/100).toFixed(2)} TJS</strong><br/>{lang==='ru'?'Ожидаемая прибыль':'Фоидаи пешбинишуда'}: {(net/100).toFixed(2)} TJS</>:'—'}</p>;})}</div>
 <small>{lang==='ru'?'Прибыль рассчитана по введённым расходам, до налогов. Нулевые комиссии означают, что вы их пока не учли. Уже созданные заказы сохраняют свою цену.':'Фоида аз рӯйи хароҷоти воридшуда, пеш аз андоз ҳисоб мешавад. Комиссияи сифрӣ ҳанӯз ба ҳисоб гирифта нашудааст. Нархи фармоишҳои қаблӣ нигоҳ дошта мешавад.'}</small>
 {error&&<p role="alert">{lang==='ru'?'Не сохранено. Проверьте значения или обновите страницу.':'Сабт нашуд. Қиматҳоро санҷед ё саҳифаро нав кунед.'}</p>}
 <Button type="submit" loading={busy}>{lang==='ru'?'Сохранить тарифы':'Сабти тарифҳо'}</Button>
 </form>;
}
export function PricingSettings({lang}:{lang:Language}){const state=useResource<Settings>('/owner/pricing');return state.data?<Editor key={state.data.version} initial={state.data} lang={lang} saved={state.refresh}/>:<p>{lang==='ru'?'Загрузка тарифов…':'Боргирии тарифҳо…'}</p>;}
