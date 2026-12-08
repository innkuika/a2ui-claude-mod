import { describe, expect, test } from 'claude-code/testing'

import { parseA2ui, splitFences } from './a2ui'
import { GUIDE_ID } from './register'

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const

const MSG = { plugin: 'a2ui', component: 'AssistantMessage' } as const

const TODO = `好的，这是你今天的待办：

\`\`\`a2ui
[{"surfaceUpdate":{"components":[
 {"id":"card","component":{"Card":{"child":"col"}}},
 {"id":"col","component":{"Column":{"children":{"explicitList":["title","date","r1","r2","add"]}}}},
 {"id":"title","component":{"Text":{"text":{"literalString":"今日待办"},"usageHint":"h2"}}},
 {"id":"date","component":{"Text":{"text":{"literalString":"12月8日 · 2 项"},"usageHint":"caption"}}},
 {"id":"r1","component":{"Row":{"distribution":"spaceBetween","children":{"explicitList":["t1","b1"]}}}},
 {"id":"t1","component":{"Text":{"text":{"literalString":"写周报"}}}},
 {"id":"b1l","component":{"Text":{"text":{"literalString":"完成"}}}},
 {"id":"b1","component":{"Button":{"child":"b1l","action":{"name":"完成：写周报"}}}},
 {"id":"r2","component":{"Row":{"distribution":"spaceBetween","children":{"explicitList":["t2","b2"]}}}},
 {"id":"t2","component":{"Text":{"text":{"literalString":"给妈妈打电话"}}}},
 {"id":"b2l","component":{"Text":{"text":{"literalString":"完成"}}}},
 {"id":"b2","component":{"Button":{"child":"b2l","action":{"name":"完成：给妈妈打电话"}}}},
 {"id":"addl","component":{"Text":{"text":{"literalString":"添加待办"}}}},
 {"id":"add","component":{"Button":{"child":"addl","primary":true,"action":{"name":"帮我添加一条待办："}}}}
]}},{"beginRendering":{"root":"card"}}]
\`\`\`

按「完成」会把对应的话填进输入框。`

const COMPOSE = {
  model: 'claude-opus-5-5',
  promptModel: 'claude-opus-5-5',
  surfaces: ['mobile'],
  tools: [],
  outputStyle: null,
  traits: [],
} as const

const props = (text: string) => ({ text, isFirstOfReply: true })

describe('splitFences', () => {
  test('finds a closed a2ui block between markdown', () => {
    const s = splitFences('hi\n```a2ui\n{}\n```\nbye')
    expect(s.hasA2ui).toBe(true)
    expect(s.isOpen).toBe(false)
    expect(s.segments).toEqual([
      { kind: 'markdown', text: 'hi' },
      { kind: 'a2ui', source: '{}' },
      { kind: 'markdown', text: 'bye' },
    ])
  })

  test('an unclosed block is still open', () => {
    expect(splitFences('hi\n```a2ui\n[{"surf').isOpen).toBe(true)
  })

  test('an a2ui fence inside another code fence is left alone', () => {
    const s = splitFences('````md\n```a2ui\n{}\n```\n````')
    expect(s.hasA2ui).toBe(false)
  })

  test('other languages are not a2ui', () => {
    expect(splitFences('```json\n{}\n```').hasA2ui).toBe(false)
  })
})

describe('parseA2ui', () => {
  test('flat v0.8 messages', () => {
    const r = parseA2ui(
      '[{"surfaceUpdate":{"components":[{"id":"c","component":{"Card":{"child":"t"}}},' +
        '{"id":"t","component":{"Text":{"text":{"literalString":"Hi"},"usageHint":"h1"}}}]}},' +
        '{"beginRendering":{"root":"c"}}]',
    )
    expect(r).toEqual({
      ok: true,
      root: { type: 'Card', id: 'c', child: { type: 'Text', id: 't', text: 'Hi', hint: 'h1' } },
    })
  })

  test('JSONL messages and a guessed root', () => {
    const r = parseA2ui(
      '{"surfaceUpdate":{"components":[{"id":"r","component":{"Row":{"children":{"explicitList":["a"]}}}}]}}\n' +
        '{"surfaceUpdate":{"components":[{"id":"a","component":{"Text":{"text":"A"}}}]}}',
    )
    expect(r.ok && r.root.type).toBe('Row')
  })

  test('nested shorthand', () => {
    const r = parseA2ui('{"Card":{"child":{"Column":{"children":[{"Text":{"text":"x"}},{"Button":{"label":"Go","action":{"name":"go now"}}}]}}}}')
    expect(r.ok).toBe(true)
    if (r.ok && r.root.type === 'Card' && r.root.child.type === 'Column') {
      expect(r.root.child.children[1]).toMatchObject({ type: 'Button', label: 'Go', action: 'go now' })
    }
  })

  test('button action context is appended', () => {
    const r = parseA2ui('{"Button":{"label":"OK","action":{"name":"done","context":[{"key":"id","value":{"literalString":"7"}}]}}}')
    expect(r.ok && r.root.type === 'Button' && r.root.action).toBe('done（id: 7）')
  })

  for (const [name, src, msg] of [
    ['bad JSON', '{"Card":', /bad JSON/],
    ['unknown type', '{"Slider":{}}', /no components/],
    ['unknown component type in flat form', '{"components":[{"id":"a","component":{"Slider":{}}}],"root":"a"}', /unsupported component type "Slider"/],
    ['missing id', '{"components":[{"id":"a","component":{"Card":{"child":"zz"}}}],"root":"a"}', /unknown id "zz"/],
    ['cycle', '{"components":[{"id":"a","component":{"Card":{"child":"b"}}},{"id":"b","component":{"Card":{"child":"a"}}}],"root":"a"}', /cycle/],
    ['data binding', '{"Text":{"text":{"path":"/x"}}}', /data path/],
  ] as const) {
    test(`fails on ${name}`, () => {
      const r = parseA2ui(src)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.error).toMatch(msg)
    })
  }

  test('fails past the depth limit', () => {
    let src = '{"Text":{"text":"x"}}'
    for (let i = 0; i < 40; i++) src = `{"Card":{"child":${src}}}`
    const r = parseA2ui(src)
    expect(r.ok).toBe(false)
  })
})

test('the today card draws on every surface, and 完成 fills the prompt', async ($, on) => {
  const filled: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...MSG, surface, props: props(TODO) })

    expect((await ui.find({ type: 'Text', text: '今日待办' }))?.text).toBe('今日待办')
    expect(await ui.find({ type: 'Text', text: '写周报' })).toBeDefined()
    expect(await ui.findAll({ type: 'Button' })).toHaveLength(3)
    expect(await ui.find({ type: 'Markdown', text: /今天的待办/ })).toBeDefined()
    // The card is a bordered Box.
    expect(await ui.drawn()).toMatchObject({ type: 'Box' })

    await ui.press({ key: 'b0:b1' })
    await ui.press({ key: 'b0:add' })
    await ui.unmount()
  }

  expect(filled).toEqual(SURFACES.flatMap(() => ['完成：写周报', '帮我添加一条待办：']))
})

for (const [name, text] of [
  ['bad JSON', 'look:\n```a2ui\n{"Card": \n```'],
  ['an unsupported component', 'look:\n```a2ui\n{"Slider":{}}\n```'],
  ['a block still streaming', 'look:\n```a2ui\n[{"surfaceUpdate"'],
  ['no block at all', 'just text'],
] as const) {
  test(`${name}: the engine draws the reply as written`, async ($, on) => {
    on('ui.render', ($, e) => {
      const { Text } = $.ui.resolve(e)
      return <Text>engine</Text>
    })

    for (const surface of ['terminal', 'mobile'] as const) {
      const ui = await $.ui.mount({ ...MSG, surface, props: props(text) })
      expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
      expect(await ui.find({ type: 'Button' })).toBeUndefined()
      await ui.unmount()
    }
  })
}

test('prompt.compose adds the a2ui guide last, once', async ($, on) => {
  on('prompt.compose', () => ({
    sections: [
      { id: 'intro', text: 'You are Claude.', scope: 'shared' as const },
      { id: 'env', text: 'cwd: /', scope: 'session' as const },
    ],
  }))

  const { sections } = await $.prompt.compose(COMPOSE)
  expect(sections.map(s => s.id)).toEqual(['intro', 'env', GUIDE_ID])
  const guide = sections.at(-1)!
  expect(guide.scope).toBe('session')
  expect(guide.text).toMatch(/```a2ui/)
})

test('the guide example itself renders', async ($, on) => {
  on('prompt.compose', () => ({ sections: [] }))
  const { sections } = await $.prompt.compose(COMPOSE)
  const guide = sections.find(s => s.id === GUIDE_ID)!.text
  const example = guide.slice(guide.indexOf('```a2ui'))

  const ui = await $.ui.mount({ ...MSG, surface: 'mobile', props: props(example) })
  expect(await ui.findAll({ type: 'Button' })).toHaveLength(2)
  await ui.unmount()
})
