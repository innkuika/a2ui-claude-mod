import type { ElementTable, RenderElement } from 'claude-code'

import { absPath, asText, getPath, resolve, templateEntries } from './a2ui'
import type { Action, Alignment, Bound, Distribution, TextHint, UiNode } from './a2ui'
import type { ViewValue } from '../types'

type Els = ElementTable

/**
 * What a drawing reads and writes for one a2ui block: the data model with the
 * person's edits over it, and the block's own UI state (open tab, open modal).
 * Writers read the current value when they run, never a drawn one.
 */
export type View = {
  /** Keeps keys unique across blocks of one reply. */
  scope: string
  /** The drawing surface: the terminal draws in cells, the rest in pixels. */
  surface: string
  /** The value at an absolute path: an edit first, then the block's data. */
  get: (path: string) => unknown
  /** A UI value of this block, by key. */
  ui: (key: string) => unknown
  setUi: (key: string, value: ViewValue) => unknown
  /** Writes the value at an absolute path from its current one. */
  edit: (path: string, fn: (current: unknown) => ViewValue) => unknown
  /** Fills the prompt box with the action's text, its context read now. */
  press: (action: Action, base: string, label: string) => unknown
}

const JUSTIFY = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  spaceBetween: 'space-between',
  spaceAround: 'space-around',
  spaceEvenly: 'space-evenly',
} as const satisfies Record<Distribution, string>

const ALIGN = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  stretch: 'stretch',
} as const satisfies Record<Alignment, string>

const TEXT = {
  h1: { size: 'title', weight: 'bold' },
  h2: { size: 'heading', weight: 'bold' },
  h3: { size: 'heading', weight: 'semibold' },
  h4: { size: 'body', weight: 'semibold' },
  h5: { size: 'body', weight: 'semibold' },
  caption: { size: 'caption', dimColor: true },
  body: {},
} as const satisfies Record<TextHint, object>

/** A2UI's standard icon names, drawn as emoji or symbols every surface has. */
export const ICONS: Record<string, string> = {
  accountCircle: '👤',
  add: '＋',
  arrowBack: '←',
  arrowForward: '→',
  attachFile: '📎',
  calendarToday: '📅',
  call: '📞',
  camera: '📷',
  check: '✓',
  close: '✕',
  delete: '🗑',
  download: '⬇',
  edit: '✎',
  event: '📅',
  error: '⛔',
  favorite: '♥',
  favoriteOff: '♡',
  folder: '📁',
  help: '❓',
  home: '🏠',
  info: 'ℹ',
  locationOn: '📍',
  lock: '🔒',
  lockOpen: '🔓',
  mail: '✉',
  menu: '☰',
  moreVert: '⋮',
  moreHoriz: '⋯',
  notificationsOff: '🔕',
  notifications: '🔔',
  payment: '💳',
  person: '👤',
  phone: '📱',
  photo: '🖼',
  print: '🖨',
  refresh: '⟳',
  search: '🔍',
  send: '➤',
  settings: '⚙',
  share: '⇪',
  shoppingCart: '🛒',
  star: '★',
  starHalf: '⯪',
  starOff: '☆',
  upload: '⬆',
  visibility: '👁',
  visibilityOff: '🙈',
  warning: '⚠',
}

const DATA_PNG = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/

/** The value of `b`: what is stored at its path, else its literal. */
function val(view: View, b: Bound | undefined, base: string): unknown {
  return resolve(b, base, view.get)
}

/** Where an editable value is written: its path, or one of its own. */
function home(b: Bound, id: string, base: string): string {
  return absPath(b.path ?? `_${id}`, base)
}

/** An editable value: what was written at its home, else its literal. */
function current(view: View, b: Bound, id: string, base: string): unknown {
  const got = view.get(home(b, id, base))
  return got !== undefined ? got : b.literal
}

const asList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(String) : v === undefined || v === null || v === '' ? [] : [String(v)]

const asNumber = (v: unknown, fallback: number): number => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : fallback
}

/** The text a node reads as: a button's label, a modal's entry. */
export function textOf(view: View, node: UiNode, base: string): string {
  switch (node.type) {
    case 'Text':
      return asText(val(view, node.text, base))
    case 'Image':
      return asText(val(view, node.alt, base))
    case 'Icon': {
      const name = asText(val(view, node.name, base))
      return ICONS[name] ?? name
    }
    case 'Button':
      return node.child ? textOf(view, node.child, base) : asText(val(view, node.label, base))
    case 'Card':
      return textOf(view, node.child, base)
    case 'Column':
    case 'Row':
    case 'List':
      return node.children.kind === 'list'
        ? node.children.nodes.map(n => textOf(view, n, base)).join(' ')
        : ''
    case 'CheckBox':
      return asText(val(view, node.label, base))
    case 'Modal':
      return textOf(view, node.entry, base)
    default:
      return ''
  }
}

/**
 * Draws one normalized A2UI tree with the surface's own elements. `base` is
 * the data path relative paths resolve against: a template entry's, or ``.
 */
export function draw(els: Els, node: UiNode, view: View, base = ''): RenderElement {
  const { Box, Text, Button, Image, Input, Select, Link, Progress } = els
  const go = (n: UiNode, b = base): RenderElement => draw(els, n, view, b)
  // Unique per block, per component, per template entry.
  const key = (suffix = '') => `${view.scope}:${node.id}${base === '' ? '' : `@${base}`}${suffix}`

  // A child with a weight takes that share of the spare room; in a column a
  // lone control keeps its own width instead of stretching across the card.
  const place = (c: UiNode, b: string, isColumn: boolean): RenderElement => {
    const drawn = go(c, b)
    if (c.weight !== undefined) {
      return (
        <Box flexGrow={c.weight} flexShrink={1} flexDirection="column">
          {drawn}
        </Box>
      )
    }
    if (isColumn && CONTROLS.has(c.type)) return <Box flexDirection="row">{drawn}</Box>
    return drawn
  }
  const kids = (n: Extract<UiNode, { children: unknown }>, isColumn: boolean): RenderElement[] => {
    if (n.children.kind === 'list') return n.children.nodes.map(c => place(c, base, isColumn))
    const { dataBinding, node: tpl } = n.children
    return templateEntries(view.get(dataBinding), dataBinding).map(entry => place(tpl, entry, isColumn))
  }

  switch (node.type) {
    case 'Card':
      return (
        <Box flexDirection="column" borderStyle="round" paddingX="md" paddingY="sm" gap="sm">
          {go(node.child)}
        </Box>
      )
    case 'Column':
    case 'List':
      if (node.type === 'Column' || node.direction !== 'horizontal') {
        return (
          <Box
            flexDirection="column"
            gap="sm"
            justifyContent={node.distribution && JUSTIFY[node.distribution]}
            alignItems={node.alignment && ALIGN[node.alignment]}
          >
            {kids(node, true)}
          </Box>
        )
      }
    // A horizontal List is a Row.
    // falls through
    case 'Row':
      return (
        <Box
          flexDirection="row"
          gap="sm"
          justifyContent={node.distribution && JUSTIFY[node.distribution]}
          alignItems={ALIGN[node.alignment ?? 'center']}
        >
          {kids(node, false)}
        </Box>
      )
    case 'Text':
      return <Text {...TEXT[node.hint]}>{asText(val(view, node.text, base))}</Text>
    case 'Icon':
      return <Text>{textOf(view, node, base)}</Text>
    case 'Divider':
      if (node.axis === 'vertical') return <Text dimColor>│</Text>
      // One dim row of rules, clipped at the card's edge. (A bordered empty Box
      // draws as a hollow box on Desktop, whose borders take their own inset.)
      return (
        <Text dimColor wrap="clip">
          {'─'.repeat(160)}
        </Text>
      )
    case 'Button': {
      const label = textOf(view, node, base) || '…'
      const { action } = node
      return (
        <Button
          key={key()}
          label={label}
          variant={node.primary ? 'primary' : undefined}
          onPress={() => view.press(action, base, label)}
        />
      )
    }
    case 'Image': {
      // Only inline PNG bytes can be drawn: $.http.fetch hands back text, and
      // mobile/VS Code draw an Image's alt anyway. Anything else is its alt.
      const alt = asText(val(view, node.alt, base)) || 'image'
      const png = DATA_PNG.exec(asText(val(view, node.url, base)))?.[1]
      if (png !== undefined) {
        return <Image source={{ png: png.replace(/\s/g, '') }} columns={32} rows={8} alt={alt} />
      }
      return <Text dimColor>🖼 {alt}</Text>
    }
    case 'Video':
    case 'AudioPlayer': {
      const url = asText(val(view, node.url, base))
      const what =
        node.type === 'Video' ? '▶ 视频' : `🔊 ${asText(val(view, node.description, base)) || '音频'}`
      return /^https?:\/\//.test(url) ? <Link href={url} label={what} /> : <Text dimColor>{what}</Text>
    }
    case 'Tabs': {
      const picked = Math.min(asNumber(view.ui(key()), 0), node.tabs.length - 1)
      return (
        <Box flexDirection="column" gap="sm">
          <Box flexDirection="row" flexWrap="wrap" gap="xs">
            {node.tabs.map((t, i) => (
              <Button
                key={key(`:tab${i}`)}
                label={asText(val(view, t.title, base)) || `${i + 1}`}
                variant={i === picked ? 'primary' : undefined}
                onPress={() => view.setUi(key(), i)}
              />
            ))}
          </Box>
          {go(node.tabs[picked]!.child)}
        </Box>
      )
    }
    case 'Modal': {
      const open = view.ui(key()) === true
      const label = textOf(view, node.entry, base) || '…'
      return (
        <Box flexDirection="column" gap="sm" alignItems="flex-start">
          <Button key={key(':open')} label={`${open ? '▾' : '▸'} ${label}`} onPress={() => view.setUi(key(), !open)} />
          {open && (
            <Box flexDirection="column" borderStyle="round" paddingX="md" paddingY="sm" gap="sm" alignSelf="auto">
              {go(node.content)}
              <Button key={key(':close')} label="✕ 关闭" onPress={() => view.setUi(key(), false)} />
            </Box>
          )}
        </Box>
      )
    }
    case 'CheckBox': {
      const at = home(node.value, node.id, base)
      const on = current(view, node.value, node.id, base) === true
      const label = asText(val(view, node.label, base))
      const fallback = node.value.literal === true
      return (
        <Button
          key={key()}
          label={`${on ? '☑' : '☐'} ${label}`}
          onPress={() => view.edit(at, cur => !(cur === undefined ? fallback : cur === true))}
        />
      )
    }
    case 'TextField': {
      const at = home(node.text, node.id, base)
      const text = asText(current(view, node.text, node.id, base))
      const label = asText(val(view, node.label, base))
      let bad = false
      if (node.pattern !== undefined && text !== '') {
        try {
          bad = !new RegExp(`^(?:${node.pattern})$`).test(text)
        } catch {
          // A pattern we can't read checks nothing.
        }
      }
      if (node.fieldType === 'number' && text !== '' && !Number.isFinite(Number(text))) bad = true
      const save = (v: string) => view.edit(at, () => v)
      return (
        <Box flexDirection="column" gap="xs">
          <Input
            key={key()}
            label={label === '' ? undefined : label}
            value={text}
            placeholder={PLACEHOLDER[node.fieldType]}
            rows={node.fieldType === 'longText' ? 3 : 1}
            submitLabel="保存"
            onInput={save}
            onSubmit={save}
          />
          {bad && <Text dimColor>⚠ 格式不对</Text>}
        </Box>
      )
    }
    case 'DateTimeInput': {
      const at = home(node.value, node.id, base)
      const text = asText(current(view, node.value, node.id, base))
      const hint = node.date && node.time ? 'YYYY-MM-DD HH:mm' : node.time ? 'HH:mm' : 'YYYY-MM-DD'
      const save = (v: string) => view.edit(at, () => v.trim())
      return (
        <Input key={key()} label={`📅`} value={text} placeholder={hint} submitLabel="保存" onInput={save} onSubmit={save} />
      )
    }
    case 'MultipleChoice': {
      const at = home(node.selections, node.id, base)
      const picked = asList(current(view, node.selections, node.id, base))
      const fallback = asList(node.selections.literal)
      const options = node.options.map(o => ({ value: o.value, label: asText(val(view, o.label, base)) || o.value }))
      if (node.max === 1) {
        return (
          <Select
            key={key()}
            options={options}
            value={picked[0] ?? options[0]!.value}
            onSelect={v => view.edit(at, () => [v])}
          />
        )
      }
      const max = node.max
      return (
        <Box flexDirection="column" alignItems="flex-start">
          {options.map(o => (
            <Button
              key={key(`:${o.value}`)}
              label={`${picked.includes(o.value) ? '☑' : '☐'} ${o.label}`}
              onPress={() =>
                view.edit(at, cur => {
                  const now = cur === undefined ? fallback : asList(cur)
                  if (now.includes(o.value)) return now.filter(v => v !== o.value)
                  if (max !== undefined && now.length >= max) return now
                  return [...now, o.value]
                })
              }
            />
          ))}
        </Box>
      )
    }
    case 'Slider': {
      const { min, max } = node
      const at = home(node.value, node.id, base)
      const fallback = asNumber(node.value.literal, min)
      const value = Math.min(max, Math.max(min, asNumber(current(view, node.value, node.id, base), fallback)))
      const range = max - min
      const step = range <= 20 ? 1 : Math.round(range / 10)
      const move = (d: number) =>
        view.edit(at, cur => Math.min(max, Math.max(min, asNumber(cur, fallback) + d)))
      return (
        <Box flexDirection="row" gap="sm" alignItems="center">
          <Button key={key(':down')} label="−" onPress={() => move(-step)} />
          <Box flexGrow={1} flexShrink={1} flexDirection="column">
            <Progress label={node.id} value={value - min} max={range} valueText={String(value)} />
          </Box>
          <Button key={key(':up')} label="＋" onPress={() => move(step)} />
        </Box>
      )
    }
  }
}

/** Controls that keep their own width rather than fill a column. */
const CONTROLS = new Set<UiNode['type']>(['Button', 'CheckBox', 'Modal', 'Icon'])

const PLACEHOLDER = {
  shortText: undefined,
  longText: undefined,
  number: '0',
  date: 'YYYY-MM-DD',
  obscured: undefined,
} as const

/** The block's data model with the person's edits laid over it. */
export function reader(
  data: Record<string, unknown>,
  edits: Readonly<Record<string, ViewValue>>,
  scope: string,
): (path: string) => unknown {
  return path => {
    const k = editKey(scope, path)
    return k in edits ? edits[k] : getPath(data, path)
  }
}

export const editKey = (scope: string, path: string) => `d:${scope}:${path}`
export const uiKey = (key: string) => `u:${key}`
