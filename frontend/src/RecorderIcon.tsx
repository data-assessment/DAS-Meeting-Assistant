export function RecorderIcon({ recording = false }: { recording?: boolean }) {
  const size = recording ? 16 : 28
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {recording ? <rect x="6" y="6" width="12" height="12" fill="currentColor" stroke="none" /> : <>
      <path d="M12 19v3m7-12v2a7 7 0 0 1-14 0v-2" /><rect x="8.5" y="1" width="7" height="14" rx="3.5" fill="currentColor" stroke="none" />
    </>}
  </svg>
}
