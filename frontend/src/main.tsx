import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { WorkspaceChrome } from './WorkspaceChrome'
import { MeetingNotes } from './MeetingNotes'
import './index.css'
import './settings-design.css'
import './workspace-design.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {new URLSearchParams(window.location.search).get('view') === 'notes' ? <MeetingNotes /> : <WorkspaceChrome><App /></WorkspaceChrome>}
  </StrictMode>,
)
