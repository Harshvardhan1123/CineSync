import { VideoCallPanel } from './VideoCallPanel'
import { ChatPanel } from './ChatPanel'

export function SidePanel() {
  return (
    <aside className="flex w-full shrink-0 flex-col gap-3 lg:h-full lg:min-h-0 lg:w-[clamp(290px,20vw,420px)]">
      <VideoCallPanel />
      <ChatPanel />
    </aside>
  )
}
