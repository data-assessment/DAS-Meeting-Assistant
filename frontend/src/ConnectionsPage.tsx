import {useEffect,useState} from 'react'
import {t} from './i18n'
export function ConnectionsPage({advanced}:{advanced:()=>void}){
 const [states,setStates]=useState<Record<string,{connected?:boolean}>>({}),[error,setError]=useState(''),[busy,setBusy]=useState('')
 async function status(service:string){const response=await fetch(`/api/${service}/status`,{cache:'no-store'});const value=await response.json();if(!response.ok||value.ok===false)throw Error(value.error||t('errors.actionFailed'));return value}
 useEffect(()=>{
   let active=true
   { const service='graph'
     status(service).then(value=>{if(active)setStates(old=>({...old,[service]:value}))})
       .catch(e=>{if(active)setError(e.message)})
   }
   return ()=>{active=false}
 },[])
 async function act(service:string){
   setBusy(service);setError('')
   try {
     if(states[service] && !states[service].connected) {
       const response=await fetch('/api/sign-in',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
       const result=await response.json()
       if(!response.ok||!result.ok)throw Error(result.error||t('errors.actionFailed'))
     }
     const value=await status(service)
     setStates(old=>({...old,[service]:value}))
   }catch(e){setError((e as Error).message)}finally{setBusy('')}
 }
 return <div className="workspace-detail connections-page"><div className="page-heading"><h1>{t('connections.title')}</h1></div>{error&&<p role="alert">{error}</p>}<section className="surface connection-list"><div className="connection"><span className="service-logo">M</span><div><h2>Microsoft</h2><p>{t('connections.graph')}</p><span className={'pill'+(states.graph?.connected?' good':'')}>{t(!states.graph?'common.pleaseWait':states.graph.connected?'detail.connected':'denseSettings.disconnected')}</span></div><button className="action" disabled={!!busy} onClick={()=>void act('graph')}>{t(!states.graph?'connections.check':states.graph?.connected?'connections.check':'connections.connect')}</button></div></section><button className="text-action" onClick={advanced}>{t('connections.technical')}</button></div>
}
