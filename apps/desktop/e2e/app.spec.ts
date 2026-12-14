import { closePanel, detailsTitle, expect, openGame, openLibrary, openOutbox, test } from './fixtures.ts'

/**
 * The app's main flows against the demo library (demo/games.ts): Redfall is marked Junk and not
 * hidden yet, so the Junk rule asks to hide it; Left 4 Dead 2 is kept and in "Co-op".
 */

test('the library loads with its views, and the details open from a name', async ({ page }) => {
  await openLibrary(page)
  await expect(page.getByText(/^\d+ games · /)).toBeVisible()
  await page.getByText('Never played', { exact: true }).click()
  await expect(page.getByText('Team Fortress 2', { exact: true })).toBeHidden()
  await openGame(page, 'Subnautica')
  await expect(detailsTitle(page, 'Subnautica')).toBeVisible()
})

test('marking Junk asks the rule to hide the game; applying records it in the activity and the details', async ({ page }) => {
  await openLibrary(page)
  await openGame(page, 'Subnautica')
  await page.getByRole('dialog').getByRole('button', { name: /^Junk/ }).click()
  await closePanel(page)

  await openOutbox(page)
  const outbox = page.getByRole('dialog')
  await expect(outbox.getByText('Subnautica')).toBeVisible()
  await expect(outbox.getByText('Rule: Games marked Junk → hide').first()).toBeVisible()
  await outbox.getByRole('button', { name: /^Apply 2 changes/ }).click()
  await expect(outbox.getByText(/^Applied 2 changes/)).toBeVisible()
  await expect(outbox.getByText(/Nothing waiting/)).toBeVisible()
  await closePanel(page)

  await openGame(page, 'Subnautica')
  await expect(page.getByRole('dialog').getByText(/^Hidden in Steam on .* · Rule: Games marked Junk → hide$/)).toBeVisible()
  await closePanel(page)

  await page.getByRole('link', { name: 'About' }).click()
  await page.getByRole('link', { name: 'Activity and diagnostics' }).click()
  await page.getByRole('button', { name: /Applied 2 changes to Steam/ }).click()
  await expect(page.getByText('hidden in Steam · Rule: Games marked Junk → hide').first()).toBeVisible()
})

test('unmarking takes the change back; discarding a rule change becomes an exception that can be cleared', async ({ page }) => {
  await openLibrary(page)
  const badge = page.locator('nav').getByText(/^\d+$/).first()
  await expect(badge).toHaveText('1')

  await openGame(page, 'Subnautica')
  const junk = page.getByRole('dialog').getByRole('button', { name: /^Junk/ })
  await junk.click()
  await expect(badge).toHaveText('2')
  await junk.click()
  await expect(badge).toHaveText('1')
  await closePanel(page)

  await openOutbox(page)
  await page.getByRole('dialog').getByRole('button', { name: /^Discard: Redfall/ }).click()
  await expect(page.getByRole('dialog').getByText(/Nothing waiting/)).toBeVisible()
  await closePanel(page)

  await page.getByRole('link', { name: 'Organize' }).click()
  await page.getByRole('button', { name: '1 exception' }).click()
  await expect(badge).toHaveText('1')
})

test('a rule can remove games from a collection, and the Junk button says so', async ({ page }) => {
  await openLibrary(page)
  await page.getByRole('link', { name: 'Organize' }).click()
  await page.getByPlaceholder('Remove from no collection').first().fill('Co-')
  await page.getByRole('option', { name: 'Co-op', exact: true }).click()
  await expect(page.getByText('Games marked Junk → hide and remove from "Co-op"')).toBeVisible()

  await page.getByRole('link', { name: 'Library' }).click()
  await openGame(page, 'Left 4 Dead 2')
  const junk = page.getByRole('dialog').getByRole('button', { name: /^Junk/ })
  await junk.hover()
  await expect(page.getByText('Hides and removes from "Co-op" in Steam').first()).toBeVisible()
  await junk.click()
  await closePanel(page)

  await openOutbox(page)
  const outbox = page.getByRole('dialog')
  await expect(outbox.getByRole('heading', { name: /^Remove from "Co-op"/ })).toBeVisible()
  await expect(outbox.getByText('Left 4 Dead 2').first()).toBeVisible()
})

test('triage marks with the keys and offers the review at the end', async ({ page }) => {
  await openLibrary(page)
  await page.getByRole('button', { name: 'Triage' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByText(/· 1 junk · 0 keep/)).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByText(/· 1 junk · 1 keep/)).toBeVisible()
  // Esc ends triage; the panel stays open with the summary.
  await page.keyboard.press('Escape')
  await expect(page.getByText('Triage paused.')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Review \d+ changes? for Steam/ })).toBeVisible()
})

test('the search opens games and pages from anywhere', async ({ page }) => {
  await openLibrary(page)
  await page.getByRole('link', { name: 'Guide' }).click()
  await page.keyboard.press('ControlOrMeta+k')
  const input = page.getByPlaceholder('Search games and pages…')
  await expect(input).toBeVisible()
  await input.fill('hades')
  // The search runs a moment after typing; Enter before that picks the first page.
  await expect(page.getByRole('option', { name: /^Hades/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/$/)
  await expect(detailsTitle(page, 'Hades')).toBeVisible()
})

test('every page opens without errors', async ({ page }) => {
  await openLibrary(page)
  for (const [link, heading] of [
    ['Organize', 'Play status'],
    ['Settings', 'Backup'],
    ['Guide', 'How Backlog Exorcist works'],
    ['About', 'Privacy and safety'],
  ] as const) {
    await page.getByRole('link', { name: link }).click()
    await expect(page.getByRole('heading', { name: heading })).toBeVisible()
  }
  await page.getByRole('link', { name: 'Activity and diagnostics' }).click()
  await page.getByRole('button', { name: 'Copy for a bug report' }).click()
  await expect(page.getByText('### Diagnostics')).toBeVisible()
})
