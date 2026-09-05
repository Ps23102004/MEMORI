import { assert, describe, it } from "@memori/testkit";
import {
  recoveryFileRequest,
  recoveryRestorePreview,
} from "../packages/api-client/src/recovery-input.ts";

function expectInvalid(input: unknown, ext?: ".mem" | ".mbak") {
  try {
    if (ext) recoveryFileRequest({ filename: input }, ext);
    else recoveryRestorePreview(input);
  } catch (e) {
    assert.ok(e instanceof Error, "expected an Error instance");
    assert.eq((e as Error).message, "invalid_recovery_request");
    return;
  }
  throw new Error("Expected invalid_recovery_request but input was accepted");
}

describe(
  "recovery request leaf byte boundaries",
  () => {
    it("tests 255 ASCII boundary for .mem/.mbak acceptance and rejection", () => {
      for (const extension of [".mem", ".mbak"] as const) {
        const stem255 = "a".repeat(255 - extension.length);
        const filename = stem255 + extension;
        assert.eq(recoveryFileRequest({ filename }, extension), { filename });
        expectInvalid(stem255 + "x" + extension, extension);
      }

      const unicodeSafe = "résumé Ω.mem";
      assert.eq(recoveryFileRequest({ filename: unicodeSafe }, ".mem"), {
        filename: unicodeSafe,
      });
    });

    it("tests astral UTF-8 exact 255 byte boundary", () => {
      const safeStr = "🙂".repeat(62) + "aaa.mem";
      assert.eq(recoveryFileRequest({ filename: safeStr }, ".mem"), {
        filename: safeStr,
      });

      expectInvalid("🙂".repeat(62) + "aaaa.mem", ".mem");

      const destSafe = "🙂".repeat(63) + "aaa";
      const input = { filename: "safe.mbak", destinationName: destSafe };
      assert.eq(recoveryRestorePreview(input), input);

      expectInvalid({
        filename: "safe.mbak",
        destinationName: "🙂".repeat(63) + "aaaa",
      });
    });

    it("tests rejection of invalid leaf names and device names", () => {
      const names = [
        "CON.mem",
        "Lpt9.mbak",
        "aux.notes.mem",
        "clock$.mem",
        "a..mem",
        "a .mem",
        "../secret.mem",
        "folder\\leaf.mem",
        "bad\u0000.mem",
        "bad\u007f.mem",
        "\uD800.mem",
        "name.MEM",
      ];

      for (const n of names) {
        const ext: ".mem" | ".mbak" = n.endsWith(".mbak") ? ".mbak" : ".mem";
        expectInvalid(n, ext);
      }
    });

    it("tests copied object freshness and mutation isolation", () => {
      const input = {
        filename: "safe.mbak",
        destinationName: "restored vault Ω",
      };
      const res = recoveryRestorePreview(input);

      assert.ok(res !== input);

      const origLeaf = res.filename;
      input.filename = "mutated.mbak";

      assert.eq(res.filename, origLeaf);
    });
  },
  ["unit", "security"],
);
