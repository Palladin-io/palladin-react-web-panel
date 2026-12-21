/** At most `max` names inline, then a count, so a summary keeps its size for any number of items. */
export function shortList(names: readonly string[], max = 3): string {
  return names.length > max ? `${names.slice(0, max).join(', ')}\u00A0+${names.length - max}` : names.join(', ')
}
