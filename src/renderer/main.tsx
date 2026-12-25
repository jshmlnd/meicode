import { createRoot } from 'react-dom/client'
import './agent/agent.css'
import './styles.css'
import { App } from './App'
import { TerminalWindow } from './panel/TerminalWindow'

createRoot(document.getElementById('root')!).render(location.hash === '#terminal' ? <TerminalWindow /> : <App />)
