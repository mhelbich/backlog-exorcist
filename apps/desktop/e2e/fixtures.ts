import { test as base, expect, type Page } from '@playwright/test'

/**
 * Every test fails on errors the page logs or throws, so a view that silently stays empty is
 * caught too. Steam's image servers can miss an image; those aren't the app's errors.
 */
export const test = base.extend<{ errors: string[] }>({
  errors: [
    async ({ page }, use) => {
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() !== 'error') return
        const text = m.text()
        if (/Failed to load resource/.test(text) || /steamstatic\.com|steampowered\.com/.test(m.location().url)) return
        errors.push(text)
      })
      await use(errors)
      expect(errors, 'errors in the page').toEqual([])
    },
    { auto: true },
  ],
})

export { expect }

/** Opens the library and waits until the demo games are there. */
export async function openLibrary(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.getByText('Team Fortress 2', { exact: true })).toBeVisible({ timeout: 60_000 })
}

/** Opens a game's details from the library, found through the library's search. */
export async function openGame(page: Page, name: string): Promise<void> {
  await page.getByPlaceholder('Search games').fill(name)
  await page.getByText(name, { exact: true }).first().click()
  await expect(page.getByRole('dialog')).toBeVisible()
}

/** Closes the open panel (details, outbox) and waits until it's gone: its closing animation catches clicks. */
export async function closePanel(page: Page): Promise<void> {
  // A tooltip still open from hovering takes an Escape first, so press until the panel is gone.
  await expect(async () => {
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 1000 })
  }).toPass({ timeout: 10_000 })
}

/** The visible name in the open details (the dialog also has a hidden title for screen readers). */
export const detailsTitle = (page: Page, name: string) => page.getByRole('dialog').getByRole('heading', { name, exact: true }).last()

/** Opens the Steam outbox from the sidebar. */
export async function openOutbox(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Steam/ }).first().click()
  await expect(page.getByRole('dialog').getByText('Pending changes')).toBeVisible()
}
