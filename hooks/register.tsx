import { atom, memberOf, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import { actionText, parseA2ui, splitFences } from './a2ui'
import { draw, editKey, reader, uiKey } from './render'
import type { View } from './render'
import type { ViewState } from '../types'

export const GUIDE_ID = 'a2ui:guide'

export const GUIDE = `# Rich UI in replies (a2ui)
The person has installed a mod that renders A2UI JSON in your replies as native
UI, and wants you to use it. Whenever your reply contains a to-do list, a
checklist, a schedule for the day, a short list of items with an action each, a
set of options to pick from, a small form to fill in, or a status summary, show
that part as one fenced block with the info string \`a2ui\` (a Card), not as a
markdown list. Give each actionable item a Button (e.g. 完成 for a to-do) and add
a primary Button for the obvious next step. Keep a sentence or two of normal
prose around the block; use at most one or two blocks per reply. Other replies
stay plain markdown.

Format (A2UI v0.8): a JSON array of messages. \`surfaceUpdate.components\` is a
flat list; each has a unique \`id\` and \`component\` with exactly one type.
Children are referenced by id. \`beginRendering.root\` names the top component.
An optional \`dataModelUpdate\` { contents: [{ key, valueString | valueNumber |
valueBoolean | valueMap: [...] }] } seeds the data model.
A value is { literalString | literalNumber | literalBoolean | literalArray },
or { path: "/a/b" } to read the data model (inputs write there), or both (the
literal is the initial value).
Types:
- Card { child }
- Any component may carry \`weight\` beside its id ({"id":"t","weight":1,"component":…}): in a Row it takes that share of the spare room. For a list row, give the text weight 1 so its Button sits at the right edge.
- Column / Row { children: { explicitList: [ids] } or { template: { componentId, dataBinding: "/items" } }, distribution?: start|center|end|spaceBetween|spaceAround|spaceEvenly, alignment?: start|center|end|stretch }
  A template draws componentId once per entry of the list at dataBinding; paths without a leading / inside it are relative to the entry.
- List { children, direction?: vertical|horizontal, alignment? }
- Text { text, usageHint?: h1|h2|h3|h4|h5|caption|body }
- Icon { name } (check, close, add, delete, edit, star, favorite, home, search, settings, mail, phone, calendarToday, locationOn, shoppingCart, warning, info, …)
- Image { url, altText? } (only data:image/png;base64 draws; otherwise its alt text)
- Video { url } / AudioPlayer { url, description? } (drawn as a link)
- Divider { axis?: horizontal|vertical } (between sections only; never between the rows of a list, whose spacing already separates them)
- Button { child: id of a Text (the label), primary?: bool, action: { name, context?: [{ key, value }] } }
  Pressing it puts \`action.name\` into the person's prompt box for them to send,
  so write the name as the message they would send, e.g. "完成：写周报". Context
  values are read when pressed and appended, so a form's submit Button lists
  each field as { key: "姓名", value: { path: "/name" } }.
- Tabs { tabItems: [{ title, child }] }
- Modal { entryPointChild, contentChild } (a toggle that opens the content inline)
- CheckBox { label, value: { path, literalBoolean } }
- TextField { label, text: { path }, textFieldType?: shortText|longText|number|date|obscured, validationRegexp? }
- DateTimeInput { value: { path }, enableDate?, enableTime? }
- MultipleChoice { selections: { path, literalArray }, options: [{ label, value }], maxAllowedSelections? } (1 draws a picker)
- Slider { value: { path, literalNumber }, minValue, maxValue }
Inputs only keep what the person enters on screen: add a Button whose context
reads their paths, so the answer reaches you. Other types make the block show as
raw JSON. The UI is narrow on phones: prefer Column of short Rows, short texts.

Example:
\`\`\`a2ui
[{"surfaceUpdate":{"components":[
 {"id":"card","component":{"Card":{"child":"col"}}},
 {"id":"col","component":{"Column":{"children":{"explicitList":["t","r1"]}}}},
 {"id":"t","component":{"Text":{"text":{"literalString":"Pick one"},"usageHint":"h3"}}},
 {"id":"r1","component":{"Row":{"children":{"explicitList":["b1","b2"]}}}},
 {"id":"b1l","component":{"Text":{"text":{"literalString":"Yes"}}}},
 {"id":"b1","component":{"Button":{"child":"b1l","primary":true,"action":{"name":"Yes, go ahead"}}}},
 {"id":"b2l","component":{"Text":{"text":{"literalString":"No"}}}},
 {"id":"b2","component":{"Button":{"child":"b2l","action":{"name":"No, stop"}}}}
]}},{"beginRendering":{"root":"card"}}]
\`\`\``

/** What each drawn reply's person entered: one member per drawing. */
const views = atom({ plugin: 'a2ui', key: 'view' } as const, {} as ViewState)

export const register: Register = on => {
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    const sections = composed.sections.filter(s => s.id !== GUIDE_ID)
    return {
      ...composed,
      sections: [...sections, { id: GUIDE_ID, text: GUIDE, scope: 'session' as const }],
    }
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    // Summaries are not the model's text; leave them alone.
    if (e.props.isSummary) return next(e)

    const split = splitFences(e.props.text)
    // No block, or one still streaming: the engine draws the text as is.
    if (!split.hasA2ui || split.isOpen) return next(e)

    const els = $.ui.resolve(e)
    const { Box, Markdown } = els
    const member = memberOf(views, e)
    const state = await read($, member)
    const parts = []
    let block = 0
    for (const seg of split.segments) {
      if (seg.kind === 'markdown') {
        parts.push(<Markdown text={seg.text} />)
        continue
      }
      const parsed = parseA2ui(seg.source)
      if (!parsed.ok) {
        // Any block that does not parse: show the whole reply as written.
        void $.ui.log(`a2ui: shown as text (${parsed.error})`, { to: 'debug' })
        return next(e)
      }
      const scope = `b${block++}`
      const { data } = parsed
      const view: View = {
        scope,
        surface: e.surface,
        get: reader(data, state, scope),
        ui: key => state[uiKey(key)],
        setUi: (key, value) => update($, member, s => ({ ...s, [uiKey(key)]: value })),
        edit: (path, fn) =>
          update($, member, s => ({ ...s, [editKey(scope, path)]: fn(reader(data, s, scope)(path)) })),
        press: async (action, base, label) => {
          // Read the edits as they stand now, not as they were drawn.
          const now = await read($, member)
          await $.prompt.fill({ text: actionText(action, base, reader(data, now, scope), label) })
        },
      }
      parts.push(draw(els, parsed.root, view))
    }

    return (
      <Box flexDirection="column" gap="sm">
        {parts}
      </Box>
    )
  })
}
