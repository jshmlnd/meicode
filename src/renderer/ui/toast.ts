import { toast as show, type ToastOptions } from '@/components/toast'

/** A notice that leaves by itself. Returns its id. */
export const toast = (title: string, options?: Pick<ToastOptions, 'description'>): string =>
  show({ variant: 'timer', duration: 8000, title, ...options })
