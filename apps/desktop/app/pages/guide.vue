<script setup lang="ts">
/**
 * How the app works, section by section. The pictures are cropped screenshots of the demo
 * (`pnpm screenshots` writes them to public/guide/), bundled with the app; a missing one is left out.
 */
interface Section {
  id: string
  title: string
  icon: string
  image?: string
  alt?: string
}

const sections: Section[] = [
  { id: 'start', title: 'Getting started', icon: 'i-lucide-rocket', image: 'settings', alt: 'Settings: the API key and the Steam profile' },
  { id: 'library', title: 'The library', icon: 'i-lucide-library', image: 'library', alt: 'The library toolbar with views, search and filters' },
  { id: 'wheel', title: 'The wheel', icon: 'i-lucide-mouse-pointer-click', image: 'wheel', alt: 'The wheel on a row: Collections, Keep, the play statuses and Junk' },
  { id: 'triage', title: 'Triage', icon: 'i-lucide-gallery-horizontal-end', image: 'triage', alt: 'A game in triage with its junk likelihood and the keys' },
  { id: 'status', title: 'Play status', icon: 'i-lucide-list-checks', image: 'status', alt: 'The play status group on the Organize page' },
  { id: 'rules', title: 'Rules', icon: 'i-lucide-workflow', image: 'rules', alt: 'Rules on the Organize page' },
  { id: 'outbox', title: 'The Steam outbox', icon: 'i-lucide-folder-sync', image: 'outbox', alt: 'The outbox with a change waiting for Steam and its rule' },
]

const missing = reactive(new Set<string>())
const keys = [
  { keys: ['meta', 'k'], text: 'Search games and pages, from anywhere' },
  { keys: ['arrowleft'], text: 'Triage: Junk' },
  { keys: ['arrowright'], text: 'Triage: Keep' },
  { keys: ['arrowdown'], text: 'Triage: skip' },
  { keys: ['arrowup'], text: 'Triage: undo' },
  { keys: ['O'], text: 'Triage: open the game in Steam' },
  { keys: ['escape'], text: 'End triage, close a panel' },
]
</script>

<template>
  <PagePanel id="guide" title="Guide" icon="i-lucide-circle-help">
    <div class="mx-auto flex max-w-3xl flex-col gap-8 pb-8">
      <div class="flex flex-col gap-2">
        <h1 class="text-2xl font-semibold">How Backlog Exorcist works</h1>
        <p class="text-muted">
          Go through your library, decide what's worth keeping, and let Steam reflect it: junk hidden, games in collections, a
          play status for what you're playing. The app suggests; you decide, and nothing reaches Steam before you review it.
        </p>
        <nav class="flex flex-wrap gap-1.5 pt-1" aria-label="Sections">
          <UButton v-for="s in sections" :key="s.id" :to="`#${s.id}`" :icon="s.icon" size="xs" color="neutral" variant="soft">{{ s.title }}</UButton>
        </nav>
      </div>

      <section v-for="s in sections" :id="s.id" :key="s.id" class="flex scroll-mt-4 flex-col gap-3">
        <h2 class="flex items-center gap-2 text-lg font-semibold">
          <UIcon :name="s.icon" class="size-5 text-primary" />
          {{ s.title }}
        </h2>

        <div class="flex flex-col gap-2 text-sm leading-relaxed">
          <template v-if="s.id === 'start'">
            <ol class="list-inside list-decimal space-y-1.5">
              <li>
                <strong>An API key.</strong> Get a Steam Web API key (any domain name works) and save it under
                <NuxtLink to="/settings" class="text-primary">Settings</NuxtLink>. It goes into the OS keychain.
              </li>
              <li>
                <strong>Your profile.</strong> Paste your profile URL or SteamID, of the same account the key belongs to. Your
                game details can stay private: Steam shares them with your own key.
              </li>
              <li><strong>Sync.</strong> Your games load from Steam; store data, achievements and the rest fill in in the background.</li>
              <li>
                <strong>Steam in debug mode, for organizing.</strong> Hidden games, collections and every change go through the
                running Steam client, which only allows that in debug mode. The Steam outbox restarts Steam in debug mode and back
                with one click. <NuxtLink to="/about" class="text-primary">What debug mode means</NuxtLink>
              </li>
            </ol>
          </template>
          <template v-else-if="s.id === 'library'">
            <p>
              Views at the top (to triage, never played, almost 100%, all apps, your play statuses and more under the menu),
              search and filters below them. Click a cover or a name for the details: store art, screenshots and trailers,
              scores, achievements and how you got the game. Select rows to act on several games at once.
            </p>
          </template>
          <template v-else-if="s.id === 'wheel'">
            <p>
              <strong>Press on a row and drag (or hold)</strong>: a wheel opens where you pressed. Release over a segment to choose
              it: <strong>Keep</strong> to the right, <strong>Junk</strong> to the left, your <strong>play statuses</strong> below,
              <strong>Collections…</strong> above. Release in the middle or press Esc to cancel. On a selected row, the wheel acts
              on the whole selection. A right-click opens the same choices as a menu.
            </p>
          </template>
          <template v-else-if="s.id === 'triage'">
            <p>
              <strong>Triage</strong> in the library's toolbar goes through the shown games you haven't marked yet, one at a time
              in the details panel, most likely junk first. Every game shows its <strong>junk likelihood</strong> with the reasons
              behind it: claimed for free and never played, removed from the store, poor reviews, an achievement farm. It's a
              suggestion; you decide with the keys below. A Steam icon on Keep or Junk means a rule will change something in Steam
              for that mark; hover it to see what.
            </p>
          </template>
          <template v-else-if="s.id === 'status'">
            <p>
              Marks are your verdict (Keep or Junk) and stay in the app. A <strong>play status</strong> is where a game is in your
              playing: Playing, Play next, On hold, Completed, Dropped. Each status is a Steam collection, so it shows in the Steam
              client and on the Steam Deck too, and a game has one status at a time. Set the group up once on
              <NuxtLink to="/organize" class="text-primary">Organize</NuxtLink>.
            </p>
          </template>
          <template v-else-if="s.id === 'rules'">
            <p>
              Rules turn marks (and kinds of apps, like playtests) into changes for Steam: hide or unhide, add to a collection,
              remove from one. They apply as soon as a game matches, so marking a game Junk shows its hide in the outbox right
              away, and unmarking takes it back. The default: Junk hides. Rules live on
              <NuxtLink to="/organize" class="text-primary">Organize</NuxtLink>.
            </p>
          </template>
          <template v-else-if="s.id === 'outbox'">
            <p>
              Everything waiting for Steam collects in the <strong>outbox</strong>: Steam in the sidebar opens it from every page.
              Each change says where it comes from (you, a play status or a rule). Review checks it against Steam's current state,
              Apply writes it, and the app reads Steam back to confirm. Discarding a rule's change keeps that game out of the rule
              while it still matches. Nothing is ever removed from your account.
            </p>
          </template>
        </div>

        <img
          v-if="s.image && !missing.has(s.id)"
          :src="`/guide/${s.image}.webp`"
          :alt="s.alt"
          loading="lazy"
          class="max-w-full self-start rounded-lg ring ring-default"
          @error="missing.add(s.id)"
        >
      </section>

      <section id="keys" class="flex scroll-mt-4 flex-col gap-3">
        <h2 class="flex items-center gap-2 text-lg font-semibold">
          <UIcon name="i-lucide-keyboard" class="size-5 text-primary" />
          Keys
        </h2>
        <ul class="grid gap-2 text-sm sm:grid-cols-2">
          <li v-for="k in keys" :key="k.text" class="flex items-center gap-2">
            <span class="flex shrink-0 gap-1"><UKbd v-for="key in k.keys" :key="key" :value="key" /></span>
            <span class="text-muted">{{ k.text }}</span>
          </li>
        </ul>
      </section>
    </div>
  </PagePanel>
</template>
