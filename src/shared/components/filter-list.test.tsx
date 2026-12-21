import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { FilterList } from './filter-list'

const items = [{ id: 'a', name: 'Ania' }, { id: 'p', name: 'Piotr' }]

it('keeps filtered-out rows mounted but hidden from the accessibility tree', () => {
  render(
    <FilterList items={items} matches={(item) => item.name.startsWith('P')}>
      {(item) => <label><input type="checkbox" defaultChecked={item.id === 'a'} />{item.name}</label>}
    </FilterList>,
  )
  expect(screen.getAllByRole('checkbox')).toHaveLength(1)
  expect(screen.getByRole('checkbox', { name: 'Piotr' })).not.toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'Ania', hidden: true })).toBeChecked()
})
