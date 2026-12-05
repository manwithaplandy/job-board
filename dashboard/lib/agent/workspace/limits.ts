// The workspace limits (spec S6.4), one definition for the tools, the store and the pane.
export const WORKSPACE_LIMITS = {
  tabs: 10,
  elementsPerTab: 6,
  opsPerCall: 12,
  editsPerRun: 3,
  codeEditsPerOp: 8,
  metricSpecs: 30,
  labelMax: 40,
} as const;

/** A tab or element id: lowercase letters, digits and hyphens, 1 to 40 characters. */
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * A view element's title, in characters. At least each surface variant's own title limit
 * (V1, V2 and V3 are 80 today; a test keeps this from falling behind), kept here so the
 * client-importable workspace schema needs none of those server-reaching modules.
 */
export const VIEW_TITLE_MAX = 80;
