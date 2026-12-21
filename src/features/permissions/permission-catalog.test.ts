import { expect, it } from 'vitest'
import { presentPermission } from './permission-catalog'

it('presents both Agents permissions under the keys the backend sends', () => {
  expect(presentPermission({ key: 'AgentOwn', value: 1024, canAssign: true })).toMatchObject({ group: 'agents', labelKey: 'guardians.perm.agentsOwn' })
  expect(presentPermission({ key: 'AgentManage', value: 16, canAssign: true })).toMatchObject({ group: 'agents', labelKey: 'guardians.perm.agentsAdmin' })
})
