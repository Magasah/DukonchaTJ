import {createContext,useContext,useEffect,useState,type ReactNode} from 'react';
import {api,money} from './model';
import {readPreference,writePreference} from './preferences';
export type Currency='TJS'|'USD'|'RUB';
type Rates={date:string;source:string;tjsPerUnit:Record<Currency,number>};
const Context=createContext<{currency:Currency;choose:(c:Currency)=>void;rates?:Rates}>({currency:'TJS',choose:()=>{}});
export const useCurrency=()=>useContext(Context);
export function CurrencyProvider({children}:{children:ReactNode}){
 const [currency,setCurrency]=useState<Currency>(()=>{const v=readPreference('dukoncha-currency');return v==='USD'||v==='RUB'?v:'TJS';});
 const [rates,setRates]=useState<Rates>();
 useEffect(()=>{void api<Rates>('/display-rates').then(setRates).catch(()=>{});},[]);
 return <Context.Provider value={{currency,rates,choose:c=>{setCurrency(c);writePreference('dukoncha-currency',c);document.documentElement.dataset.currency=c;}}}>{children}</Context.Provider>;
}
export function DisplayPrice({amount,baseLabel='TJS',settlement=false}:{amount:number;baseLabel?:string;settlement?:boolean}){
 const {currency,rates}=useCurrency();const rate=rates?.tjsPerUnit[currency];
 if(currency==='TJS'||!rate)return <span className="money"><strong>{money(amount)}</strong>{'\u00a0'}<span>{baseLabel}</span></span>;
 const value=new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2}).format(amount/100/rate);
 return <span className="converted-price" title={`НБТ / NBT · ${rates?.date}`}><span className="money">≈ <strong>{value}</strong>{'\u00a0'}<span>{currency}</span></span>{settlement&&<small>{money(amount)} TJS</small>}</span>;
}
