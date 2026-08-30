# MEMORI — Accessibility Status

MEMORI does not currently ship a web application or accessibility fixtures.
`pnpm test:a11y` therefore fails truthfully with zero selected tests. No claim is
made that light/dark/high-contrast modes, keyboard navigation, WCAG contrast,
screen-reader behavior, responsive layouts, or reduced-motion/transparency
behavior are implemented.

The intended future acceptance work includes:

- semantic keyboard navigation, visible focus, and appropriate native/ARIA
  semantics;
- light, dark, high-contrast, reduced-transparency, and reduced-motion modes;
- empty, loading, success, validation, offline, unavailable-vault, rebuilding,
  timeout, and permission-denied states;
- nonempty axe, keyboard, screen-reader, and viewport evidence for the shipped
  primary routes.

This list is a requirement backlog, not product evidence.
