export const matchesQuery = (text: string, query: string) => text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
/** The primary action of a multi-select names how many items are chosen. */
export const withCount = (label: string, count: number) => (count ? `${label} (${count})` : label)
