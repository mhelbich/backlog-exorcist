import { isComplete, type Automation, type ChangeOrigin, type LibraryEntry, type Mark } from '@backlog-exorcist/core'
import { kindLabels, markLabels } from '~/lib/labels'
import { errorMessage, inDesktopApp, steamSync } from '~/lib/services'

/**
 * Rules (automations in the code): standing conditions whose changes show up in the outbox as soon
 * as a game matches (ADR 0023). Shared by the Organize page, triage and the game details.
 */
const rules = ref<Automation[] | null>(null)
let loaded: Promise<void> | null = null

async function load(): Promise<void> {
  rules.value = await steamSync.getAutomations()
}

const or = (words: string[]) => (words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`)

/** What a rule does, for its card and the outbox: "hide, add to "Junk" and remove from "Games"". */
export function ruleAction(rule: Automation): string {
  const actions = [
    ...(rule.visibility === 'unchanged' ? [] : [rule.visibility]),
    ...(rule.collection === null ? [] : [`add to "${rule.collection}"`]),
    ...(rule.removeFrom === null ? [] : [`remove from "${rule.removeFrom}"`]),
  ]
  if (actions.length === 0) return '…'
  return actions.length < 2 ? (actions[0] ?? '') : `${actions.slice(0, -1).join(', ')} and ${actions.at(-1)}`
}

/** "Playtest or Test server marked Junk → hide and add to "Junk"". */
export function ruleSummary(rule: Automation): string {
  const who = rule.kinds.length > 0 ? or(rule.kinds.map((k) => kindLabels[k])) : 'Games'
  const marked = rule.marks.length > 0 ? ` marked ${or(rule.marks.map((m) => markLabels[m]))}` : ''
  return `${who}${marked} → ${ruleAction(rule)}`
}

export function useRules() {
  const toast = useToast()
  // Exceptions belong to the pending list: they change with every discard.
  const { exceptions, reload: reloadPending } = usePendingChanges()
  if (inDesktopApp && loaded === null) loaded = load().catch(() => undefined)

  return {
    rules: readonly(rules),
    exceptions,
    reload: load,

    /** Shows the edit at once and stores it; a rejected edit reloads what's stored. Returns whether it was stored. */
    async save(next: Automation[]): Promise<boolean> {
      rules.value = next
      try {
        rules.value = await steamSync.saveAutomations(next)
        return true
      } catch (e) {
        toast.add({ title: 'Could not save the rule', description: errorMessage(e), color: 'error' })
        await load().catch(() => undefined)
        return false
      }
    },

    async reset(): Promise<void> {
      rules.value = await steamSync.resetAutomations()
      await reloadPending()
    },

    async clearExceptions(ruleId: string): Promise<void> {
      await steamSync.clearRuleExceptions(ruleId)
      await reloadPending()
    },

    ruleById: (id: string) => rules.value?.find((r) => r.id === id) ?? null,

    /** "Rule: Games marked Junk → hide", "Status: Playing"; null for changes you made yourself. */
    originLabel(origin: ChangeOrigin): string | null {
      if (origin.kind === 'status') return `Status: ${origin.status}`
      if (origin.kind === 'rule') {
        const rule = rules.value?.find((r) => r.id === origin.ruleId)
        return rule ? `Rule: ${ruleSummary(rule)}` : 'A rule (since deleted)'
      }
      return null
    },

    /**
     * What marking this game would make the enabled rules do in Steam, for the Keep and Junk buttons:
     * "hides in Steam". Null when no rule reacts to the mark alone.
     */
    consequence(mark: Mark, entry: Pick<LibraryEntry, 'steam'> | null): string | null {
      const kind = entry?.steam?.kind ?? null
      const matching = (rules.value ?? []).filter(
        (r) => r.enabled && isComplete(r) && r.marks.includes(mark) && (r.kinds.length === 0 || (kind !== null && r.kinds.includes(kind))),
      )
      const verbs = new Set<string>()
      for (const r of matching) {
        if (r.visibility === 'hide') verbs.add('hides')
        if (r.visibility === 'unhide') verbs.add('unhides')
        if (r.collection !== null) verbs.add(`adds to "${r.collection}"`)
        if (r.removeFrom !== null) verbs.add(`removes from "${r.removeFrom}"`)
      }
      if (verbs.size === 0) return null
      const list = [...verbs]
      return `${list.length < 2 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`} in Steam`
    },
  }
}
