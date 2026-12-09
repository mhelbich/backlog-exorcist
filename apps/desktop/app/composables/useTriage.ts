import type { Mark } from '@backlog-exorcist/core'
import type { Row } from '~/lib/library-row'

/** What happened to one game, for undo and the summary. */
interface Step {
  appId: number
  /** The mark set, or null for a skip. */
  mark: Mark | null
  /** The mark before, to restore on undo. */
  previous: Mark | null
}

/**
 * Card triage in the details panel (roadmap, slice 3): one game after another, most likely junk
 * first. The deck is fixed when it starts, so marking doesn't reshuffle it.
 *
 * - running: the panel shows the current game, the keys decide
 * - summary: ended (Esc, close, or the last game); can continue where it stopped
 * - off: the panel is the plain details again
 */
export function useTriage(rowOf: (appId: number) => Row | undefined) {
  const { setMark } = useLibrary()
  const state = ref<'off' | 'running' | 'summary'>('off')
  const deck = ref<number[]>([])
  const position = ref(0)
  const steps = ref<Step[]>([])

  // setMark reads, changes and writes all marks: one at a time, so quick keys don't lose one.
  let writes: Promise<unknown> = Promise.resolve()
  const write = (appId: number, mark: Mark | null) => {
    writes = writes.then(() => setMark([appId], mark))
  }

  const done = computed(() => position.value >= deck.value.length)
  const current = computed(() => (state.value === 'running' ? (deck.value[position.value] ?? null) : null))
  const counts = computed(() => ({
    junk: steps.value.filter((s) => s.mark === 'junk').length,
    keep: steps.value.filter((s) => s.mark === 'keep').length,
    skipped: steps.value.filter((s) => s.mark === null).length,
  }))

  return {
    state: readonly(state),
    deck: readonly(deck),
    position: readonly(position),
    current,
    done,
    counts,
    canUndo: computed(() => steps.value.length > 0),
    start(appIds: readonly number[]) {
      deck.value = [...appIds]
      position.value = 0
      steps.value = []
      state.value = appIds.length > 0 ? 'running' : 'off'
    },
    /** Mark the current game (or skip it with null) and move on. */
    decide(mark: Mark | null) {
      const appId = current.value
      if (appId === null) return
      steps.value.push({ appId, mark, previous: rowOf(appId)?.mark ?? null })
      if (mark !== null) write(appId, mark)
      position.value += 1
      if (done.value) state.value = 'summary'
    },
    /** Back to the last game, with its mark as it was. */
    undo() {
      const last = steps.value.pop()
      if (!last) return
      if (last.mark !== null) write(last.appId, last.previous)
      position.value = Math.max(0, deck.value.indexOf(last.appId))
      state.value = 'running'
    },
    end() {
      if (state.value === 'running') state.value = 'summary'
    },
    resume() {
      if (!done.value) state.value = 'running'
    },
    close() {
      state.value = 'off'
    },
  }
}
