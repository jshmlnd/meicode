import { create } from 'zustand'
import { toast as show, type ToastOptions } from '@/components/toast'

export interface Notice {
  id: string
  title: string
  text?: string
  at: number
  read: boolean
  /** Runs when it is pressed in the list. */
  open?: () => void
}

const MAX_NOTICES = 100
/** The newest first. Gone when the window closes. */
export const useNotices = create<{ list: Notice[] }>()(() => ({ list: [] }))

/** Adds to the list behind the bell, without a toast. */
export function notify(title: string, more: Pick<Notice, 'text' | 'open'> = {}): void {
  const notice: Notice = { ...more, id: crypto.randomUUID(), title, at: Date.now(), read: false }
  useNotices.setState(({ list }) => ({ list: [notice, ...list].slice(0, MAX_NOTICES) }))
}

/** A notice that leaves by itself, and stays in the list behind the bell. Returns its id. */
export const toast = (title: string, options?: Pick<ToastOptions, 'description'>): string => {
  notify(title, { text: typeof options?.description === 'string' ? options.description : undefined })
  return show({ variant: 'timer', duration: 8000, title, ...options })
}
