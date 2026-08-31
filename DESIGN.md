# MEMORI Design Direction

## Signal Patchbay

MEMORI presents one visible, local route: **browser → daemon → vault**. The approved expression is **Meter Bridge, option 2**, seed `8566ec1a`, grounded in `.impeccable/mocks/meter-bridge.png`, `.impeccable/mocks/meter-bridge.json`, and `apps/web/.impeccable/surfaces/apps-web.md`. Do not turn the product into a generic card grid.

The field is mineral and aluminum; the dominant instrument is graphite; cobalt marks verified signal; restrained amber marks warnings. Use flat dividers and ports. Smoked treatment belongs only on the instrument. Avoid gradients, decorative glass, cyberpunk styling, cream editorial styling, and fake telemetry.

Use Avenir Next, Avenir, or Segoe UI. Hierarchy is compact and bold. Reserve monospace for exact technical values.

## Composition and behavior

The first viewport has a low rail, a dominant meter bridge, and the real health ledger with its first row visible at both 1440×900 and 1280×800. The route illuminates only as far as the system has verified. On mobile, the route becomes vertical connectors while preserving the same state semantics.

Support light, dark, and high-contrast tokens. Reduced transparency removes elevation shadows without weakening hierarchy; reduced motion removes nonessential animation while keeping status changes legible.

Use semantic landmarks, a skip link, live status announcements, visible focus, and targets of at least 44px. No overflow is permitted at 1440×900, 1280×800, 390×844, or 360×800.

## Truth boundary

The interface may issue only the exact, bounded, credential-free `GET /health`. It must not send credentials or cookies, rely on CSRF, mutate owner state, or invent data. Owner controls remain visibly locked.

Model these states distinctly: loading, available, degraded health, vault unavailable, unreachable or Origin failure, timeout, HTTP failure, too large, malformed, invalid, and cancelled. Native Fetch rejects `redirect: "error"` before following but intentionally does not reveal whether the opaque failure was a redirect, network failure, or Origin denial, so the interface keeps that case inside the honest combined no-response state. UI labels, route illumination, and ledger values must never imply verification beyond the response actually received.

## Extension rules

- Extend the route metaphor before introducing a new container pattern.
- Reuse existing signal, warning, surface, type, contrast, transparency, and motion tokens.
- Add telemetry only when it comes from a bounded real source and has explicit loading, error, and cancellation behavior.
- Keep the bridge dominant and the ledger immediately inspectable in the first viewport.
- Validate every new state across the four target viewports and supported accessibility modes.
- Preserve the health boundary and locked owner controls unless the product contract is explicitly changed.

Approved reference: `.impeccable/mocks/meter-bridge.png`. Final evidence: `docs/screenshots/web-f0/*.jpg`. The finish reviewer returned **PASS** after one correction round.

`unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, and DESIGN.md`
