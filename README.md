# a2ui

Prototype mod: Claude can put A2UI JSON in a reply inside a ```` ```a2ui ```` fence,
and this mod draws it as native UI on every surface (terminal, desktop, VS Code, mobile).

- `hooks/a2ui.ts` — splits fences, parses A2UI v0.8 (flat `surfaceUpdate` + `beginRendering`,
  JSONL, or nested shorthand), checks ids/cycles/depth.
- `hooks/render.tsx` — Card → bordered Box, Column/Row → Box, Text → Text (usageHint → size/weight),
  Button → Button (press fills the prompt box with `action.name`), Image → Image for
  `data:image/png;base64,` URLs, otherwise its alt text.
- `hooks/register.tsx` — `ui.render` on `AssistantMessage`; `prompt.compose` adds the `a2ui:guide`
  section that teaches Claude the format. Any parse error, or a block still streaming, shows the
  reply as written.
- `demo/todo.md` — a "今日待办" sample reply.

## Install

In a Claude Code session running on your own computer (terminal, or a local session in the desktop app):

```
/plugin install a2ui --marketplace innkuika/a2ui-claude-mod
```

Answer `y` to add the marketplace, then pick a scope. Then ask Claude for something like
"给我看今日待办" and the reply's a2ui block draws as a card.

Note: rendering needs a surface attached to the session. Viewing a cloud session in the Claude
app (phone or computer) attaches none, so there the block shows as raw JSON.

## Develop

```
claude --plugin-dir .        # run with this folder loaded
claude plugin validate .
claude plugin test .         # 22 tests
```
