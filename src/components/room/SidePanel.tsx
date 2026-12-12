import { useState } from 'react'
import { VideoCallPanel } from './VideoCallPanel'
import { ChatPanel } from './ChatPanel'

export function SidePanel() {
  const [chatOpen, setChatOpen] = useState(true)

  return (
    <aside className="relative flex w-full shrink-0 flex-col gap-3 lg:h-full lg:min-h-0 lg:w-[clamp(290px,20vw,420px)]">
      <VideoCallPanel expanded={!chatOpen} />
      <ChatPanel open={chatOpen} onOpenChange={setChatOpen} />
    </aside>
  )
}
