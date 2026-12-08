import type { ElementTable, RenderElement } from 'claude-code'

import type { Alignment, Distribution, TextHint, UiNode } from './a2ui'

type Els = ElementTable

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

const DATA_PNG = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/

/**
 * Draws one normalized A2UI tree with the surface's own elements.
 * `scope` keeps Button keys unique across blocks of one reply.
 */
export function draw(
  els: Els,
  node: UiNode,
  scope: string,
  fill: (text: string) => unknown,
): RenderElement {
  const { Box, Text, Button, Image } = els
  const go = (n: UiNode): RenderElement => draw(els, n, scope, fill)

  switch (node.type) {
    case 'Card':
      return (
        <Box flexDirection="column" borderStyle="round" paddingX={1}>
          {go(node.child)}
        </Box>
      )
    case 'Column':
      return (
        <Box
          flexDirection="column"
          justifyContent={node.distribution && JUSTIFY[node.distribution]}
          alignItems={node.alignment && ALIGN[node.alignment]}
        >
          {node.children.map(go)}
        </Box>
      )
    case 'Row':
      return (
        <Box
          flexDirection="row"
          gap={1}
          justifyContent={node.distribution && JUSTIFY[node.distribution]}
          alignItems={ALIGN[node.alignment ?? 'center']}
        >
          {node.children.map(go)}
        </Box>
      )
    case 'Text':
      return <Text {...TEXT[node.hint]}>{node.text}</Text>
    case 'Button':
      return (
        <Button
          key={`${scope}:${node.id}`}
          label={node.label}
          variant={node.primary ? 'primary' : undefined}
          onPress={() => fill(node.action)}
        />
      )
    case 'Image': {
      // Only inline PNG bytes can be drawn: $.http.fetch hands back text, and
      // mobile/VS Code draw an Image's alt anyway. Anything else is its alt.
      const png = DATA_PNG.exec(node.url)?.[1]
      if (png !== undefined) {
        return (
          <Image source={{ png: png.replace(/\s/g, '') }} columns={32} rows={8} alt={node.alt} />
        )
      }
      return <Text dimColor>🖼 {node.alt}</Text>
    }
  }
}
