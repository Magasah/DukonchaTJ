import {useEffect,useId,useState} from 'react';
import {Icon} from './Icon';
import type {Language} from './i18n';
export function FilePicker({lang,label,name,file,onChange,disabled=false}:{lang:Language;label:string;name?:string;file?:File;onChange?:(file?:File)=>void;disabled?:boolean}){
 const [chosen,setChosen]=useState<File>(),[preview,setPreview]=useState(''),[error,setError]=useState('');const id=useId();const selected=file||chosen;
 const t=lang==='ru'?{choose:'Выбрать файл',replace:'Заменить файл',hint:'PNG, JPEG или WebP · до 3 МБ',invalid:'Выберите PNG, JPEG или WebP размером до 3 МБ.'}:{choose:'Интихоби файл',replace:'Иваз кардани файл',hint:'PNG, JPEG ё WebP · то 3 МБ',invalid:'PNG, JPEG ё WebP-ро то 3 МБ интихоб кунед.'};
 useEffect(()=>{if(!selected){setPreview('');return;}const url=URL.createObjectURL(selected);setPreview(url);return()=>URL.revokeObjectURL(url);},[selected]);
 return <div className="file-picker"><span>{label}</span><label className={'file-select'+(disabled?' disabled':'')} htmlFor={id}>
 <input id={id} type="file" name={name} accept="image/png,image/jpeg,image/webp" aria-label={label} disabled={disabled} onChange={e=>{const next=e.target.files?.[0];if(next&&(!['image/png','image/jpeg','image/webp'].includes(next.type)||next.size>3145728)){e.target.value='';setChosen(undefined);onChange?.(undefined);setError(t.invalid);return;}setError('');setChosen(next);onChange?.(next);}}/>
 <span className="file-symbol">{preview?<img src={preview} width="48" height="48" alt=""/>:<Icon name="share"/>}</span>
 <span className="file-copy"><strong>{selected?t.replace:t.choose}</strong><small>{selected?selected.name:t.hint}</small>{selected&&<small>{(selected.size/1024).toFixed(0)} KB</small>}</span><Icon name={selected?'check':'next'}/>
 </label>{error&&<p className="form-error" role="alert">{error}</p>}</div>;
}
