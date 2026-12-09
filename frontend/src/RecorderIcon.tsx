/** Recorder control, with the same silhouette in ready and recording states. */
export function RecorderIcon({ recording = false }: { recording?: boolean }) {
  return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {recording ? <rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor" stroke="none" /> : <>
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" />
    </>}
  </svg>
}
