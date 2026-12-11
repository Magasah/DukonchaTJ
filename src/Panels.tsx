import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Button} from './ui';
import type {Labels} from './i18n';
type PanelEntry={allow:()=>boolean;close:()=>void};
const panels:PanelEntry[]=[];
export function canLeavePanels(){return [...panels].reverse().every(panel=>panel.allow());}
export function Disclosure({title,labels,children,className='',onOpenChange}:{title:ReactNode;labels:Labels;children:ReactNode;className?:string;onOpenChange?:(open:boolean)=>void}){
 const [open,setOpen]=useState(false),dirty=useRef(false),opener=useRef<HTMLElement>(null);
 const confirmText=labels.back==='Назад'?'Закрыть без сохранения изменений?':'Бе сабти тағйирот пӯшед?';
 const latest=useRef({confirmText,onOpenChange});latest.current={confirmText,onOpenChange};
 const entry=useRef<PanelEntry>({allow:()=>!dirty.current||window.confirm(latest.current.confirmText),close:()=>{dirty.current=false;setOpen(false);latest.current.onOpenChange?.(false);requestAnimationFrame(()=>opener.current?.focus());}}).current;
 useEffect(()=>{if(!open)return;panels.push(entry);return()=>{const i=panels.indexOf(entry);if(i>=0)panels.splice(i,1);};},[open,entry]);
 function close(){const top=panels.at(-1)||entry;if(top.allow())top.close();}
 return <details className={className} open={open} onKeyDown={event=>{if(open&&event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}}} onChangeCapture={()=>{dirty.current=true;}}>
  <summary ref={opener} onClick={event=>{event.preventDefault();if(open)close();else{dirty.current=false;setOpen(true);onOpenChange?.(true);}}}>{title}</summary>
  {open&&<><div className="panel-close"><Button variant="compact" icon="cross" aria-label={labels.close} onClick={close}/></div>{children}</>}
 </details>;
}
