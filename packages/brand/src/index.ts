
// Central brand configuration (spec §1). Rename the product by changing these
// constants; no product-specific copy should live outside this module.

export const BRAND = {
   name: "MEMORI",
   shortDescription: "A local memory firewall for every AI assistant.",
   tagline: "Your context. Your rules. Every assistant.",
   taglineSub: "The assistant does not own your memory. You do.",
} as const;

export const BRAND_DEFAULT_PATH = "memori-vault" as const;

// Honest copy fragments (spec §21). Each states the local security boundary.
export const COPY = {
   assistantCanAccess: (n: number, scope = "scopes") =>
      `This assistant can access ${n} ${scope}.`,
   previewContext: "Preview the exact context before sharing.",
   proposalSaved: "Saved as a proposal. Nothing changed in your approved memory.",
   futureRevoked: "Future access revoked.",
   deletionDisclaimer:
      "This removes the item from MEMORI retrieval. It cannot erase copies already " +
       "stored by another application.",
   plaintextExport: "The selected export is plaintext.",
   ollamaUnavailable: "Ollama is unavailable. Search and memory controls still work.",
   vaultUnavailable: "Vault unavailable.",
} as const;

export type Brand = typeof BRAND;
