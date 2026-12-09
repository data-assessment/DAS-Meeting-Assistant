/** Recorder control, with the same silhouette in ready and recording states. */
export function RecorderIcon({ recording = false }: { recording?: boolean }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {recording ? <rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor" stroke="none" /> : <>
      <path d="M12 19v3" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><rect x="9" y="2" width="6" height="13" rx="3" />
    </>}
  </svg>
}
