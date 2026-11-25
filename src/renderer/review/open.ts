import { openText } from '../editor/actions'
import type { Finding } from './findings'

export function openFinding({ path, line }: Finding): void {
  openText({ kind: 'file', path }, { line, column: 1 })
}
