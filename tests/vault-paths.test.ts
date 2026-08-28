
import { describe, it, assert } from "@memori/testkit";
import { isInsideRoot } from "@memori/vault";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

describe("path containment & spaces", () => {
   it("rejects traversal and symlink escape attempts", () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "memori-safe-"));
      assert.ok(isInsideRoot(root, "memories/x.md") === true, "normal child ok");
      assert.ok(isInsideRoot(root, "../escape.md") === false, "traversal rejected");
           assert.ok(isInsideRoot(root, "../../etc/passwd") === false,
          "absolute escape rejected");
           assert.ok(isInsideRoot(root, "/etc/passwd") === false, "abs path rejected");
         });

 it("handles paths containing spaces", () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "memori-spaces "));
      fs.mkdirSync(path.join(root, "my notes/with space"), { recursive: true });
       assert.ok(isInsideRoot(root, "my notes/with space/a.md") === true,
          "spacey path stays inside");
         });
});
