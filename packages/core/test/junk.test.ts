import { describe, expect, it } from 'vitest'
import { bandOf, junkScore, type JunkInput } from '../src/index.ts'

const now = new Date('2026-12-08T12:00:00Z')
const yearsAgo = (n: number) => new Date(now.getTime() - n * 365 * 24 * 60 * 60 * 1000)
const review = (percent: number, count: number) => ({ percent, count, score: 0, label: '' })

/** A game with nothing known about it: no signal fires. */
const base: JunkInput = {
  playtimeMinutes: 120,
  lastPlayedAt: yearsAgo(1),
  purchasedAt: yearsAgo(1),
  acquisition: 'paid',
  removedFromStore: false,
  unlisted: false,
  review: null,
  metacritic: null,
  achievementsTotal: null,
  achievementsUnlocked: null,
}
const score = (over: Partial<JunkInput>) => junkScore({ ...base, ...over }, now)

// Cases from the developer's library (2026-12-08), as the tuning found them.
describe('junkScore', () => {
  it('scores nothing without signals', () => {
    expect(score({})).toEqual({ score: 0, band: 'unlikely', reasons: [] })
  })

  it('puts tried-once giveaways at the top', () => {
    // Let the Cat In: claimed free, 2 minutes 7 years ago, 76% of few reviews.
    const s = score({ acquisition: 'claimed', playtimeMinutes: 2, lastPlayedAt: yearsAgo(7), review: review(76, 40) })
    expect(s.score).toBe(55)
    expect(s.band).toBe('likely')
    expect(s.reasons[0]).toEqual({ points: 25, text: 'Tried for 2 minutes, 7 years ago' })
  })

  it("doesn't count a free license as claimed when the store no longer knows the game", () => {
    // Fractured Space: free license, removed from the store, 44 minutes 9 years ago.
    const s = score({ acquisition: 'claimed', removedFromStore: true, playtimeMinutes: 44, lastPlayedAt: yearsAgo(9) })
    expect(s.score).toBe(45)
    expect(s.reasons.map((r) => r.text)).not.toContain('Claimed for free (a giveaway or promotion)')
  })

  it('lets heavy play outweigh bad reviews', () => {
    // Monster Hunter Wilds: 53% of many reviews, 222 hours.
    expect(score({ playtimeMinutes: 13_300, review: review(53, 90_000), lastPlayedAt: yearsAgo(0.5) }).score).toBe(0)
  })

  it('counts unlisted games only with weak reviews', () => {
    // Metro 2033: unlisted, 92% positive.
    expect(score({ unlisted: true, review: review(92, 30_000) }).reasons.map((r) => r.text)).not.toContain('No longer sold in the store, without strong reviews')
    expect(score({ unlisted: true, review: review(60, 300) }).reasons[0]?.points).toBe(15)
    expect(score({ unlisted: true }).score).toBe(10)
  })

  it('needs 10 reviews before the percentage counts', () => {
    // ROAD HOMEWARD 4: 0% of 1 review.
    expect(score({ review: review(0, 1) }).reasons).toEqual([{ points: 5, text: 'Only 1 review' }])
  })

  it('finds achievement farms, not big games with many achievements', () => {
    // Hentai Girl: 3000 of 3000 in 10 minutes; HardBall: 5000 with no reviews.
    expect(score({ achievementsTotal: 3000, achievementsUnlocked: 3000, playtimeMinutes: 10 }).reasons.map((r) => r.text)).toContain('Achievement farm: 3000 unlocked in under an hour')
    expect(score({ achievementsTotal: 5000, achievementsUnlocked: 2 }).reasons.map((r) => r.text)).toContain('Achievement farm: 5,000 achievements')
    // PAYDAY 2: 1342 achievements and far more reviews; Dead by Daylight: 318.
    expect(score({ achievementsTotal: 1342, achievementsUnlocked: 31, review: review(88, 400_000) }).score).toBe(0)
    expect(score({ achievementsTotal: 318, achievementsUnlocked: 0 }).score).toBe(0)
  })

  it('weighs never played by how long it has been in the library', () => {
    expect(score({ playtimeMinutes: 0, lastPlayedAt: null, purchasedAt: yearsAgo(9) }).score).toBe(20)
    expect(score({ playtimeMinutes: 0, lastPlayedAt: null, purchasedAt: yearsAgo(1) }).score).toBe(5)
    expect(score({ playtimeMinutes: 0, lastPlayedAt: null, purchasedAt: null }).score).toBe(10)
  })

  it('counts free-to-play games never started a little', () => {
    expect(score({ acquisition: 'free-to-play', playtimeMinutes: 0, lastPlayedAt: null, purchasedAt: yearsAgo(1) }).score).toBe(15)
  })

  it('stays between 0 and 100', () => {
    const worst = score({ acquisition: 'claimed', unlisted: true, review: review(10, 50), metacritic: 40, achievementsTotal: 900, achievementsUnlocked: 0, playtimeMinutes: 1, lastPlayedAt: yearsAgo(9) })
    expect(worst.score).toBeLessThanOrEqual(100)
    expect(score({ playtimeMinutes: 6000, review: review(97, 50_000), metacritic: 95, lastPlayedAt: yearsAgo(0.01) }).score).toBe(0)
  })

  it('bands at 45 and 30', () => {
    expect([bandOf(45), bandOf(44), bandOf(30), bandOf(29)]).toEqual(['likely', 'maybe', 'maybe', 'unlikely'])
  })
})
