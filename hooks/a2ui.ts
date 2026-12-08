// Pure A2UI handling: find ```a2ui fences in a reply, parse their JSON, and
// normalize it into a small tree. No `$` here, so it is easy to test.

export type Distribution =
  | 'start'
  | 'center'
  | 'end'
  | 'spaceBetween'
  | 'spaceAround'
  | 'spaceEvenly'
export type Alignment = 'start' | 'center' | 'end' | 'stretch'
export type TextHint = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'caption' | 'body'

export type UiNode =
  | { type: 'Card'; id: string; child: UiNode }
  | {
      type: 'Column' | 'Row'
      id: string
      children: UiNode[]
      distribution?: Distribution
      alignment?: Alignment
    }
  | { type: 'Text'; id: string; text: string; hint: TextHint }
  | {
      type: 'Button'
      id: string
      label: string
      primary: boolean
      action: string
    }
  | { type: 'Image'; id: string; url: string; alt: string }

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
  | { ok: true; root: UiNode }
  | { ok: false; error: string }

export const TYPES = ['Card', 'Column', 'Row', 'Text', 'Button', 'Image'] as const
type TypeName = (typeof TYPES)[number]

/** How deep a tree may nest: the engine refuses trees past 32, and we wrap. */
export const MAX_DEPTH = 24
export const MAX_NODES = 400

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
 *  - A2UI v0.8 messages: `{ surfaceUpdate: { components } }` and
 *    `{ beginRendering: { root } }`, as one object, an array, or JSONL;
 *  - the same flat form loosely: `{ root, components }`;
 *  - a nested shorthand: `{ "Card": { "child": { "Text": { ... } } } }`.
 */
export function parseA2ui(source: string): ParseResult {
  try {
    const messages = readJson(source)
    return { ok: true, root: normalize(messages) }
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

function normalize(messages: unknown[]): UiNode {
  const table = new Map<string, Raw>()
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
  if (nested !== undefined && table.size === 0) return build(ctx, nested, 'n', 0)
  if (table.size === 0) fail('no components')
  if (root === undefined) root = guessRoot(table)
  return resolveId(ctx, root, 0)
}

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
  if (typeof body.child === 'string') out.push(body.child)
  const kids = body.children
  if (isObj(kids) && Array.isArray(kids.explicitList)) {
    for (const k of kids.explicitList) if (typeof k === 'string') out.push(k)
  } else if (Array.isArray(kids)) {
    for (const k of kids) if (typeof k === 'string') out.push(k)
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
  const node = build(ctx, (comp as Raw).component as Raw, id, depth)
  ctx.seen.delete(id)
  return node
}

/** A child given as an id (flat form) or as an inline `{ Type: {...} }`. */
function child(ctx: Ctx, ref: unknown, parent: string, depth: number): UiNode {
  if (typeof ref === 'string') return resolveId(ctx, ref, depth)
  if (isObj(ref)) {
    // Inline components may also be written `{ id, component: { Type } }`.
    if (isObj(ref.component)) {
      return build(ctx, ref.component, typeof ref.id === 'string' ? ref.id : `${parent}.${ctx.auto++}`, depth)
    }
    return build(ctx, ref, `${parent}.${ctx.auto++}`, depth)
  }
  return fail(`bad child under "${parent}"`)
}

function build(ctx: Ctx, wrapper: Raw, id: string, depth: number): UiNode {
  if (depth > MAX_DEPTH) fail(`nested deeper than ${MAX_DEPTH}`)
  if (++ctx.count > MAX_NODES) fail(`more than ${MAX_NODES} components`)
  const [type, body] = bodyOf({ id, component: wrapper })

  switch (type) {
    case 'Text':
      return { type, id, text: str(body.text, id, 'text'), hint: hintOf(body.usageHint) }
    case 'Image': {
      const url = str(body.url, id, 'url')
      const alt = body.altText === undefined ? 'image' : str(body.altText, id, 'altText')
      return { type, id, url, alt: alt === '' ? 'image' : alt }
    }
    case 'Button': {
      let label: string
      if (body.child !== undefined) {
        const c = child(ctx, body.child, id, depth + 1)
        label = textOf(c)
      } else {
        label = str(body.label, id, 'label')
      }
      if (label.trim() === '') fail(`button "${id}" has no label`)
      return { type, id, label, primary: body.primary === true, action: actionOf(body.action, label) }
    }
    case 'Card': {
      if (body.child === undefined) fail(`card "${id}" has no child`)
      return { type, id, child: child(ctx, body.child, id, depth + 1) }
    }
    case 'Column':
    case 'Row': {
      const kids = body.children
      let list: unknown[]
      if (isObj(kids) && Array.isArray(kids.explicitList)) list = kids.explicitList
      else if (Array.isArray(kids)) list = kids
      else if (kids === undefined) list = []
      else return fail(`"${id}" children must be explicitList (templates are not supported)`)
      return {
        type,
        id,
        children: list.map(k => child(ctx, k, id, depth + 1)),
        distribution: oneOf(body.distribution, DISTRIBUTIONS),
        alignment: oneOf(body.alignment, ALIGNMENTS),
      }
    }
  }
}

const DISTRIBUTIONS = ['start', 'center', 'end', 'spaceBetween', 'spaceAround', 'spaceEvenly'] as const
const ALIGNMENTS = ['start', 'center', 'end', 'stretch'] as const

function oneOf<T extends string>(v: unknown, all: readonly T[]): T | undefined {
  return typeof v === 'string' && (all as readonly string[]).includes(v) ? (v as T) : undefined
}

function hintOf(v: unknown): TextHint {
  return oneOf(v, ['h1', 'h2', 'h3', 'h4', 'h5', 'caption', 'body'] as const) ?? 'body'
}

/** A2UI BoundValue: a plain string, `{ literalString }` or `{ literal }`. */
function str(v: unknown, id: string, field: string): string {
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (isObj(v)) {
    if (typeof v.literalString === 'string') return v.literalString
    if (v.literalNumber !== undefined) return String(v.literalNumber)
    if (typeof v.literal === 'string') return v.literal
    if (typeof v.path === 'string') fail(`"${id}".${field} uses a data path (not supported yet)`)
  }
  return fail(`"${id}".${field} must be a string or {"literalString": ...}`)
}

function textOf(node: UiNode): string {
  switch (node.type) {
    case 'Text':
      return node.text
    case 'Image':
      return node.alt
    case 'Button':
      return node.label
    case 'Card':
      return textOf(node.child)
    default:
      return node.children.map(textOf).join(' ')
  }
}

/**
 * What pressing the button puts in the prompt box: `action.name`, then any
 * `action.context` entries as `key: value`.
 */
function actionOf(v: unknown, label: string): string {
  if (!isObj(v) || typeof v.name !== 'string' || v.name.trim() === '') return label
  const parts: string[] = []
  if (Array.isArray(v.context)) {
    for (const entry of v.context) {
      if (!isObj(entry) || typeof entry.key !== 'string') continue
      try {
        parts.push(`${entry.key}: ${str(entry.value, 'action', entry.key)}`)
      } catch {
        // A context value we can't read is left out.
      }
    }
  }
  return parts.length === 0 ? v.name : `${v.name}（${parts.join('，')}）`
}
