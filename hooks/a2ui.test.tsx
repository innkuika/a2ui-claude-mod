import { describe, expect, test } from 'claude-code/testing'

import { actionText, parseA2ui, splitFences } from './a2ui'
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
      root: { type: 'Card', id: 'c', child: { type: 'Text', id: 't', text: { literal: 'Hi' }, hint: 'h1' } },
      data: {},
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
    if (r.ok && r.root.type === 'Card' && r.root.child.type === 'Column' && r.root.child.children.kind === 'list') {
      expect(r.root.child.children.nodes[1]).toMatchObject({
        type: 'Button',
        label: { literal: 'Go' },
        action: { name: 'go now', context: [] },
      })
    }
  })

  test('button action context is appended', () => {
    const r = parseA2ui('{"Button":{"label":"OK","action":{"name":"done","context":[{"key":"id","value":{"literalString":"7"}}]}}}')
    expect(r.ok && r.root.type === 'Button' && actionText(r.root.action, '', () => undefined, 'OK')).toBe('done（id: 7）')
  })

  for (const [name, src, msg] of [
    ['bad JSON', '{"Card":', /bad JSON/],
    ['unknown type', '{"Carousel":{}}', /no components/],
    ['unknown component type in flat form', '{"components":[{"id":"a","component":{"Carousel":{}}}],"root":"a"}', /unsupported component type "Carousel"/],
    ['missing id', '{"components":[{"id":"a","component":{"Card":{"child":"zz"}}}],"root":"a"}', /unknown id "zz"/],
    ['cycle', '{"components":[{"id":"a","component":{"Card":{"child":"b"}}},{"id":"b","component":{"Card":{"child":"a"}}}],"root":"a"}', /cycle/],
    ['a value with neither path nor literal', '{"Text":{"text":{"path":""}}}', /must be a value/],
    ['a slider with no range', '{"Slider":{"minValue":5,"maxValue":5}}', /maxValue above minValue/],
    ['a template with no dataBinding', '{"components":[{"id":"a","component":{"List":{"children":{"template":{"componentId":"b"}}}}},{"id":"b","component":{"Text":{"text":"x"}}}],"root":"a"}', /dataBinding/],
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
  ['an unsupported component', 'look:\n```a2ui\n{"Carousel":{}}\n```'],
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

const block = (json: string) => `看这里：\n\n\`\`\`a2ui\n${json}\n\`\`\`\n`

const FORM = block(`[{"surfaceUpdate":{"components":[
 {"id":"card","component":{"Card":{"child":"col"}}},
 {"id":"col","component":{"Column":{"children":{"explicitList":["name","veg","spice","when","drinks","size","go"]}}}},
 {"id":"name","component":{"TextField":{"label":{"literalString":"姓名"},"text":{"path":"/name"}}}},
 {"id":"veg","component":{"CheckBox":{"label":{"literalString":"吃素"},"value":{"path":"/veg","literalBoolean":false}}}},
 {"id":"spice","component":{"MultipleChoice":{"selections":{"path":"/spice","literalArray":["mild"]},"maxAllowedSelections":1,
   "options":[{"label":{"literalString":"微辣"},"value":"mild"},{"label":{"literalString":"特辣"},"value":"hot"}]}}},
 {"id":"when","component":{"DateTimeInput":{"value":{"path":"/when"},"enableDate":true,"enableTime":true}}},
 {"id":"drinks","component":{"MultipleChoice":{"selections":{"path":"/drinks"},"maxAllowedSelections":2,
   "options":[{"label":{"literalString":"茶"},"value":"tea"},{"label":{"literalString":"咖啡"},"value":"coffee"},{"label":{"literalString":"果汁"},"value":"juice"}]}}},
 {"id":"size","component":{"Slider":{"value":{"path":"/people","literalNumber":2},"minValue":1,"maxValue":10}}},
 {"id":"gol","component":{"Text":{"text":{"literalString":"提交"}}}},
 {"id":"go","component":{"Button":{"child":"gol","primary":true,"action":{"name":"订位","context":[
   {"key":"姓名","value":{"path":"/name"}},{"key":"吃素","value":{"path":"/veg"}},{"key":"辣度","value":{"path":"/spice"}},
   {"key":"时间","value":{"path":"/when"}},{"key":"饮料","value":{"path":"/drinks"}},{"key":"人数","value":{"path":"/people"}}]}}}}
]}},{"beginRendering":{"root":"card"}}]`)

test('a form keeps what the person enters, and submit sends it', async ($, on) => {
  const filled: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...MSG, surface, props: props(FORM) })
    await ui.input({ key: 'b0:name', text: '小墨鱼' })
    await ui.press({ key: 'b0:veg' })
    expect(await ui.find({ type: 'Button', text: /☑ 吃素/ })).toBeDefined()
    await ui.select({ key: 'b0:spice', value: 'hot' })
    await ui.input({ key: 'b0:when', text: '2026-12-18 19:00' })
    await ui.press({ key: 'b0:drinks:tea' })
    await ui.press({ key: 'b0:drinks:coffee' })
    // Two at most: a third pick is ignored.
    await ui.press({ key: 'b0:drinks:juice' })
    await ui.press({ key: 'b0:size:up' })
    await ui.press({ key: 'b0:size:up' })
    await ui.press({ key: 'b0:go' })
    await ui.unmount()
  }

  expect(filled).toEqual(
    SURFACES.map(
      () => '订位（姓名: 小墨鱼，吃素: true，辣度: hot，时间: 2026-12-18 19:00，饮料: tea、coffee，人数: 4）',
    ),
  )
})

test('a template draws one row per entry of the data model', async ($, on) => {
  const filled: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })
  const LIST = block(`[{"dataModelUpdate":{"contents":[{"key":"items","valueMap":[
   {"key":"0","valueMap":[{"key":"name","valueString":"牛奶"},{"key":"qty","valueNumber":2}]},
   {"key":"1","valueMap":[{"key":"name","valueString":"鸡蛋"},{"key":"qty","valueNumber":12}]}]}]}},
  {"surfaceUpdate":{"components":[
   {"id":"card","component":{"Card":{"child":"list"}}},
   {"id":"list","component":{"List":{"children":{"template":{"componentId":"row","dataBinding":"/items"}}}}},
   {"id":"row","component":{"Row":{"children":{"explicitList":["n","q","b"]}}}},
   {"id":"n","component":{"Text":{"text":{"path":"name"}}}},
   {"id":"q","component":{"Text":{"text":{"path":"qty"}}}},
   {"id":"bl","component":{"Text":{"text":{"literalString":"买了"}}}},
   {"id":"b","component":{"Button":{"child":"bl","action":{"name":"买了","context":[{"key":"东西","value":{"path":"name"}}]}}}}
  ]}},{"beginRendering":{"root":"card"}}]`)

  const ui = await $.ui.mount({ ...MSG, surface: 'mobile', props: props(LIST) })
  expect(await ui.find({ type: 'Text', text: '牛奶' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '12' })).toBeDefined()
  expect(await ui.findAll({ type: 'Button' })).toHaveLength(2)
  await ui.press({ key: 'b0:b@/items/1' })
  await ui.unmount()
  expect(filled).toEqual(['买了（东西: 鸡蛋）'])
})

test('tabs switch and a modal opens and closes', async $ => {
  const TABS = block(`[{"surfaceUpdate":{"components":[
   {"id":"tabs","component":{"Tabs":{"tabItems":[
     {"title":{"literalString":"今天"},"child":"a"},{"title":{"literalString":"明天"},"child":"m"}]}}},
   {"id":"a","component":{"Text":{"text":{"literalString":"今天的内容"}}}},
   {"id":"m","component":{"Modal":{"entryPointChild":"mb","contentChild":"mc"}}},
   {"id":"mbl","component":{"Text":{"text":{"literalString":"详情"}}}},
   {"id":"mb","component":{"Button":{"child":"mbl","action":{"name":"open"}}}},
   {"id":"mc","component":{"Text":{"text":{"literalString":"明天的详情"}}}}
  ]}},{"beginRendering":{"root":"tabs"}}]`)

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...MSG, surface, props: props(TABS) })
    expect(await ui.find({ type: 'Text', text: '今天的内容' })).toBeDefined()
    await ui.press({ key: 'b0:tabs:tab1' })
    expect(await ui.find({ type: 'Text', text: '今天的内容' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: '明天的详情' })).toBeUndefined()
    await ui.press({ key: 'b0:m:open' })
    expect(await ui.find({ type: 'Text', text: '明天的详情' })).toBeDefined()
    await ui.press({ key: 'b0:m:close' })
    expect(await ui.find({ type: 'Text', text: '明天的详情' })).toBeUndefined()
    await ui.unmount()
  }
})

test('icons, dividers and media draw on every surface', async $ => {
  const MISC = block(`{"Column":{"children":[
   {"Row":{"children":[{"Icon":{"name":{"literalString":"star"}}},{"Text":{"text":"收藏"}}]}},
   {"Divider":{}},
   {"Video":{"url":{"literalString":"https://example.com/v.mp4"}}},
   {"AudioPlayer":{"url":{"literalString":"https://example.com/a.mp3"},"description":{"literalString":"播客"}}}
  ]}}`)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...MSG, surface, props: props(MISC) })
    expect(await ui.find({ type: 'Text', text: '★' })).toBeDefined()
    // A divider is one clipped row of rules: no bordered Box, which Desktop draws hollow.
    expect(await ui.find({ type: 'Text', text: /─+/ })).toBeDefined()
    expect(await ui.find({ type: 'Link', text: /视频/ })).toBeDefined()
    expect(await ui.find({ type: 'Link', text: /播客/ })).toBeDefined()
    await ui.unmount()
  }
})

test('a weighted child grows, and a lone button keeps its own width', () => {
  const r = parseA2ui(
    '{"components":[{"id":"r","component":{"Row":{"children":{"explicitList":["t","b"]}}}},' +
      '{"id":"t","weight":1,"component":{"Text":{"text":"写周报"}}},' +
      '{"id":"b","component":{"Button":{"label":"完成","action":{"name":"完成：写周报"}}}}],"root":"r"}',
  )
  expect(r.ok && r.root.type === 'Row' && r.root.children.kind === 'list' && r.root.children.nodes.map(n => n.weight)).toEqual([1, undefined])
})
