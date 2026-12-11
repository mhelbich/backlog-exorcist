import type { AchievementSchema, ClientAppLogo, GameImageUrls, StoreCategory, StoreDetails, StoreMedia } from '@backlog-exorcist/core'

/** capture.json: public store data for the demo games, as core's Web API client parsed it. */
export interface DemoCapture {
  readonly capturedAt: string
  readonly country: string
  readonly tags: readonly (readonly [number, string])[]
  readonly categories: readonly (readonly [number, StoreCategory])[]
  readonly apps: Readonly<Record<number, DemoCapturedApp>>
}

export interface DemoCapturedApp {
  readonly images: GameImageUrls | null
  /** null: the store doesn't know the app (removed). Dates are ISO strings in the file. */
  readonly details: StoreDetails | null
  readonly media: StoreMedia | null
  readonly schema: AchievementSchema | null
  readonly logo: ClientAppLogo | null
}

/** JSON turned the dates into strings; this turns them back. */
export function reviveCapture(raw: unknown): DemoCapture {
  const capture = raw as DemoCapture
  const apps: Record<number, DemoCapturedApp> = {}
  for (const [id, app] of Object.entries(capture.apps)) {
    const releasedAt = app.details?.releasedAt as unknown as string | null | undefined
    apps[Number(id)] = app.details === null ? app : { ...app, details: { ...app.details, releasedAt: releasedAt == null ? null : new Date(releasedAt) } }
  }
  return { ...capture, apps }
}
