// Pure A2UI handling: find ```a2ui fences in a reply, parse their JSON, and
// normalize it into a small tree plus its initial data model. No `$` here, so
// it is easy to test.

export type Distribution =
  | 'start'
  | 'center'
  | 'end'
  | 'spaceBetween'
  | 'spaceAround'
  | 'spaceEvenly'
export type Alignment = 'start' | 'center' | 'end' | 'stretch'
export type TextHint = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'caption' | 'body'
export type FieldType = 'shortText' | 'longText' | 'number' | 'date' | 'obscured'

/** A value a component shows or edits: a literal, a data-model path, or both. */
export type Bound = { path?: string; literal?: Literal }
export type Literal = string | number | boolean | string[]

/** A Button's action: the message `name`, with `context` values appended. */
export type Action = { name: string; context: { key: string; value: Bound }[] }

export type Children =
  | { kind: 'list'; nodes: UiNode[] }
  /** One `node` per entry of the array or object at `dataBinding`. */
  | { kind: 'template'; dataBinding: string; node: UiNode }

/** `weight`: A2UI's flex-grow, set beside `id`; the child takes that share of a Row's spare room. */
export type UiNode = UiBody & { weight?: number }

type UiBody =
  | { type: 'Card'; id: string; child: UiNode }
  | {
      type: 'Column' | 'Row' | 'List'
      id: string
      children: Children
      distribution?: Distribution
      alignment?: Alignment
      /** List only: vertical (default) or horizontal. */
      direction?: 'vertical' | 'horizontal'
    }
  | { type: 'Text'; id: string; text: Bound; hint: TextHint }
  | { type: 'Image'; id: string; url: Bound; alt: Bound }
  | { type: 'Icon'; id: string; name: Bound }
  | { type: 'Video'; id: string; url: Bound }
  | { type: 'AudioPlayer'; id: string; url: Bound; description?: Bound }
  | { type: 'Divider'; id: string; axis: 'horizontal' | 'vertical' }
  | {
      type: 'Button'
      id: string
      /** The label: a child component's text, or a `label` value. */
      child?: UiNode
      label?: Bound
      primary: boolean
      action: Action
    }
  | { type: 'Tabs'; id: string; tabs: { title: Bound; child: UiNode }[] }
  | { type: 'Modal'; id: string; entry: UiNode; content: UiNode }
  | { type: 'CheckBox'; id: string; label: Bound; value: Bound }
  | {
      type: 'TextField'
      id: string
      label: Bound
      text: Bound
      fieldType: FieldType
      pattern?: string
    }
  | { type: 'DateTimeInput'; id: string; value: Bound; date: boolean; time: boolean }
  | {
      type: 'MultipleChoice'
      id: string
      selections: Bound
      options: { label: Bound; value: string }[]
      max?: number
    }
  | { type: 'Slider'; id: string; value: Bound; min: number; max: number }

export type Segment =
  | { kind: 'markdown'; text: string }
  | { kind: 'a2ui'; source: string }

export type Split = {
  segments: Segment[]
  /** True when the text holds at least one ```a2ui fence. */
  hasA2ui: boolean
  /** True when an ```a2ui fence opened and never closed (still streaming). */
  isOpen: boolean
}

export type ParseResult =
  | { ok: true; root: UiNode; data: Record<string, unknown> }
  | { ok: false; error: string }

export const TYPES = [
  'Card',
  'Column',
  'Row',
  'List',
  'Text',
  'Image',
  'Icon',
  'Video',
  'AudioPlayer',
  'Divider',
  'Button',
  'Tabs',
  'Modal',
  'CheckBox',
  'TextField',
  'DateTimeInput',
  'MultipleChoice',
  'Slider',
] as const
type TypeName = (typeof TYPES)[number]

/** How deep a tree may nest: the engine refuses trees past 32, and we wrap. */
export const MAX_DEPTH = 24
export const MAX_NODES = 400
/** At most this many entries of a template's list are drawn. */
export const MAX_TEMPLATE_ITEMS = 50

const OPEN = /^ {0,3}(`{3,}|~{3,})[ \t]*a2ui[ \t]*$/i

/**
 * Splits reply markdown into plain markdown and ```a2ui segments. Only
 * top-level fences whose info string is exactly `a2ui` count; every other
 * fence (and its contents) stays in the markdown.
 */
export function splitFences(text: string): Split {
  const lines = text.split('\n')
  const segments: Segment[] = []
  let md: string[] = []
  let hasA2ui = false
  let other: string | null = null // the marker of a non-a2ui fence we are in

  const flush = () => {
    const joined = md.join('\n')
    if (joined.trim() !== '') segments.push({ kind: 'markdown', text: joined })
    md = []
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (other !== null) {
      md.push(line)
      if (closes(line, other)) other = null
      continue
    }
    const open = OPEN.exec(line)
    if (open) {
      const marker = open[1]!
      let end = -1
      for (let j = i + 1; j < lines.length; j++) {
        if (closes(lines[j]!, marker)) {
          end = j
          break
        }
      }
      hasA2ui = true
      if (end === -1) {
        return { segments, hasA2ui, isOpen: true }
      }
      flush()
      segments.push({ kind: 'a2ui', source: lines.slice(i + 1, end).join('\n') })
      i = end
      continue
    }
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fence) other = fence[1]!
    md.push(line)
  }
  flush()
  return { segments, hasA2ui, isOpen: false }
}

function closes(line: string, marker: string): boolean {
  const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
  return m !== null && m[1]![0] === marker[0] && m[1]!.length >= marker.length
}

class A2uiError extends Error {}

const fail = (msg: string): never => {
  throw new A2uiError(msg)
}

type Raw = Record<string, unknown>

const isObj = (v: unknown): v is Raw =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isType = (k: string): k is TypeName =>
  (TYPES as readonly string[]).includes(k)

/**
 * Parses one a2ui block. Accepts:
 *  - A2UI v0.8 messages: `{ surfaceUpdate: { components } }`,
 *    `{ dataModelUpdate: { path?, contents } }` and
 *    `{ beginRendering: { root } }`, as one object, an array, or JSONL;
 *  - the same flat form loosely: `{ root, components }`;
 *  - a nested shorthand: `{ "Card": { "child": { "Text": { ... } } } }`.
 */
export function parseA2ui(source: string): ParseResult {
  try {
    const messages = readJson(source)
    return { ok: true, ...normalize(messages) }
  } catch (err) {
    if (err instanceof A2uiError) return { ok: false, error: err.message }
    if (err instanceof SyntaxError) return { ok: false, error: `bad JSON: ${err.message}` }
    throw err
  }
}

function readJson(source: string): unknown[] {
  const trimmed = source.trim()
  if (trimmed === '') fail('empty block')
  try {
    const one = JSON.parse(trimmed) as unknown
    return Array.isArray(one) ? one : [one]
  } catch (err) {
    // JSONL: one message per line.
    const lines = trimmed.split('\n').filter(l => l.trim() !== '')
    if (lines.length < 2) throw err
    return lines.map(l => JSON.parse(l) as unknown)
  }
}

function normalize(messages: unknown[]): { root: UiNode; data: Record<string, unknown> } {
  const table = new Map<string, Raw>()
  const data: Record<string, unknown> = {}
  let root: string | undefined
  let nested: Raw | undefined

  for (const msg of messages) {
    if (!isObj(msg)) fail('each message must be an object')
    const m = msg as Raw
    const keys = Object.keys(m)
    if (keys.length === 1 && isType(keys[0]!)) {
      nested = m
      continue
    }
    if (isObj(m.dataModelUpdate)) applyDataUpdate(data, m.dataModelUpdate)
    const update = isObj(m.surfaceUpdate) ? m.surfaceUpdate : m
    if (Array.isArray(update.components)) {
      for (const c of update.components) {
        if (!isObj(c) || typeof c.id !== 'string' || c.id === '') {
          fail('every component needs a string id')
        }
        const comp = c as Raw
        if (table.has(comp.id as string)) fail(`duplicate id "${comp.id as string}"`)
        table.set(comp.id as string, comp)
      }
    }
    const begin = isObj(m.beginRendering) ? m.beginRendering : undefined
    const r = begin?.root ?? m.root
    if (typeof r === 'string') root = r
  }

  const ctx: Ctx = { table, count: 0, seen: new Set(), auto: 0 }
  if (nested !== undefined && table.size === 0) return { root: build(ctx, nested, 'n', 0), data }
  if (table.size === 0) fail('no components')
  if (root === undefined) root = guessRoot(table)
  return { root: resolveId(ctx, root, 0), data }
}

// ---- data model ----------------------------------------------------------

/** `/a/b` and `a/b` → ['a', 'b']; `/` and `` → []. */
export function pathParts(path: string): string[] {
  return path.split('/').filter(p => p !== '' && p !== '.')
}

/** A path made absolute against `base` (a template entry's path, or ``). */
export function absPath(path: string, base: string): string {
  if (path.startsWith('/')) return '/' + pathParts(path).join('/')
  return '/' + [...pathParts(base), ...pathParts(path)].join('/')
}

/** The value at an absolute path of the data model, or undefined. */
export function getPath(data: unknown, path: string): unknown {
  let cur: unknown = data
  for (const part of pathParts(path)) {
    if (Array.isArray(cur)) cur = cur[Number(part)]
    else if (isObj(cur)) cur = cur[part]
    else return undefined
  }
  return cur
}

function setPath(data: Record<string, unknown>, path: string, value: unknown): void {
  const parts = pathParts(path)
  if (parts.length === 0) {
    if (isObj(value)) Object.assign(data, value)
    return
  }
  let cur: Raw = data
  for (const part of parts.slice(0, -1)) {
    if (!isObj(cur[part])) cur[part] = {}
    cur = cur[part] as Raw
  }
  cur[parts.at(-1)!] = value
}

/**
 * v0.8's `{ path?, contents: [{ key, valueString | valueNumber | valueBoolean
 * | valueMap }] }`; plain JSON `contents` (an object or array) is taken too.
 */
function applyDataUpdate(data: Record<string, unknown>, update: Raw): void {
  const at = typeof update.path === 'string' ? update.path : '/'
  const contents = update.contents
  let value: unknown
  if (Array.isArray(contents) && contents.every(e => isObj(e) && typeof e.key === 'string')) {
    value = entriesOf(contents as Raw[])
  } else if (contents !== undefined) {
    value = contents
  } else {
    return
  }
  if (pathParts(at).length === 0) {
    if (!isObj(value)) fail('dataModelUpdate at "/" must hold an object')
    Object.assign(data, value)
  } else {
    setPath(data, at, value)
  }
}

function entriesOf(entries: Raw[]): Raw {
  const out: Raw = {}
  for (const e of entries) {
    const key = e.key as string
    if (e.valueString !== undefined) out[key] = String(e.valueString)
    else if (e.valueNumber !== undefined) out[key] = Number(e.valueNumber)
    else if (e.valueBoolean !== undefined) out[key] = e.valueBoolean === true
    else if (Array.isArray(e.valueMap)) out[key] = entriesOf(e.valueMap.filter(isObj))
    else if (Array.isArray(e.valueList)) out[key] = e.valueList
    else if (e.value !== undefined) out[key] = e.value
  }
  return out
}

/** The entries a template draws one child for: [key, path] pairs. */
export function templateEntries(list: unknown, binding: string): string[] {
  const keys = Array.isArray(list)
    ? list.map((_, i) => String(i))
    : isObj(list)
      ? Object.keys(list)
      : []
  return keys.slice(0, MAX_TEMPLATE_ITEMS).map(k => `${binding}/${k}`)
}

/** Reads a value: `get(abs path)` first, then the literal. */
export function resolve(
  v: Bound | undefined,
  base: string,
  get: (path: string) => unknown,
): unknown {
  if (v === undefined) return undefined
  if (v.path !== undefined) {
    const got = get(absPath(v.path, base))
    if (got !== undefined) return got
  }
  return v.literal
}

/** A value as text: arrays joined, objects as JSON, absent as ``. */
export function asText(v: unknown): string {
  if (v === undefined || v === null) return ''
  if (Array.isArray(v)) return v.map(asText).join('、')
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/**
 * What pressing a button puts in the prompt box: `action.name`, then any
 * `action.context` entries as `key: value`, read from the data model now.
 */
export function actionText(
  action: Action,
  base: string,
  get: (path: string) => unknown,
  label: string,
): string {
  const name = action.name === '' ? label : action.name
  const parts: string[] = []
  for (const { key, value } of action.context) {
    const v = resolve(value, base, get)
    if (v === undefined) continue
    parts.push(`${key}: ${asText(v)}`)
  }
  return parts.length === 0 ? name : `${name}（${parts.join('，')}）`
}

// ---- components ----------------------------------------------------------

/** The one component no other refers to, when beginRendering is missing. */
function guessRoot(table: Map<string, Raw>): string {
  const referenced = new Set<string>()
  for (const c of table.values()) {
    const body = bodyOf(c)[1]
    for (const id of refsOf(body)) referenced.add(id)
  }
  const roots = [...table.keys()].filter(id => !referenced.has(id))
  if (roots.length !== 1) fail('no beginRendering.root and no single top component')
  return roots[0]!
}

function refsOf(body: Raw): string[] {
  const out: string[] = []
  for (const k of ['child', 'entryPointChild', 'contentChild']) {
    if (typeof body[k] === 'string') out.push(body[k])
  }
  const kids = body.children
  if (isObj(kids) && Array.isArray(kids.explicitList)) {
    for (const k of kids.explicitList) if (typeof k === 'string') out.push(k)
  } else if (isObj(kids) && isObj(kids.template) && typeof kids.template.componentId === 'string') {
    out.push(kids.template.componentId)
  } else if (Array.isArray(kids)) {
    for (const k of kids) if (typeof k === 'string') out.push(k)
  }
  if (Array.isArray(body.tabItems)) {
    for (const t of body.tabItems) if (isObj(t) && typeof t.child === 'string') out.push(t.child)
  }
  return out
}

type Ctx = { table: Map<string, Raw>; count: number; seen: Set<string>; auto: number }

function bodyOf(comp: Raw): [TypeName, Raw] {
  const wrapper = comp.component
  if (!isObj(wrapper)) fail(`component "${String(comp.id)}" has no component body`)
  const keys = Object.keys(wrapper as Raw)
  if (keys.length !== 1) fail(`component "${String(comp.id)}" must have exactly one type`)
  const type = keys[0]!
  if (!isType(type)) fail(`unsupported component type "${type}"`)
  const body = (wrapper as Raw)[type]
  return [type as TypeName, isObj(body) ? body : {}]
}

function resolveId(ctx: Ctx, id: string, depth: number): UiNode {
  const comp = ctx.table.get(id)
  if (comp === undefined) fail(`unknown id "${id}"`)
  if (ctx.seen.has(id)) fail(`cycle at "${id}"`)
  ctx.seen.add(id)
  const node = withWeight(build(ctx, (comp as Raw).component as Raw, id, depth), (comp as Raw).weight)
  ctx.seen.delete(id)
  return node
}

/** A child given as an id (flat form) or as an inline `{ Type: {...} }`. */
function child(ctx: Ctx, ref: unknown, parent: string, depth: number): UiNode {
  if (typeof ref === 'string') return resolveId(ctx, ref, depth)
  if (isObj(ref)) {
    // Inline components may also be written `{ id, component: { Type } }`.
    if (isObj(ref.component)) {
      const id = typeof ref.id === 'string' ? ref.id : `${parent}.${ctx.auto++}`
      return withWeight(build(ctx, ref.component, id, depth), ref.weight)
    }
    return build(ctx, ref, `${parent}.${ctx.auto++}`, depth)
  }
  return fail(`bad child under "${parent}"`)
}

function withWeight(node: UiNode, weight: unknown): UiNode {
  return typeof weight === 'number' && weight > 0 && Number.isFinite(weight) ? { ...node, weight } : node
}

function need(v: unknown, id: string, field: string): unknown {
  if (v === undefined) fail(`"${id}" needs ${field}`)
  return v
}

function build(ctx: Ctx, wrapper: Raw, id: string, depth: number): UiNode {
  if (depth > MAX_DEPTH) fail(`nested deeper than ${MAX_DEPTH}`)
  if (++ctx.count > MAX_NODES) fail(`more than ${MAX_NODES} components`)
  const [type, body] = bodyOf({ id, component: wrapper })
  const sub = (ref: unknown) => child(ctx, ref, id, depth + 1)

  switch (type) {
    case 'Text':
      return { type, id, text: bound(need(body.text, id, 'text'), id, 'text'), hint: hintOf(body.usageHint) }
    case 'Image':
      return {
        type,
        id,
        url: bound(need(body.url, id, 'url'), id, 'url'),
        alt: body.altText === undefined ? { literal: 'image' } : bound(body.altText, id, 'altText'),
      }
    case 'Icon':
      return { type, id, name: bound(need(body.name, id, 'name'), id, 'name') }
    case 'Video':
      return { type, id, url: bound(need(body.url, id, 'url'), id, 'url') }
    case 'AudioPlayer':
      return {
        type,
        id,
        url: bound(need(body.url, id, 'url'), id, 'url'),
        description: body.description === undefined ? undefined : bound(body.description, id, 'description'),
      }
    case 'Divider':
      return { type, id, axis: body.axis === 'vertical' ? 'vertical' : 'horizontal' }
    case 'Button': {
      const node: UiNode = {
        type,
        id,
        primary: body.primary === true,
        action: { name: '', context: [] },
      }
      if (body.child !== undefined) node.child = sub(body.child)
      else node.label = bound(need(body.label, id, 'a child or label'), id, 'label')
      node.action = actionOf(body.action, id)
      return node
    }
    case 'Card':
      return { type, id, child: sub(need(body.child, id, 'child')) }
    case 'Column':
    case 'Row':
    case 'List':
      return {
        type,
        id,
        children: childrenOf(ctx, body.children, id, depth),
        distribution: oneOf(body.distribution, DISTRIBUTIONS),
        alignment: oneOf(body.alignment, ALIGNMENTS),
        direction: type === 'List' ? (body.direction === 'horizontal' ? 'horizontal' : 'vertical') : undefined,
      }
    case 'Tabs': {
      if (!Array.isArray(body.tabItems) || body.tabItems.length === 0) fail(`tabs "${id}" has no tabItems`)
      const tabs = (body.tabItems as unknown[]).map((t, i) => {
        if (!isObj(t)) return fail(`tabs "${id}" item ${i} must be an object`)
        return { title: bound(need(t.title, id, 'a title per tab'), id, 'title'), child: sub(need(t.child, id, 'a child per tab')) }
      })
      return { type, id, tabs }
    }
    case 'Modal':
      return {
        type,
        id,
        entry: sub(need(body.entryPointChild, id, 'entryPointChild')),
        content: sub(need(body.contentChild, id, 'contentChild')),
      }
    case 'CheckBox':
      return {
        type,
        id,
        label: bound(need(body.label, id, 'label'), id, 'label'),
        value: body.value === undefined ? { literal: false } : bound(body.value, id, 'value'),
      }
    case 'TextField':
      return {
        type,
        id,
        label: body.label === undefined ? { literal: '' } : bound(body.label, id, 'label'),
        text: body.text === undefined ? { path: `/${id}` } : bound(body.text, id, 'text'),
        fieldType: oneOf(body.textFieldType ?? body.type, FIELD_TYPES) ?? 'shortText',
        pattern: typeof body.validationRegexp === 'string' ? body.validationRegexp : undefined,
      }
    case 'DateTimeInput':
      return {
        type,
        id,
        value: body.value === undefined ? { path: `/${id}` } : bound(body.value, id, 'value'),
        date: body.enableDate !== false,
        time: body.enableTime === true,
      }
    case 'MultipleChoice': {
      if (!Array.isArray(body.options) || body.options.length === 0) fail(`"${id}" has no options`)
      const options = (body.options as unknown[]).map((o, i) => {
        if (!isObj(o) || typeof o.value !== 'string') return fail(`"${id}" option ${i} needs a string value`)
        return { label: o.label === undefined ? { literal: o.value } : bound(o.label, id, 'label'), value: o.value }
      })
      if (new Set(options.map(o => o.value)).size !== options.length) fail(`"${id}" option values must be unique`)
      const max = typeof body.maxAllowedSelections === 'number' ? Math.max(1, Math.floor(body.maxAllowedSelections)) : undefined
      return {
        type,
        id,
        selections: body.selections === undefined ? { path: `/${id}`, literal: [] } : bound(body.selections, id, 'selections'),
        options,
        max,
      }
    }
    case 'Slider': {
      const min = num(body.minValue, 0)
      const max = num(body.maxValue, 100)
      if (!(max > min)) fail(`slider "${id}" needs maxValue above minValue`)
      return {
        type,
        id,
        value: body.value === undefined ? { path: `/${id}`, literal: min } : bound(body.value, id, 'value'),
        min,
        max,
      }
    }
  }
}

function childrenOf(ctx: Ctx, kids: unknown, id: string, depth: number): Children {
  let list: unknown[]
  if (isObj(kids) && Array.isArray(kids.explicitList)) list = kids.explicitList
  else if (isObj(kids) && isObj(kids.template)) {
    const t = kids.template
    if (typeof t.componentId !== 'string') fail(`"${id}" template needs a componentId`)
    if (typeof t.dataBinding !== 'string') fail(`"${id}" template needs a dataBinding`)
    return {
      kind: 'template',
      dataBinding: absPath(t.dataBinding as string, ''),
      node: child(ctx, t.componentId, id, depth + 1),
    }
  } else if (Array.isArray(kids)) list = kids
  else if (kids === undefined) list = []
  else return fail(`"${id}" children must be explicitList or template`)
  return { kind: 'list', nodes: list.map(k => child(ctx, k, id, depth + 1)) }
}

const DISTRIBUTIONS = ['start', 'center', 'end', 'spaceBetween', 'spaceAround', 'spaceEvenly'] as const
const ALIGNMENTS = ['start', 'center', 'end', 'stretch'] as const
const FIELD_TYPES = ['shortText', 'longText', 'number', 'date', 'obscured'] as const

function oneOf<T extends string>(v: unknown, all: readonly T[]): T | undefined {
  return typeof v === 'string' && (all as readonly string[]).includes(v) ? (v as T) : undefined
}

function hintOf(v: unknown): TextHint {
  return oneOf(v, ['h1', 'h2', 'h3', 'h4', 'h5', 'caption', 'body'] as const) ?? 'body'
}

function num(v: unknown, fallback: number): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (isObj(v) && typeof v.literalNumber === 'number') return v.literalNumber
  return fallback
}

/**
 * A2UI BoundValue: a plain value, `{ literalString | literalNumber |
 * literalBoolean | literalArray | literal }`, `{ path }`, or a path with a
 * literal (its initial value).
 */
function bound(v: unknown, id: string, field: string): Bound {
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return { literal: v }
  if (isObj(v)) {
    const out: Bound = {}
    if (typeof v.path === 'string' && v.path.trim() !== '') out.path = v.path
    if (typeof v.literalString === 'string') out.literal = v.literalString
    else if (typeof v.literalNumber === 'number') out.literal = v.literalNumber
    else if (typeof v.literalBoolean === 'boolean') out.literal = v.literalBoolean
    else if (Array.isArray(v.literalArray)) out.literal = v.literalArray.map(String)
    else if (typeof v.literal === 'string' || typeof v.literal === 'number' || typeof v.literal === 'boolean') {
      out.literal = v.literal
    }
    if (out.path !== undefined || out.literal !== undefined) return out
  }
  return fail(`"${id}".${field} must be a value, {"literalString": ...} or {"path": ...}`)
}

function actionOf(v: unknown, id: string): Action {
  // No name: pressing it sends the button's own label (`name` stays empty).
  if (!isObj(v) || typeof v.name !== 'string' || v.name.trim() === '') return { name: '', context: [] }
  const context: Action['context'] = []
  if (Array.isArray(v.context)) {
    for (const entry of v.context) {
      if (!isObj(entry) || typeof entry.key !== 'string') continue
      try {
        context.push({ key: entry.key, value: bound(entry.value, id, entry.key) })
      } catch {
        // A context value we can't read is left out.
      }
    }
  }
  return { name: v.name, context }
}
