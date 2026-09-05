/**
 * Pure browser-safe handoff mutation validators and response parsers.
 *
 * Enforces the closed shapes, dual version/hash guards, and identity matching
 * for owner handoff creation, revision, approval, and mutation status without
 * any Node runtime dependency.
 */

export {
  validateBrowserOwnerHandoffDraft,
  validateBrowserOwnerHandoffCreateRequest,
  validateBrowserOwnerHandoffMutateRequest,
  parseBrowserOwnerHandoffMutationResult,
  parseBrowserOwnerHandoffMutationStatusResult,
  type BrowserOwnerHandoffDraft,
  type BrowserOwnerHandoffCreateRequest,
  type BrowserOwnerHandoffReviseRequest,
  type BrowserOwnerHandoffApproveRequest,
  type BrowserOwnerHandoffMutateRequest,
  type BrowserOwnerHandoffMutationResult,
  type BrowserOwnerHandoffMutationStatusResult,
  type BrowserOwnerHandoffOperation,
} from "./browser-owner.ts";
