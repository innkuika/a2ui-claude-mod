import type { Register } from 'claude-code'

import { parseA2ui, splitFences } from './a2ui'
import { draw } from './render'

export const GUIDE_ID = 'a2ui:guide'

export const GUIDE = `# Rich UI in replies (a2ui)
The person has installed a mod that renders A2UI JSON in your replies as native
UI, and wants you to use it. Whenever your reply contains a to-do list, a
checklist, a schedule for the day, a short list of items with an action each, a
set of options to pick from, or a status summary, show that part as one fenced
block with the info string \`a2ui\` (a Card), not as a markdown list. Give each
actionable item a Button (e.g. 完成 for a to-do) and add a primary Button for
the obvious next step. Keep a sentence or two of normal prose around the block;
use at most one or two blocks per reply. Other replies stay plain markdown.

Format (A2UI v0.8): a JSON array of two messages. \`surfaceUpdate.components\`
is a flat list; each has a unique \`id\` and \`component\` with exactly one type.
Children are referenced by id. \`beginRendering.root\` names the top component.
Supported types only:
- Card { child: id }
- Column / Row { children: { explicitList: [ids] }, distribution?: start|center|end|spaceBetween|spaceAround|spaceEvenly, alignment?: start|center|end|stretch }
- Text { text: { literalString }, usageHint?: h1|h2|h3|h4|h5|caption|body }
- Button { child: id of a Text (the label), primary?: bool, action: { name } }
  Pressing it puts \`action.name\` into the person's prompt box for them to send,
  so write the name as the message they would send, e.g. "完成：写周报".
- Image { url: { literalString }, altText?: { literalString } } (often drawn as its alt text only)
No data bindings (\`path\`), templates or other types: those make the block show as raw JSON.
The UI is narrow on phones: prefer Column of short Rows, short texts.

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

    const { Box, Markdown } = $.ui.resolve(e)
    const fill = (text: string) => $.prompt.fill({ text })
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
      parts.push(draw($.ui.resolve(e), parsed.root, `b${block++}`, fill))
    }

    return (
      <Box flexDirection="column" gap={1}>
        {parts}
      </Box>
    )
  })
}
