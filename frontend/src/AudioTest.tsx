import { useEffect, useRef, useState } from 'react'
import { Button, SettingsHeading } from './Controls'
import { AtlasIcon } from './AtlasIcon'
import { t } from './i18n'

type Options = { mic: string; loopback: string; captureLoopback: string }
type Levels = Partial<Record<'mic' | 'loopback', number>>

async function request(action: 'start'|'levels'|'stop', token: string, options?: Options) {
  const response = await fetch('/api/notes/audio-test/' + action, {
    method:'POST', headers:{'Content-Type':'application/json'}, keepalive:action === 'stop',
    body:JSON.stringify({token, ...options}),
  })
  const value = await response.json()
  if (!response.ok || !value.ok) throw new Error(value.error || t('errors.actionFailed'))
  return value
}

export function AudioTest({options, devices, reload, loading}: {
  options: Options; devices: {name:string; default?:boolean; loopback:boolean}[]
  reload: () => void; loading: boolean
}) {
  const [levels,setLevels] = useState<Levels>()
  const [error,setError] = useState('')
  const session = useRef<string>()
  const timer = useRef<number>()
  function stop() {
    window.clearTimeout(timer.current)
    const token = session.current
    session.current = undefined
    if (token) void request('stop',token).catch(()=>{})
    setLevels(undefined)
  }
  useEffect(()=>{
    const hide = () => { if (document.hidden) stop() }
    document.addEventListener('visibilitychange',hide)
    window.addEventListener('pagehide',stop)
    return () => {
      document.removeEventListener('visibilitychange',hide)
      window.removeEventListener('pagehide',stop)
      stop()
    }
  },[])
  async function start() {
    const token = crypto.randomUUID()
    session.current = token
    setLevels({})
    setError('')
    async function poll(first = false) {
      try {
        const {mic,loopback,captureLoopback} = options
        const data = first ? await request('start',token,{mic,loopback,captureLoopback}) : await request('levels',token)
        if (session.current !== token) {
          if (first) void request('stop',token).catch(()=>{})
          return
        }
        if (first ? !data.started : !data.levels) return stop()
        if (!first) setLevels(data.levels)
        timer.current = window.setTimeout(poll, 250)
      } catch (e) {
        if (session.current === token) { stop(); setError((e as Error).message) }
      }
    }
    await poll(true)
  }
  return <section className="dense-section test-audio">
    <SettingsHeading title={t('detail.liveLevels')} icon={<AtlasIcon name="audio"/>}>
      <button className="pref-icon" aria-label={t('settings.reloadDevices')} disabled={loading || !!levels} onClick={reload}>
        <AtlasIcon name="refresh"/>
      </button>
    </SettingsHeading>
    {(['mic','loopback'] as const).map(source=>{
      const enabled = source === 'mic' || options.captureLoopback !== 'false'
      const name = t(source==='mic'?'denseSettings.microphone':'denseSettings.pcPlayback')
      const device = devices.find(d=>d.loopback === (source==='loopback') && (options[source] ? d.name===options[source] : d.default))
      const value = levels?.[source]
      return <div key={source}>
        <strong>{name}</strong>
        <small>{!enabled ? t('detail.audioOff') : loading ? t('advancedText.checking') : device?.name || t('denseSettings.unavailable')}</small>
        {enabled && <div className="level-row">
          <meter className="audio-level" min="-100" max="0" value={value ?? -100} aria-label={name}/>
          <span>{value == null ? '—' : Math.round(value)+' dBFS'}</span>
        </div>}
      </div>
    })}
    {error && <p role="alert">{error}</p>}
    <Button variant="primary" disabled={loading} onClick={levels ? stop : start}>{t(levels?'workflow.stop':'workflow.test')}</Button>
    <small>{t('workflow.testHint')}</small>
  </section>
}
