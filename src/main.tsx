import { createRoot } from 'react-dom/client'
import App from './App'
import { initStreamCache } from './lib/streamCache'
import './index.css'

void initStreamCache()

createRoot(document.getElementById('root')!).render(<App />)
