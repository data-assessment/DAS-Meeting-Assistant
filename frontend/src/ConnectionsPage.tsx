import {useEffect,useState} from 'react'
import {t} from './i18n'
export function ConnectionsPage({advanced}:{advanced:()=>void}){
 const [states,setStates]=useState<Record<string,{connected?:boolean}>>({}),[error,setError]=useState(''),[busy,setBusy]=useState('')
 async function status(service:string){const response=await fetch(`/api/${service}/status`,{cache:'no-store'});const value=await response.json();if(!response.ok||value.ok===false)throw Error(value.error||t('errors.actionFailed'));return value}
 const [waiting, setWaiting] = useState(false)
 useEffect(()=>{
   let active=true
   for(const service of ['graph','jira','crm']){
     status(service).then(value=>{if(active)setStates(old=>({...old,[service]:value}))})
       .catch(e=>{if(active)setError(e.message)})
   }
   return ()=>{active=false}
 },[])
 useEffect(()=>{
   if(!waiting)return
   let active=true, attempts=0
   const poll=window.setInterval(async()=>{
     try {
       const value=await status('jira')
       if(!active)return
       setStates(old=>({...old,jira:value}))
       if(value.connected)setWaiting(false)
     } catch(e) { if(active)setError((e as Error).message) }
     if(active && ++attempts>=40)setWaiting(false)
   },3000)
   return ()=>{active=false;window.clearInterval(poll)}
 },[waiting])
 async function act(service:string){
   setBusy(service);setError('')
   try {
     if(states[service] && !states[service].connected) {
       const response=await fetch(service==='graph'?'/api/sign-in':`/api/${service}/connect`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
       const result=await response.json()
       if(!response.ok||!result.ok)throw Error(result.error||t('errors.actionFailed'))
       if(service==='jira')setWaiting(true)
     }
     const value=await status(service)
     setStates(old=>({...old,[service]:value}))
   }catch(e){setError((e as Error).message)}finally{setBusy('')}
 }
 return <div className="mock-detail connections-page"><div className="page-heading"><h1>{t('connections.title')}</h1></div>{error&&<p role="alert">{error}</p>}<section className="surface connection-list">{['graph','jira','crm'].map((key,i)=><div className="connection" key={key}><span className={'service-logo '+(['','blue','violet'][i])}>{['M','J','D'][i]}</span><div><h2>{['Microsoft','Jira','Dynamics 365'][i]}</h2><p>{t(['connections.graph','connections.jira','connections.crm'][i])}</p><span className={'pill'+(states[key]?.connected?' good':'')}>{t(!states[key]?'common.pleaseWait':states[key].connected?'detail.connected':'denseSettings.disconnected')}</span></div><button className="action" disabled={!!busy||(key==='jira'&&waiting)} onClick={()=>key==='crm'&&states[key]?.connected?advanced():void act(key)}>{t(!states[key]?'connections.check':states[key]?.connected?key==='crm'?'connections.manage':'connections.check':'connections.connect')}</button></div>)}</section><button className="text-action" onClick={advanced}>{t('connections.technical')}</button></div>
}
