// Typed loopback daemon client (spec §18). The web UI and the MCP stdio bridge
// depend on THIS, never on daemon files directly. Loopback-enforced.
export * from "./contract.ts";
export * from "./client.ts";
