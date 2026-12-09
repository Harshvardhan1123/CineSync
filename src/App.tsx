import { PartyContext } from './PartyContext'
import { useWatchParty } from './hooks/useWatchParty'
import { Landing } from './components/Landing'
import { RoomPage } from './components/room/RoomPage'
import { ToastStack } from './components/ToastStack'

export default function App() {
  const party = useWatchParty()
  return (
    <PartyContext.Provider value={party}>
      {party.phase === 'room' ? <RoomPage /> : <Landing />}
      <ToastStack />
    </PartyContext.Provider>
  )
}
