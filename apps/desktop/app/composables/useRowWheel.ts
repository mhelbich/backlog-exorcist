/**
 * A radial menu ("wheel") for one row: press the left mouse button on a row and drag, or hold it,
 * and the wheel opens where the press was. Releasing over a segment runs it; releasing in the
 * center, outside the wheel or pressing Escape cancels. A plain click isn't affected.
 */

export type WheelColor = 'primary' | 'info' | 'success' | 'warning' | 'error' | 'neutral'

export interface WheelSegment {
  readonly id: string
  readonly label: string
  readonly icon?: string
  readonly color: WheelColor
  /** Angles in degrees, clockwise from the right (screen coordinates): from < to. */
  readonly from: number
  readonly to: number
  /** The game already has it: choosing it removes it. */
  readonly current?: boolean
  readonly disabled?: boolean
  /** Runs on release, with the pointer position (for menus opened there). */
  readonly run?: (point: { x: number; y: number }) => void
}

/** Radii of the wheel in px: the center cancels, the ring holds the segments. */
export const WHEEL_INNER = 38
export const WHEEL_OUTER = 128
/** Past this distance from the press, a drag opens the wheel. */
const DRAG_PX = 8
/** Holding this long without moving opens it too. */
const HOLD_MS = 250

/** The segment under this offset from the wheel's center, or null for the center and disabled segments. */
export function segmentAt(segments: readonly WheelSegment[], dx: number, dy: number): WheelSegment | null {
  const distance = Math.hypot(dx, dy)
  // Past the outer edge still counts, so a quick flick lands where it points.
  if (distance < WHEEL_INNER) return null
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI
  const hit = segments.find((s) => [angle, angle + 360, angle - 360].some((a) => a >= s.from && a < s.to))
  return hit && !hit.disabled ? hit : null
}

/** Elements that keep their own click: a press on them doesn't start the wheel. */
const INTERACTIVE = 'a, button, input, label, select, textarea, [role="checkbox"]'

export function useRowWheel<T>(menuFor: (row: T) => { subject: string; segments: WheelSegment[] }) {
  const wheel = reactive({
    open: false,
    /** Center of the wheel, kept inside the window. */
    x: 0,
    y: 0,
    segments: [] as WheelSegment[],
    subject: '',
    activeId: null as string | null,
  })

  let hovered: T | null = null
  /** Rows report hover (pointerenter); the press uses the row under the pointer. */
  const onHover = (_e: Event, row: { original: T } | null) => (hovered = row?.original ?? null)

  let press: { x: number; y: number; row: T; timer: number } | null = null

  function open() {
    if (!press) return
    window.clearTimeout(press.timer)
    const margin = WHEEL_OUTER + 8
    wheel.x = Math.min(Math.max(press.x, margin), window.innerWidth - margin)
    wheel.y = Math.min(Math.max(press.y, margin), window.innerHeight - margin)
    Object.assign(wheel, menuFor(press.row))
    wheel.activeId = null
    wheel.open = true
  }

  function onMove(e: PointerEvent) {
    if (!press) return
    if (!wheel.open) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > DRAG_PX) open()
      else return
    }
    wheel.activeId = segmentAt(wheel.segments, e.clientX - wheel.x, e.clientY - wheel.y)?.id ?? null
  }

  function onUp(e: PointerEvent) {
    if (!press) return
    const wasOpen = wheel.open
    const chosen = wasOpen ? segmentAt(wheel.segments, e.clientX - wheel.x, e.clientY - wheel.y) : null
    stop()
    if (!wasOpen) return
    // The release would click the row (toggling its selection): swallow that one click.
    window.addEventListener('click', swallow, { capture: true, once: true })
    window.setTimeout(() => {
      window.removeEventListener('click', swallow, { capture: true })
    }, 0)
    chosen?.run?.({ x: e.clientX, y: e.clientY })
  }

  function onKey(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !press) return
    e.preventDefault()
    e.stopPropagation()
    const wasOpen = wheel.open
    stop()
    if (wasOpen) window.addEventListener('click', swallow, { capture: true, once: true })
  }

  function swallow(e: Event) {
    e.preventDefault()
    e.stopPropagation()
  }

  function stop() {
    if (press) window.clearTimeout(press.timer)
    press = null
    wheel.open = false
    wheel.activeId = null
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', stop)
    window.removeEventListener('keydown', onKey, { capture: true })
  }

  /** Bind to the table's wrapper (pointerdown). */
  function onPointerdown(e: PointerEvent) {
    if (e.button !== 0 || e.pointerType === 'touch' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return
    const target = e.target as Element | null
    if (!target?.closest('tbody tr') || target.closest(INTERACTIVE) || hovered === null) return
    stop()
    press = { x: e.clientX, y: e.clientY, row: hovered, timer: window.setTimeout(open, HOLD_MS) }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('keydown', onKey, { capture: true })
  }

  onScopeDispose(stop)

  return { wheel, onHover, onPointerdown }
}
