
// Minimal zero-dependency test harness. Tests run with Node type stripping.
type Cb = () => void | Promise<void>;
type Tag = "unit" | "integration" | "security" | "e2e" | "a11y";

interface Spec { name: string; body: Cb; tags: Tag[]; }
const specs: Spec[] = [];
let currentTags: Tag[] = ["unit"];

export function describe(name: string, fn: Cb, tags: Tag[] = ["unit"]) {
   const prev = currentTags;
   currentTags = tags;
   fn();
   currentTags = prev;
    }
export function it(name: string, body: Cb, tags?: Tag[]) {
   specs.push({ name, body, tags: tags ?? currentTags });
    }
export const assert = {
   ok(c: boolean, m = "assertion failed") { if (!c) throw new Error(m); },
   eq(a: unknown, b: unknown, m = "") {
      if (JSON.stringify(a) !== JSON.stringify(b))
        throw new Error(`${m || "not eq"} got=${JSON.stringify(a)} want=${JSON.stringify(b)}`);
      },
   throws(fn: Cb, m = "expected throw") {
      let threw = false;
      try { fn(); } catch { threw = true; }
      if (!threw) throw new Error(m);
      },
   async rejects(fn: Cb, m = "expected rejection"): Promise<void> {
      let threw = false;
      try {
         await fn();
        } catch (e) {
         threw = true;
         void e;
        }
      if (!threw) throw new Error(m);
       },
    };

export async function runAll(filter?: Tag): Promise<number> {
   let passed = 0;
   const results: {name: string; ok: boolean; err?: string}[] = [];
   for (const s of specs) {
      if (filter && !s.tags.includes(filter)) continue;
      try {
         await s.body();
         passed++;
         results.push({ name: s.name, ok: true });
         process.stdout.write(`  ok   ${s.name}\n`);
         } catch (e) {
         const err = e instanceof Error ? e.message : String(e);
         results.push({ name: s.name, ok: false, err });
         process.stdout.write(`  FAIL ${s.name} — ${err}\n`);
         }
      }
   const total = results.length;
   process.stdout.write(`\n[ran ${passed}/${total} in filter=${filter ?? "all"}]\n`);
   return passed === total ? 0 : 1;
}
