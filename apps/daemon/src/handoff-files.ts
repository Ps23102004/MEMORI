// Daemon compatibility surface. Strict filesystem parsing now lives in vault so
// backup and daemon consume one implementation rather than forming a cycle.
export {
  HandoffCapacityError,
  HandoffFileError,
  loadHandoffCapsules,
  loadOwnerHandoffCapsules,
  preflightHandoffPublicationCapacity,
  readOwnerHandoffHistory,
  type HandoffCapacityLimits,
  type OwnerHandoffCapsulesResult,
  type OwnerHandoffHistoryResult,
} from "@memori/vault";
