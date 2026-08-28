
// Typed local daemon client (spec §18). P0 seam; the real fetch client arrives
// with the daemon. No outbound non-loopback calls by default.
export interface DaemonClient {
   base: string;
   health(): Promise<unknown>;
}
export interface RequestOptions { loopbackOnly?: boolean; }
