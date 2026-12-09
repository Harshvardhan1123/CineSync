import { createContext, useContext } from 'react'
import type { WatchParty } from './hooks/useWatchParty'

export const PartyContext = createContext<WatchParty | null>(null)

export function useParty(): WatchParty {
  const value = useContext(PartyContext)
  if (!value) throw new Error('useParty must be used inside <PartyContext.Provider>')
  return value
}
