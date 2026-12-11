import {useId,useRef} from 'react';
import {DisplayPrice} from './Currency';
import {Icon} from './Icon';
import type {Language} from './i18n';
type Package={units:number;amount:number};
export function PackagePicker({items,value,onChange,kind,label,lang}:{items:Package[];value:string;onChange:(v:string)=>void;kind:'steam'|'premium'|'stars';label:string;lang:Language}){
 const id=useId(),dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement>(null);
 const ordered=[...items].sort((a,b)=>a.units-b.units);
 const quantity=(p:Package)=>String(kind==='steam'?p.units/100:p.units);
 const unit=kind==='steam'?'USD':kind==='premium'?(lang==='ru'?'мес.':'моҳ'):'Stars';
 const chosen=ordered.find(p=>quantity(p)===value);
 function close(){dialog.current?.close();trigger.current?.focus();}
 function open(){dialog.current?.showModal();requestAnimationFrame(()=>dialog.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus());}
 return <div className="package-picker"><span id={id+'-label'}>{label}</span>
 <button ref={trigger} type="button" className="package-trigger" aria-labelledby={id+'-label '+id+'-value'} aria-haspopup="dialog" disabled={!items.length} onClick={open}>
 <span id={id+'-value'}><strong>{Number(value).toLocaleString(lang==='ru'?'ru-RU':'tg-TJ')} {unit}</strong>{chosen&&<DisplayPrice amount={chosen.amount}/>}</span><Icon name="next"/></button>
 <dialog ref={dialog} className="package-dialog" aria-labelledby={id+'-title'} onCancel={e=>{e.preventDefault();close();}} onClose={()=>trigger.current?.focus()} onClick={e=>{if(e.target===dialog.current){const r=dialog.current.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();}}}>
 <header><div><small>{lang==='ru'?'Выберите пакет':'Бастаро интихоб кунед'}</small><h2 id={id+'-title'}>{label}</h2></div><button type="button" className="package-close" aria-label={lang==='ru'?'Закрыть':'Пӯшидан'} onClick={close}><Icon name="cross"/></button></header>
 <div className="package-grid">{ordered.map(p=><button type="button" key={p.units} className="package-option" aria-pressed={quantity(p)===value} onClick={()=>{onChange(quantity(p));close();}}><span className="package-option-top"><Icon name={kind==='stars'?'star':kind==='premium'?'star':'package'}/><span className="package-tick">{quantity(p)===value&&<Icon name="check"/>}</span></span><strong>{Number(quantity(p)).toLocaleString(lang==='ru'?'ru-RU':'tg-TJ')} <small>{unit}</small></strong><DisplayPrice amount={p.amount}/></button>)}</div>
 </dialog></div>;
}
