import { assert, describe, it } from "@memori/testkit";
import { recoveryFileRequest } from "../packages/api-client/src/recovery-input.ts";

function assertInvalid(input: unknown, extension: ".mem" | ".mbak" = ".mem") {
  let error: unknown;
  try {
    recoveryFileRequest(input, extension);
  } catch (caught) {
    error = caught;
  }
  assert.ok(error instanceof Error, "expected invalid recovery request");
  assert.eq(
    error instanceof Error ? error.message : "",
    "invalid_recovery_request",
  );
}

describe(
  "recovery input snapshots hostile request objects",
  () => {
    it("rejects accessors, symbols, and hostile proxies", () => {
      const accessor = {};
      Object.defineProperty(accessor, "filename", {
        enumerable: true,
        get() {
          throw new Error("getter must not run");
        },
      });
      assertInvalid(accessor);
      assertInvalid({ filename: "export.mem", [Symbol("extra")]: true });

      const { proxy, revoke } = Proxy.revocable({ filename: "export.mem" }, {});
      revoke();
      assertInvalid(proxy);
      assertInvalid(
        new Proxy(
          { filename: "export.mem" },
          {
            ownKeys: () => {
              throw new Error("ownKeys must not run past validation");
            },
          },
        ),
      );
    });

    it("copies data descriptors and rejects invalid runtime extensions", () => {
      const request = new Proxy(
        { filename: "export.mem" },
        {
          get: () => {
            throw new Error("get must not run");
          },
        },
      );
      assert.eq(recoveryFileRequest(request), { filename: "export.mem" });
      assertInvalid({ filename: "export.mem" }, ".zip" as ".mem");
    });
  },
  ["unit", "security"],
);
