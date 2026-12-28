import type { LanguageModelUsage, UIMessage } from 'ai'
import { toast } from '../ui/toast'
import { create } from 'zustand'
import type { Change } from '../../shared/api'
import { errorText } from '../errors'
import type { Asked } from './tools'

// Apart from run.ts, so that commands can be registered without loading the AI SDK.

export interface About {
  /** When it was sent, or began. */
  at?: number
  /** Which model answered. */
  model?: string
  usage?: LanguageModelUsage
  /** How many tokens fit, if only the answer says. */
  context?: number
  /** About how many tokens the skills that are always on take in every request. */
  skills?: number
}
export type AgentMessage = UIMessage<About>

export interface AgentChat {
  messages: AgentMessage[]
  running: boolean
  status: string | null
  error: string | null
  /** What shows instead of the chat. */
  page: 'settings' | 'history' | 'usage' | 'skills' | null
  /** What tool calls wait for, by call id. */
  asked: Record<string, Asked>
  /** By the id of the message that started the run. */
  checkpoints: Record<string, string>
  /** What is different since the latest run began. */
  changes: { checkpoint: string; files: Change[] } | null
}

export const EMPTY: AgentChat = {
  messages: [], running: false, status: null, error: null, asked: {}, checkpoints: {}, changes: null, page: null
}
export const useAgent = create<AgentChat>()(() => EMPTY)

export async function loadChanges(checkpoint: string): Promise<void> {
  try {
    const files = await window.meicode.agent.changes(checkpoint)
    const { checkpoints } = useAgent.getState()
    // Another run or chat may have begun meanwhile.
    if (Object.values(checkpoints).at(-1) === checkpoint) useAgent.setState({ changes: { checkpoint, files } })
  } catch (e) {
    toast('Could not list the changed files', { description: errorText(e) })
  }
}
