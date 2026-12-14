<script setup lang="ts">
import { appVersion, errorMessage, inDesktopApp, openAppDataFolder, openExternal } from '~/lib/services'

/** What the app is, its version and updates, the license, and what it does with your data. */
const REPO = 'https://github.com/mhelbich/backlog-exorcist'

const toast = useToast()
const { checkNow } = useAppUpdate()
const checking = ref(false)
const checkResult = ref<string | null>(null)

async function check() {
  checking.value = true
  const result = await checkNow()
  checking.value = false
  checkResult.value =
    result.kind === 'current'
      ? "You're on the latest version."
      : result.kind === 'available'
        ? `Version ${result.version} is available: install it from the sidebar.`
        : result.kind === 'unavailable'
          ? 'Development and demo builds don\'t update.'
          : `Couldn't check: ${result.message}`
}

async function openFolder() {
  try {
    await openAppDataFolder()
  } catch (e) {
    toast.add({ title: 'Could not open the data folder', description: errorMessage(e), color: 'error' })
  }
}

const builtWith = [
  { name: 'Tauri', url: 'https://tauri.app' },
  { name: 'Nuxt', url: 'https://nuxt.com' },
  { name: 'Nuxt UI', url: 'https://ui.nuxt.com' },
  { name: 'Lucide icons', url: 'https://lucide.dev' },
]
</script>

<template>
  <PagePanel id="about" title="About" icon="i-lucide-info">
    <div class="mx-auto flex max-w-2xl flex-col gap-6">
      <UCard>
        <div class="flex flex-col gap-4">
          <div class="flex items-center gap-3">
            <UIcon name="i-lucide-ghost" class="size-8 text-primary" />
            <div>
              <p class="text-lg font-semibold">Backlog Exorcist</p>
              <p class="text-sm text-muted">Version {{ appVersion }}</p>
            </div>
          </div>
          <p class="text-sm">
            A desktop helper for big Steam libraries: separate junk from games worth keeping, organize the library in Steam
            itself, and play what you already own.
          </p>
          <div class="flex flex-wrap items-center gap-2">
            <UButton icon="i-lucide-refresh-cw" color="neutral" variant="outline" :loading="checking" @click="check">Check for updates</UButton>
            <UButton icon="i-lucide-scroll-text" color="neutral" variant="ghost" @click="openExternal(`${REPO}/releases`)">Release notes</UButton>
            <UButton icon="i-lucide-github" color="neutral" variant="ghost" @click="openExternal(REPO)">GitHub</UButton>
            <UButton icon="i-lucide-bug" color="neutral" variant="ghost" @click="openExternal(`${REPO}/issues/new?template=bug.yml`)">Report a problem</UButton>
            <UButton icon="i-lucide-history" color="neutral" variant="ghost" to="/activity">Activity and diagnostics</UButton>
          </div>
          <p v-if="checkResult" class="text-sm text-muted">{{ checkResult }}</p>
        </div>
      </UCard>

      <ReleaseNotes />

      <UCard>
        <template #header>
          <h2 class="font-semibold">Privacy and safety</h2>
        </template>
        <ul class="flex flex-col gap-3 text-sm">
          <li class="flex gap-3">
            <UIcon name="i-lucide-hard-drive" class="mt-0.5 size-4 shrink-0 text-muted" />
            <div class="flex flex-col gap-2">
              <p>
                <strong>Everything stays on this computer.</strong> Your library, marks, statuses and settings are JSON files in
                the app's data folder (<code>%APPDATA%\de.mhelbich.backlog-exorcist</code> on Windows).
              </p>
              <div>
                <UButton size="sm" icon="i-lucide-folder-open" color="neutral" variant="outline" :disabled="!inDesktopApp" @click="openFolder">
                  Open the data folder
                </UButton>
              </div>
            </div>
          </li>
          <li class="flex gap-3">
            <UIcon name="i-lucide-lock" class="mt-0.5 size-4 shrink-0 text-muted" />
            <p>
              <strong>The API key is in the OS keychain</strong> (Windows Credential Manager). Only the app's Rust side reads it,
              to sign requests to Steam; the interface never sees it again.
            </p>
          </li>
          <li class="flex gap-3">
            <UIcon name="i-lucide-globe" class="mt-0.5 size-4 shrink-0 text-muted" />
            <p>
              <strong>Who the app talks to:</strong> Steam's Web API and store (your games, store data, achievements), Steam's
              image servers, the Steam client on this computer, and GitHub to check for updates. Nothing else, and no analytics.
            </p>
          </li>
          <li class="flex gap-3">
            <UIcon name="i-lucide-shield-alert" class="mt-0.5 size-4 shrink-0 text-warning" />
            <p>
              <strong>Debug mode:</strong> reading collections and changing anything in Steam goes through the running Steam
              client, which only allows it in debug mode. While it's on, any program on this computer can control Steam through
              its local debugging port (127.0.0.1:8080). Switch it off when you're done; the sidebar shows while it's on.
            </p>
          </li>
          <li class="flex gap-3">
            <UIcon name="i-lucide-shield-check" class="mt-0.5 size-4 shrink-0 text-success" />
            <p>
              <strong>Nothing is ever removed from your account.</strong> The app hides and unhides games and edits your own
              collections, and only after you reviewed the changes and clicked Apply.
            </p>
          </li>
        </ul>
      </UCard>

      <UCard>
        <template #header>
          <h2 class="font-semibold">License</h2>
        </template>
        <div class="flex flex-col gap-3 text-sm">
          <p>
            Free software under the
            <ULink class="text-primary" @click="openExternal(`${REPO}/blob/main/LICENSE`)">GNU General Public License v3.0</ULink>:
            you may use, change and share it, and shared changes stay open too.
          </p>
          <p class="text-muted">
            Built with
            <template v-for="(b, i) in builtWith" :key="b.name">
              <ULink class="text-primary" @click="openExternal(b.url)">{{ b.name }}</ULink>{{ i < builtWith.length - 2 ? ', ' : i === builtWith.length - 2 ? ' and ' : '.' }}
            </template>
          </p>
          <p class="text-muted">
            Backlog Exorcist is not affiliated with Valve or Steam. Game names, art and store data belong to their owners.
          </p>
        </div>
      </UCard>
    </div>
  </PagePanel>
</template>
