const glyphs = {
  'log-in': <><path d="M10 17l5-5-5-5M15 12H3M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7"/></>,
  'info': <><circle cx="12" cy="12" r="10"/><path d="M12 16v-4m0-4h.01"/></>,
  'users': <><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m16 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/><circle cx="10" cy="7" r="4"/></>,
  'shield': <><path d="M20 13c0 5-5.5 8-8 9-2.5-1-8-4-8-9V5c3 0 6-1.5 8-3 2 1.5 5 3 8 3z"/></>,
  'file-audio': <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M10 17v-6l5-1v6"/><ellipse cx="8.5" cy="17.5" rx="1.5" ry="1"/><ellipse cx="13.5" cy="16.5" rx="1.5" ry="1"/></>,
  'cloud-upload': <><path d="M7 17a5 5 0 0 1-1-9.9A7 7 0 0 1 19 8a4.5 4.5 0 0 1 0 9M12 21V11m-4 4 4-4 4 4"/></>,
  'circle-alert': <><circle cx="12" cy="12" r="10"/><path d="M12 8v4m0 4h.01"/></>,
}

export function AtlasIcon({ name }: { name: keyof typeof glyphs }) {
  return <svg className="atlas-icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{glyphs[name]}</svg>
}
