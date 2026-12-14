/**
 * Release notes for display: one CHANGELOG.md section as the update dialog gets it from
 * latest.json ("### Added" headings, "- " items, wrapped lines indented). The About page gets the
 * whole changelog parsed at build time by scripts/changelog.ts, which reads the same format.
 */
export interface NoteGroup {
  title: string
  items: string[]
}

export function parseNotes(markdown: string): NoteGroup[] {
  const groups: NoteGroup[] = []
  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const heading = /^#{2,4} (.+?)\s*$/.exec(line)
    if (heading?.[1]) groups.push({ title: heading[1], items: [] })
    else if (/^[-*] /.test(line)) {
      if (groups.length === 0) groups.push({ title: '', items: [] })
      groups.at(-1)?.items.push(line.slice(2).trim())
    } else if (/^\s+\S/.test(line)) {
      const items = groups.at(-1)?.items
      if (items && items.length > 0) items[items.length - 1] = `${items.at(-1) ?? ''} ${line.trim()}`
    } else if (line.trim() !== '') {
      // A plain paragraph: shown as an item of its own.
      if (groups.length === 0) groups.push({ title: '', items: [] })
      groups.at(-1)?.items.push(line.trim())
    }
  }
  return groups.filter((g) => g.items.length > 0)
}

export type NotePiece = { kind: 'text' | 'bold' | 'code'; text: string }

/** `code`, **bold** and [links](url) (shown as their text); everything else as written. No HTML. */
export function notePieces(item: string): NotePiece[] {
  const out: NotePiece[] = []
  const pattern = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\([^)]+\)/g
  let last = 0
  for (const m of item.matchAll(pattern)) {
    if (m.index > last) out.push({ kind: 'text', text: item.slice(last, m.index) })
    if (m[1] !== undefined) out.push({ kind: 'code', text: m[1] })
    else if (m[2] !== undefined) out.push({ kind: 'bold', text: m[2] })
    else out.push({ kind: 'text', text: m[3] ?? '' })
    last = m.index + m[0].length
  }
  if (last < item.length) out.push({ kind: 'text', text: item.slice(last) })
  return out
}
