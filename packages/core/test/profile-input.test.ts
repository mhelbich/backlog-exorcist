import { describe, expect, it } from 'vitest'
import { InvalidProfileInputError, parseProfileInput } from '../src/index.ts'

describe('parseProfileInput', () => {
  it.each([
    ['76561198000000001', { kind: 'steamid', steamId: '76561198000000001' }],
    ['  76561198000000001  ', { kind: 'steamid', steamId: '76561198000000001' }],
    ['https://steamcommunity.com/profiles/76561198000000001/', { kind: 'steamid', steamId: '76561198000000001' }],
    ['steamcommunity.com/profiles/76561198000000001', { kind: 'steamid', steamId: '76561198000000001' }],
    ['https://steamcommunity.com/id/BacklogHero', { kind: 'vanity', vanity: 'BacklogHero' }],
    ['https://www.steamcommunity.com/id/some_name-2/games/?tab=all', { kind: 'vanity', vanity: 'some_name-2' }],
    ['http://steamcommunity.com/id/abc', { kind: 'vanity', vanity: 'abc' }],
    ['BacklogHero', { kind: 'vanity', vanity: 'BacklogHero' }],
  ])('parses %s', (input, expected) => {
    expect(parseProfileInput(input)).toEqual(expected)
  })

  it.each([
    [''],
    ['   '],
    ['https://example.com/id/abc'],
    ['https://steamcommunity.com/groups/abc'],
    ['https://steamcommunity.com/profiles/123'],
    ['has spaces in it'],
    ['x'],
  ])('rejects %j', (input) => {
    expect(() => parseProfileInput(input)).toThrow(InvalidProfileInputError)
  })
})
