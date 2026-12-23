import { Button } from './Controls'
import { DetailBack } from './DetailBack'
import { t } from './i18n'

type Source = 'mic' | 'loopback'
type Level = { frames: number; dbfs: number; frameAge: number | null }
export type CaptureStatus = {
  metrics?: Partial<Record<Source, Level>>
  deviceNames?: Partial<Record<Source, string>>
  recognitionLanguage?: string
  detectedLanguage?: string
  segmentCount?: number
  lastSpeechSeconds?: number | null
  warning?: string
  error?: string
}

type Props = {
  playbackEnabled: boolean
  capture?: CaptureStatus | null
  back: () => void
  backLabel?: string
  settings?: () => void
  error: string
}

export function RecordingAudio({ capture, back, backLabel, settings, error, playbackEnabled }: Props) {
  const automatic = capture?.recognitionLanguage === 'auto'
  const detected = capture?.detectedLanguage
  const languageNames: Record<string, string> = {
    'de-DE': t('settings.languages.german'),
    'en-US': t('settings.languages.english'),
    'fr-FR': t('settings.languages.french'),
    'es-ES': 'Español',
    'it-IT': 'Italiano',
  }
  const language = automatic ? detected : capture?.recognitionLanguage
  const offset = capture?.lastSpeechSeconds
  const lastSpeech = offset == null ? '—' : `${Math.floor(offset / 60)}:${String(Math.floor(offset % 60)).padStart(2, '0')}`
  const warning = error || capture?.error || capture?.warning

  return <section className="audio-page compact-audio">
    <DetailBack label={backLabel || t(settings ? 'transcriptView.backRecorder' : 'denseSettings.backSettings')} onBack={back} />
    <div className="audio-heading">
      <h1>{t('detail.audioTitle')}</h1>
      {settings && <Button compact onClick={settings}>{t('navigation.settings')}</Button>}
    </div>
    <p className="audio-caption">{t('detail.liveLevels')}</p>
    <div className="audio-inputs">
      {(['mic', 'loopback'] as const).map(source => {
        if (source === 'loopback' && !playbackEnabled) return null
        const label = t(source === 'mic' ? 'denseSettings.microphone' : 'denseSettings.playbackDevice')
        const level = capture?.metrics?.[source]
        const current = !error && !capture?.error && level && level.frames > 0 && level.frameAge != null && level.frameAge < 3
        return <section key={source}>
          <div className="audio-source">
            <h2>{label}</h2>
            <span>{t(current ? 'detail.received' : 'detail.noFrames')}</span>
          </div>
          <div className="audio-device">{capture?.deviceNames?.[source] || '—'}</div>
          {current && <div className="level-row">
            <meter className="audio-level" min={-100} max={0} value={level.dbfs} aria-label={label} aria-valuetext={Math.round(level.dbfs) + ' dBFS'} />
            <span>{Math.round(level.dbfs)} dBFS</span>
          </div>}
        </section>
      })}
    </div>
    {warning && <p role="alert">{warning}</p>}
    <dl className="audio-facts">
      <div>
        <dt>{t(automatic && detected ? 'detail.lastDetected' : 'detail.language')}</dt>
        <dd>{language ? languageNames[language] || language : automatic ? t('settings.languages.auto') : '—'}</dd>
      </div>
      <div><dt>{t('detail.segments')}</dt><dd>{capture?.segmentCount ?? '—'}</dd></div>
      <div><dt>{t('detail.lastSpeech')}</dt><dd>{lastSpeech}</dd></div>
    </dl>
  </section>
}
