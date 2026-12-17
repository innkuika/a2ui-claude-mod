// The a2ui mod's $.state contract.

/** One stored value: an edit of the data model, or a block's UI state. */
export type ViewValue = string | number | boolean | string[]

/**
 * What one drawn reply holds, by key: `d:<block>:<path>` for the person's
 * edits of a block's data model, `u:<element key>` for its open tab or modal.
 */
export type ViewState = Readonly<Record<string, ViewValue>>

declare module 'claude-code' {
  interface PluginState {
    a2ui: { view: StateFamily<ViewState> }
  }
}
