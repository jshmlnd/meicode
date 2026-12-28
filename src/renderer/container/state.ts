import { create } from 'zustand'

/** What the window knows about dev containers: config is the offer, inside is where it runs. */
export const useContainer = create<{ config: string | null; inside: string | null; busy: boolean }>()(() => ({ config: null, inside: null, busy: false }))
