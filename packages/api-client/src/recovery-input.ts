import type {
  IsolatedRestoreCommitRequest,
  IsolatedRestoreOutcomeRequest,
  IsolatedRestorePreviewRequest,
  PortableCommitRequest,
  PortableStatusRequest,
} from "@memori/schema/src/wire.ts";

const DIGEST_RE = /^[0-9a-f]{64}$/;
const C0_DEL_RE = /[:<>"|?*\u0000-\u001f\u007f]/;

function invalid(): never {
  throw new Error("invalid_recovery_request");
}

function snapshotRequest(
  value: unknown,
  allowed: readonly string[],
  exact = true,
): Record<string, unknown> {
  try {
    if (
      typeof value !== "object" ||
      value === null ||
      Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    )
      return invalid();
    const keys = Reflect.ownKeys(value);
    if (exact && keys.length !== allowed.length) return invalid();
    const copied = Object.create(null) as Record<string, unknown>;
    for (const key of keys) {
      if (typeof key !== "string" || !allowed.includes(key)) return invalid();
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (
        descriptor === undefined ||
        !descriptor.enumerable ||
        !Object.hasOwn(descriptor, "value")
      )
        return invalid();
      copied[key] = descriptor.value;
    }
    if (exact && allowed.some((key) => !Object.hasOwn(copied, key)))
      return invalid();
    return copied;
  } catch {
    return invalid();
  }
}

function hasUnpairedSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) return true;
  }
  return false;
}

function utf8Within255(value: string): boolean {
  return value.length <= 255 && new TextEncoder().encode(value).length <= 255;
}

function isReservedDeviceStem(part: string): boolean {
  const deviceStem = part.toLowerCase();
  return (
    ["con", "prn", "aux", "nul", "clock$"].includes(deviceStem) ||
    /^(?:com|lpt)[1-9]$/.test(deviceStem)
  );
}

function assertKeys(value: unknown, keys: readonly string[]): void {
  const record = value as Record<string, unknown>;
  const actual = Object.keys(record);
  if (
    actual.length !== keys.length ||
    actual.some((key) => !keys.includes(key)) ||
    keys.some((key) => !Object.hasOwn(record, key))
  )
    invalid();
}

function stringField(value: unknown, key: string): string {
  const record = value as Record<string, unknown>;
  const candidate = record[key];
  if (!Object.hasOwn(record, key) || typeof candidate !== "string") invalid();
  return candidate;
}

function digestField(value: unknown, key: string): void {
  if (!DIGEST_RE.test(stringField(value, key))) invalid();
}

function boolField(value: unknown, key: string): void {
  const record = value as Record<string, unknown>;
  if (!Object.hasOwn(record, key) || record[key] !== true) invalid();
}

function validFilename(value: string, extension: ".mem" | ".mbak"): boolean {
  if (
    value.length === 0 ||
    !value.endsWith(extension) ||
    !utf8Within255(value) ||
    value.includes("/") ||
    value.includes("\\") ||
    C0_DEL_RE.test(value) ||
    hasUnpairedSurrogate(value)
  )
    return false;
  const stem = value.slice(0, -extension.length);
  return (
    stem.length > 0 &&
    !/[. ]$/.test(stem) &&
    stem !== "." &&
    stem !== ".." &&
    !isReservedDeviceStem(stem.split(".")[0] ?? "")
  );
}

function validDestinationName(value: string): boolean {
  return (
    value.length > 0 &&
    value !== "." &&
    value !== ".." &&
    utf8Within255(value) &&
    !value.includes("/") &&
    !value.includes("\\") &&
    !C0_DEL_RE.test(value) &&
    !hasUnpairedSurrogate(value) &&
    !/[. ]$/.test(value) &&
    !isReservedDeviceStem(value.split(".")[0] ?? "")
  );
}

function recoveryFileRequest(
  value: unknown,
  extension: ".mem" | ".mbak" = ".mem",
): { filename: string } {
  if (extension !== ".mem" && extension !== ".mbak") invalid();
  value = snapshotRequest(value, ["filename"]);
  const filename = stringField(value, "filename");
  if (!validFilename(filename, extension)) invalid();
  assertKeys(value, ["filename"]);
  return { filename };
}

function recoveryPortableCommit(value: unknown): PortableCommitRequest {
  value = snapshotRequest(value, [
    "filename",
    "planHash",
    "sourceHash",
    "destinationHash",
    "secretReviewApproved",
  ]);
  const filename = stringField(value, "filename");
  if (!validFilename(filename, ".mem")) invalid();
  digestField(value, "planHash");
  digestField(value, "sourceHash");
  digestField(value, "destinationHash");
  boolField(value, "secretReviewApproved");
  assertKeys(value, [
    "filename",
    "planHash",
    "sourceHash",
    "destinationHash",
    "secretReviewApproved",
  ]);
  return {
    filename,
    planHash: stringField(value, "planHash"),
    sourceHash: stringField(value, "sourceHash"),
    destinationHash: stringField(value, "destinationHash"),
    secretReviewApproved: true,
  };
}

function recoveryPortableStatus(value: unknown): PortableStatusRequest {
  value = snapshotRequest(
    value,
    ["operation", "planHash", "filename", "outputHash"],
    false,
  );
  const op = stringField(value, "operation");
  if (op === "import") {
    value = snapshotRequest(value, ["operation", "planHash"]);
    digestField(value, "planHash");
    return { operation: "import", planHash: stringField(value, "planHash") };
  }
  if (op !== "export") invalid();
  const filename = stringField(value, "filename");
  if (!validFilename(filename, ".mem")) invalid();
  digestField(value, "planHash");
  digestField(value, "outputHash");
  assertKeys(value, ["operation", "filename", "planHash", "outputHash"]);
  return {
    operation: "export",
    filename,
    planHash: stringField(value, "planHash"),
    outputHash: stringField(value, "outputHash"),
  };
}

function recoveryRestorePreview(value: unknown): IsolatedRestorePreviewRequest {
  value = snapshotRequest(value, ["filename", "destinationName"]);
  const filename = stringField(value, "filename");
  const destinationName = stringField(value, "destinationName");
  if (
    !validFilename(filename, ".mbak") ||
    !validDestinationName(destinationName)
  )
    invalid();
  assertKeys(value, ["filename", "destinationName"]);
  return { filename, destinationName };
}

function recoveryRestoreCommit(value: unknown): IsolatedRestoreCommitRequest {
  value = snapshotRequest(value, [
    "filename",
    "destinationName",
    "planHash",
    "backupHash",
    "destinationHash",
    "plaintextReviewApproved",
  ]);
  const filename = stringField(value, "filename");
  const destinationName = stringField(value, "destinationName");
  if (
    !validFilename(filename, ".mbak") ||
    !validDestinationName(destinationName)
  )
    invalid();
  digestField(value, "planHash");
  digestField(value, "backupHash");
  digestField(value, "destinationHash");
  boolField(value, "plaintextReviewApproved");
  assertKeys(value, [
    "filename",
    "destinationName",
    "planHash",
    "backupHash",
    "destinationHash",
    "plaintextReviewApproved",
  ]);
  return {
    filename,
    destinationName,
    planHash: stringField(value, "planHash"),
    backupHash: stringField(value, "backupHash"),
    destinationHash: stringField(value, "destinationHash"),
    plaintextReviewApproved: true,
  };
}

function recoveryRestoreOutcome(value: unknown): IsolatedRestoreOutcomeRequest {
  value = snapshotRequest(value, ["destinationName", "planHash", "backupHash"]);
  const destinationName = stringField(value, "destinationName");
  if (!validDestinationName(destinationName)) invalid();
  digestField(value, "planHash");
  digestField(value, "backupHash");
  assertKeys(value, ["destinationName", "planHash", "backupHash"]);
  return {
    destinationName,
    planHash: stringField(value, "planHash"),
    backupHash: stringField(value, "backupHash"),
  };
}

function recoveryEmptyRequest(value: unknown): Record<string, never> {
  value = snapshotRequest(value, []);
  assertKeys(value, []);
  return {} as Record<string, never>;
}

export {
  recoveryEmptyRequest,
  recoveryFileRequest,
  recoveryPortableCommit,
  recoveryPortableStatus,
  recoveryRestoreCommit,
  recoveryRestoreOutcome,
  recoveryRestorePreview,
};
