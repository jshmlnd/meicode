import { send, type WindowContext } from './windows'

export function log(ctx: WindowContext, channel: string, text: string): void {
  send(ctx, 'output:append', channel, text)
}
