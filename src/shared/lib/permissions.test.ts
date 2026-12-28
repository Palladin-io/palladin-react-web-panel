import { describe, expect, it } from 'vitest'
import {
  canAdministerAgents,
  canPairAgent,
  PERMISSION_AGENT_MANAGE as manage,
  PERMISSION_AGENT_OWN as own,
  PERMISSION_READ_API_KEY as read,
  PERMISSION_WRITE_API_KEY as write,
} from './permissions'

describe('Agents permissions', () => {
  it.each([
    [0, false], [read | write, false], [own, true], [manage, true], [own | manage, true],
  ])('pairing and the Agents section for mask %s', (permissions, expected) => {
    expect(canPairAgent(permissions)).toBe(expected)
  })

  it.each([[own, false], [manage, true], [own | manage, true]])('administration for mask %s', (permissions, expected) => {
    expect(canAdministerAgents(permissions)).toBe(expected)
  })
})
