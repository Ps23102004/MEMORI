# ADR-0001: Zero-runtime-dependency core

## Status

Accepted.

## Context

The product must be useful and testable offline, with "no outbound request
required for startup, search, review, policy, handoff, backup, or export." The
spec additionally names a pnpm/TypeScript stack with many libraries.

## Decision

The deterministic core (`schema`, `policy`, `retrieval`, `context`, `vault`,
`audit`, `core`, `portable-memory`) has **zero runtime dependencies**, using only
Node built-ins (`node:crypto`, `node:fs`, `node:path`) and is executed via
`node --experimental-strip-types` (Node 22.23+). Tests use a tiny zero-dep runner.
`zod`, MCP SDK, Fastify, React, and Vite are introduced only at the I/O boundaries
(daemon, mcp, cli, web, and the P1 inference layer) where they add value.

## Consequences

- Offline-faithful and fully verifiable without network.
- Per-package `tsc --noEmit` and a repo-level `tsconfig.check.json` gate the type
  surface; `exactOptionalPropertyTypes` is intentionally relaxed (still `strict`)
  to reduce friction with optional DTO fields.
- The UI layer and daemon remain the integration surfaces for the spec's named
  libraries without coupling the deterministic core to them.
