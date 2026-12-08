<script setup lang="ts">
import { describeEdit, MAX_COLLECTION_NAME, queuedCollectionNames, type CollectionEdit, type CollectionInfo } from '@backlog-exorcist/core'
import { inDesktopApp } from '~/lib/services'
import { dotClass } from '~/composables/useStatusGroup'

const toast = useToast()
const { view, loading, load } = useLibrary()
const { edits, pending, ready, queueEdit, discardEdits } = usePendingChanges()
const statusGroup = useStatusGroup()

onMounted(async () => {
  if (!inDesktopApp) return
  if (!view.value) await load()
  await ready()
})

interface Row {
  key: string
  /** The name in Steam now; for a queued new collection, its name. */
  name: string
  info: CollectionInfo | null
  /** The queued edit for this collection, if any. */
  edit: CollectionEdit | null
  /** Queued game changes that add to or remove from it. */
  queuedGames: number
}

const rows = computed<Row[]>(() => {
  const collections = view.value?.collections ?? []
  const editFor = (id: string) => edits.value.find((e) => e.kind !== 'create' && e.id === id) ?? null
  const queuedFor = (name: string) => pending.value.filter((c) => c.kind === 'collection' && c.collection === name).length
  const existing = collections.map((c): Row => {
    const edit = editFor(c.id)
    return { key: c.id, name: c.name, info: c, edit, queuedGames: queuedFor(edit?.kind === 'rename' ? edit.to : c.name) }
  })
  const created = edits.value
    .filter((e) => e.kind === 'create')
    .map((e): Row => ({ key: `new:${e.name}`, name: e.name, info: null, edit: e, queuedGames: queuedFor(e.name) }))
  return [...existing, ...created].sort((a, b) => a.name.localeCompare(b.name))
})

/** The play status a collection backs (ADR 0017): by ID once it exists, by name while its creation is queued. */
function statusOf(row: Row) {
  return (
    statusGroup.statuses.value?.find((s) => (row.info ? s.collectionId === row.info.id : s.state === 'queued' && s.name === row.name)) ?? null
  )
}

// A click on a collection opens the library with its games: the status view for a status collection,
// otherwise all apps filtered to the collection.
const libraryViews = useLibraryViews()
function openInLibrary(row: Row) {
  if (!row.info) return
  libraryViews.resetFilters()
  const status = statusOf(row)
  if (status) {
    libraryViews.viewId.value = `status:${status.key}`
  } else {
    libraryViews.viewId.value = 'all'
    libraryViews.collection.value = `c:${row.name}`
  }
  void navigateTo('/')
}

/** Names as the queue will leave them, to catch duplicates. */
const takenNames = computed(() => new Set(queuedCollectionNames(view.value?.collections ?? [], edits.value)))

function nameProblem(name: string, current: string | null): string | null {
  const trimmed = name.trim()
  if (trimmed === '') return null
  if (Array.from(trimmed).length > MAX_COLLECTION_NAME) return `At most ${MAX_COLLECTION_NAME} characters.`
  if (trimmed !== current && takenNames.value.has(trimmed)) return 'A collection with this name exists already.'
  return null
}

function queued(what: string) {
  toast.add({
    title: what,
    description: 'Queued. Nothing changes in Steam until you apply it on the Steam page.',
    actions: [{ label: 'Review', color: 'neutral', variant: 'outline', onClick: () => void navigateTo('/steam') }],
  })
}

// ---- dialogs -------------------------------------------------------------
const dialog = reactive<{ kind: 'create' | 'rename' | 'delete' | null; row: Row | null; name: string }>({ kind: null, row: null, name: '' })
const dialogOpen = computed({
  get: () => dialog.kind !== null,
  set: (open: boolean) => {
    if (!open) dialog.kind = null
  },
})
const currentName = (row: Row) => (row.edit?.kind === 'rename' ? row.edit.to : row.name)
const problem = computed(() => nameProblem(dialog.name, dialog.kind === 'rename' && dialog.row ? currentName(dialog.row) : null))

function openCreate() {
  Object.assign(dialog, { kind: 'create', row: null, name: '' })
}
function openRename(row: Row) {
  Object.assign(dialog, { kind: 'rename', row, name: currentName(row) })
}
function openDelete(row: Row) {
  Object.assign(dialog, { kind: 'delete', row, name: '' })
}

async function confirm() {
  const { kind, row } = dialog
  const name = dialog.name.trim()
  dialog.kind = null
  if (kind === 'create' && name !== '') {
    if (await queueEdit({ kind: 'create', name })) queued(`Create "${name}"`)
  } else if (kind === 'rename' && row?.info && name !== '' && name !== currentName(row)) {
    if (await queueEdit({ kind: 'rename', id: row.info.id, from: currentName(row), to: name })) queued(`Rename "${row.name}" to "${name}"`)
  } else if (kind === 'delete' && row?.info) {
    if (await queueEdit({ kind: 'delete', id: row.info.id, name: currentName(row) })) queued(`Delete "${row.name}"`)
  }
  // Status collections follow queued renames and deletes.
  await statusGroup.reload()
}

const games = (n: number) => `${n} game${n === 1 ? '' : 's'}`
</script>

<template>
  <PagePanel id="collections" title="Collections" icon="i-lucide-folders">
    <div class="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <UAlert
        v-if="!inDesktopApp"
        color="warning"
        variant="subtle"
        icon="i-lucide-monitor-x"
        title="Not running inside the desktop app"
        description="Collections come from the Steam client. Start the app with `pnpm desktop`."
      />

      <StatusGroupCard v-if="inDesktopApp" />

      <UCard>
        <template #header>
          <div class="flex items-center justify-between gap-4">
            <div>
              <h2 class="font-semibold">Collections</h2>
              <p class="text-sm text-muted">
                Edits are queued and applied on the Steam page, like changes to games. Deleting a collection keeps its games.
              </p>
            </div>
            <UButton icon="i-lucide-folder-plus" :disabled="!view?.steamReadAt" class="shrink-0" @click="openCreate">New collection</UButton>
          </div>
        </template>

        <p v-if="loading" class="text-sm text-muted">Loading…</p>
        <p v-else-if="!view?.steamReadAt" class="text-sm text-muted">
          No collections yet: read from Steam in the library first (needs debug mode, see the Steam page).
        </p>
        <p v-else-if="rows.length === 0" class="text-sm text-muted">Steam has no collections of yours.</p>

        <ul v-else class="divide-y divide-default">
          <li v-for="row in rows" :key="row.key" class="flex items-center gap-3 py-2">
            <UIcon
              :name="row.info?.dynamic ? 'i-lucide-folder-search' : row.info?.id === 'favorite' ? 'i-lucide-star' : 'i-lucide-folder'"
              class="size-4 shrink-0 text-muted"
            />
            <div class="flex min-w-0 flex-1 flex-col items-start">
              <!-- A collection that exists opens the library with its games. -->
              <component
                :is="row.info ? 'button' : 'span'"
                :type="row.info ? 'button' : undefined"
                class="max-w-full truncate text-left text-sm font-medium"
                :class="[
                  { 'text-muted line-through': row.edit?.kind === 'delete' },
                  row.info ? 'hover:underline focus-visible:underline focus:outline-none' : '',
                ]"
                @click="openInLibrary(row)"
              >
                <template v-if="row.edit?.kind === 'rename'">
                  <span class="text-muted line-through">{{ row.name }}</span> → {{ row.edit.to }}
                </template>
                <template v-else>{{ row.name }}</template>
              </component>
              <span class="text-xs text-muted">
                {{ row.info ? games(row.info.size) : 'empty' }}
                <template v-if="row.queuedGames > 0"> · {{ row.queuedGames }} queued game change{{ row.queuedGames === 1 ? '' : 's' }}</template>
              </span>
            </div>

            <UBadge v-if="statusOf(row)" color="neutral" variant="subtle" size="sm" class="gap-1.5">
              <span class="size-2 rounded-full" :class="dotClass(statusGroup.colorOf(statusOf(row)?.key ?? ''))" />
              Play status
            </UBadge>
            <UBadge v-if="row.info?.dynamic" color="neutral" variant="subtle" size="sm">Dynamic, read only</UBadge>
            <UBadge v-else-if="row.info && !row.info.writable" color="neutral" variant="subtle" size="sm">System</UBadge>
            <UBadge v-if="row.edit" color="primary" variant="outline" size="sm" icon="i-lucide-clock">
              {{ row.edit.kind === 'create' ? 'New' : row.edit.kind === 'rename' ? 'Rename' : 'Delete' }}
            </UBadge>

            <div class="flex items-center gap-1">
              <UButton
                v-if="row.edit"
                size="sm"
                color="neutral"
                variant="ghost"
                icon="i-lucide-undo-2"
                :aria-label="`Discard: ${describeEdit(row.edit)}`"
                @click="discardEdits([row.edit])"
              >
                Undo
              </UButton>
              <template v-if="row.info?.writable && row.edit?.kind !== 'delete'">
                <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-pencil" :aria-label="`Rename ${row.name}`" @click="openRename(row)" />
                <UButton size="sm" color="error" variant="ghost" icon="i-lucide-trash-2" :aria-label="`Delete ${row.name}`" @click="openDelete(row)" />
              </template>
            </div>
          </li>
        </ul>
      </UCard>

      <UModal
        v-model:open="dialogOpen"
        :title="dialog.kind === 'create' ? 'New collection' : dialog.kind === 'rename' ? `Rename “${dialog.row?.name}”` : `Delete “${dialog.row?.name}”?`"
        :description="
          dialog.kind === 'delete'
            ? `Steam deletes the collection when you apply. Its ${games(dialog.row?.info?.size ?? 0)} stay in your library, and queued changes for it are dropped.`
            : 'Queued until you apply it on the Steam page.'
        "
      >
        <template #body>
          <form v-if="dialog.kind !== 'delete'" class="flex flex-col gap-2" @submit.prevent="confirm">
            <div class="flex gap-2">
              <UInput v-model="dialog.name" placeholder="Collection name" :maxlength="MAX_COLLECTION_NAME" autofocus class="flex-1" />
              <UButton type="submit" :disabled="dialog.name.trim() === '' || problem !== null">
                {{ dialog.kind === 'create' ? 'Create' : 'Rename' }}
              </UButton>
            </div>
            <p v-if="problem" class="text-xs text-error">{{ problem }}</p>
          </form>
          <div v-else class="flex justify-end gap-2">
            <UButton color="neutral" variant="ghost" @click="dialog.kind = null">Cancel</UButton>
            <UButton color="error" icon="i-lucide-trash-2" @click="confirm">Delete collection</UButton>
          </div>
        </template>
      </UModal>

      <!-- Automations: rules that queue hide/unhide and collection changes (moved here from the Steam page, ADR 0017). -->
      <AutomationsCard v-if="inDesktopApp" />
    </div>
  </PagePanel>
</template>
