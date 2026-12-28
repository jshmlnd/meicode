import { useMemo } from 'react'
import { DataGrid } from '@/components/data-grid'
import { JsonViewer } from '@/components/json-viewer'
import { parseCsv } from './csv'
import { useDocText } from './useDocText'

// Both draw every open row, so more than this would make the window stutter.
const MAX_JSON = 500_000
const MAX_ROWS = 1000

export function JsonPreview({ doc }: { doc: string }) {
  const { text, error } = useDocText(doc)
  const { data, problem } = useMemo(() => {
    if (text === undefined) return {}
    if (text.length > MAX_JSON) return { problem: 'It is larger than 500 KB.' }
    try {
      return { data: { value: JSON.parse(text) as unknown } }
    } catch (e) {
      return { problem: `It is not valid JSON. ${(e as Error).message}` }
    }
  }, [text])
  if (error || problem) return <p className="empty">Could not preview this. {error ?? problem}</p>
  return data ? <JsonViewer size="sm" className="preview" data={data.value} /> : null
}

type Row = Record<string, string | number>

export function TablePreview({ doc }: { doc: string }) {
  const { text, error } = useDocText(doc)
  const table = useMemo(() => {
    if (text === undefined) return
    const [head = [], ...body] = parseCsv(text, doc.toLowerCase().endsWith('.tsv') ? '\t' : ',', MAX_ROWS + 2)
    const width = Math.max(head.length, ...body.map((r) => r.length))
    return {
      columns: Array.from({ length: width }, (_, i) => ({ key: `c${i}`, label: head[i] || `Column ${i + 1}` })),
      // Numbers sort as numbers.
      rows: body.slice(0, MAX_ROWS).map((cells, i): Row => ({
        id: i,
        ...Object.fromEntries(Array.from({ length: width }, (_, c) => [`c${c}`, numeric(cells[c] ?? '')]))
      })),
      more: body.length > MAX_ROWS
    }
  }, [text, doc])
  if (error) return <p className="empty">Could not preview this. {error}</p>
  if (!table) return null
  if (table.columns.length === 0) return <p className="empty">The table is empty.</p>
  return (
    <>
      {table.more && <p className="empty">Only the first {MAX_ROWS.toLocaleString('en-US')} rows are shown.</p>}
      {/* Its columns are kept from the first time, so other ones need a new grid. */}
      <DataGrid key={table.columns.map((c) => c.label).join('\0')} size="sm" className="preview" label="Table" rowKey="id" columns={table.columns} rows={table.rows} />
    </>
  )
}

/** Only what looks the same as a number, so 007 and 1.50 stay as they are. */
const numeric = (cell: string): string | number => (cell !== '' && String(Number(cell)) === cell ? Number(cell) : cell)
