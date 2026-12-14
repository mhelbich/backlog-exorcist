<script setup lang="ts">
import { openUrl } from '@tauri-apps/plugin-opener'
import { apiKeyStore, errorMessage, inDesktopApp } from '~/lib/services'

const toast = useToast()
const { steamId, loading, error, load, connectProfile, refresh, refreshing } = useLibrary()

const profileInput = ref('')
const keyInput = ref('')
const hasKey = ref<boolean | null>(null)
const savingKey = ref(false)

onMounted(async () => {
  if (!inDesktopApp) return
  await load()
  hasKey.value = await apiKeyStore.has().catch(() => null)
})

async function connect() {
  if (await connectProfile(profileInput.value)) {
    profileInput.value = ''
    toast.add({ title: 'Profile connected', description: steamId.value ?? undefined, color: 'success' })
  }
}

async function saveKey() {
  savingKey.value = true
  try {
    await apiKeyStore.set(keyInput.value)
    keyInput.value = ''
    hasKey.value = true
    toast.add({ title: 'API key saved to the OS keychain', color: 'success' })
  } catch (e) {
    toast.add({ title: 'Could not save the key', description: errorMessage(e), color: 'error' })
  } finally {
    savingKey.value = false
  }
}

async function removeKey() {
  try {
    await apiKeyStore.remove()
    hasKey.value = false
    toast.add({ title: 'API key removed', color: 'neutral' })
  } catch (e) {
    toast.add({ title: 'Could not remove the key', description: errorMessage(e), color: 'error' })
  }
}

async function loadLibrary() {
  if (await refresh()) await navigateTo('/')
}
</script>

<template>
  <PagePanel id="settings" title="Settings" icon="i-lucide-settings">
    <div class="mx-auto flex max-w-2xl flex-col gap-6">
      <UAlert
        v-if="!inDesktopApp"
        color="warning"
        variant="subtle"
        icon="i-lucide-monitor-x"
        title="Not running inside the desktop app"
        description="Storage, the keychain and Steam requests need the Rust side. Start the app with `pnpm tauri dev`."
      />

      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <h2 class="font-semibold">Steam Web API key</h2>
            <UBadge v-if="hasKey === true" color="success" variant="subtle" icon="i-lucide-lock">Saved in keychain</UBadge>
            <UBadge v-else-if="hasKey === false" color="warning" variant="subtle">Not set</UBadge>
          </div>
        </template>
        <div class="flex flex-col gap-3">
          <p class="text-sm text-muted">
            The key is stored in the OS keychain and only used on the Rust side for read-only requests. The app can't show it again.
            <ULink class="text-primary" @click="openUrl('https://steamcommunity.com/dev/apikey')">Get a key</ULink>
          </p>
          <form class="flex gap-2" @submit.prevent="saveKey">
            <UInput
              v-model="keyInput"
              type="password"
              autocomplete="off"
              placeholder="32 hexadecimal characters"
              class="flex-1"
              :disabled="!inDesktopApp"
            />
            <UButton type="submit" :loading="savingKey" :disabled="!keyInput.trim() || !inDesktopApp">
              {{ hasKey ? 'Replace' : 'Save' }}
            </UButton>
            <UButton v-if="hasKey" color="neutral" variant="outline" @click="removeKey">Remove</UButton>
          </form>
        </div>
      </UCard>

      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <h2 class="font-semibold">Steam profile</h2>
            <UBadge v-if="steamId" color="neutral" variant="subtle">{{ steamId }}</UBadge>
          </div>
        </template>
        <div class="flex flex-col gap-3">
          <p class="text-sm text-muted">
            Profile URL, custom URL name or SteamID64 of the account the API key belongs to. Your game details can stay private: Steam shares them with your own key.
          </p>
          <form class="flex gap-2" @submit.prevent="connect">
            <UInput
              v-model="profileInput"
              placeholder="steamcommunity.com/id/yourname"
              class="flex-1"
              :disabled="!inDesktopApp"
            />
            <UButton type="submit" :loading="loading" :disabled="!profileInput.trim() || !inDesktopApp">
              Connect
            </UButton>
          </form>
          <UAlert v-if="error" color="error" variant="subtle" :description="error" />
          <div v-if="steamId && hasKey">
            <UButton icon="i-lucide-download" :loading="refreshing" @click="loadLibrary">Load library</UButton>
          </div>
        </div>
      </UCard>

      <BackupCard />
    </div>
  </PagePanel>
</template>
