/** One field of a tool schema as text. A schema is data from the server, so every part of it may be missing or malformed. */
export interface McpToolParameter {
  /** Path of a nested field, such as `filter.status` or `rows[].id`; empty for keywords of the schema itself. */
  name: string
  type: string
  optional: boolean
  /** Every other keyword, so that no part of a definition can change unseen. */
  detail: string
}

const MAX_DEPTH = 16

/** Every field of a schema, required ones first at each level. */
export function schemaParameters(schema: unknown): McpToolParameter[] {
  if (!isObject(schema)) return []
  const detail = detailOf(schema, isObject(schema.properties) ? ['type', 'properties', 'required'] : ['type', 'required'])
  return [...(detail ? [{ name: '', type: '', optional: false, detail }] : []), ...fieldsOf(schema, '', 1)]
}

function fieldsOf(schema: Record<string, unknown>, path: string, depth: number): McpToolParameter[] {
  if (!isObject(schema.properties)) return []
  const isRequired = (name: string) => Array.isArray(schema.required) && schema.required.includes(name)
  const entries = Object.entries(schema.properties)
  return [...entries.filter(([name]) => isRequired(name)), ...entries.filter(([name]) => !isRequired(name))].flatMap(([key, definition]) => {
    const field = { name: `${path}${/^[\w$-]+$/.test(key) ? key : JSON.stringify(key)}`, optional: !isRequired(key) }
    if (!isObject(definition)) return [{ ...field, type: '', detail: definition === true ? '' : JSON.stringify(definition) }]
    const items = isObject(definition.items) && isObject(definition.items.properties) ? definition.items : null
    const nested = depth < MAX_DEPTH && isObject(definition.properties) ? definition : null
    const nestedItems = depth < MAX_DEPTH ? items : null
    const itemsDetail = nestedItems ? detailOf(nestedItems, ['type', 'properties', 'required']) : ''
    return [{
      ...field, type: typeOf(definition), detail: [
        detailOf(definition, ['type', ...(nested ? ['properties', 'required'] : []), ...(nestedItems ? ['items'] : [])]),
        itemsDetail ? `items: ${itemsDetail}` : '',
      ].filter(Boolean).join(' · '),
    }, ...(nested ? fieldsOf(nested, `${field.name}.`, depth + 1) : []), ...(nestedItems ? fieldsOf(nestedItems, `${field.name}[].`, depth + 1) : [])]
  })
}

function typeOf({ type }: Record<string, unknown>): string {
  return [type].flat().filter((value) => typeof value === 'string').join(' | ')
}

/** The description, required names without a definition and every keyword that is not in `shown`. */
function detailOf(schema: Record<string, unknown>, shown: string[]): string {
  const { description, required, properties } = schema
  const undefinedNames = shown.includes('required') && Array.isArray(required)
    ? required.filter((name) => !isObject(properties) || typeof name !== 'string' || !Object.hasOwn(properties, name)) : []
  return [
    typeof description === 'string' ? description : '',
    ...Object.entries(schema).filter(([key]) => !shown.includes(key) && !(key === 'description' && typeof description === 'string'))
      .map(([key, value]) => `${key}: ${JSON.stringify(value)}`),
    undefinedNames.length > 0 ? `required: ${JSON.stringify(undefinedNames)}` : '',
  ].filter(Boolean).join(' · ')
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
