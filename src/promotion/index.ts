// v0.6 promotion: the status state machine and TTL/revalidation math. The v0.5 auto-promoter
// (runAutoPromotionCycle / demoteOnContradiction) was retired; tiering is decided by decideTier
// (authority.ts, Phase A3) and applied through transitionMemory.
// Since 0.6.0-rc.4 baseTtlDays / tierTtlDays / trustMultiplier are defined once in src/core/ttl.ts (the hook
// bundle's scorer reads them without the repository); authority.ts and revalidate.ts re-export them, so the
// barrel's names below are core's. addDays stays defined in both modules (pure, no shared dependency).
export {
  ACTIVATION_MIN_CONFIDENCE,
  ACTIVATION_MIN_EVIDENCE,
  FULL_ACTIVATION_MIN_EVIDENCE,
  FULL_DECISION_MARKER_EVIDENCE,
  KNOWLEDGE_TTL_DAYS,
  SILENT_WRITE_MIN_EVIDENCE,
  TASK_TTL_DAYS,
  decideTier,
  enforcementDefault,
  isReachableTrigger,
  tierTtlDays,
  typeDisabled,
  type DecideTierInput,
  type DecideTierMemory,
  type EnforcementDefaultInput,
  type TierDecision,
  type TierReason,
} from "./authority";
export {
  TRANSITION_EDGES,
  defaultStatusReason,
  findTransitionEdge,
  isActorBoundByAuthority,
  isAllowedTransition,
  transitionMemory,
  type TransitionContext,
  type TransitionEdge,
  type TransitionInput,
} from "./transitions";
export {
  CORRECTION_TTL_DAYS,
  FIRE_TTL_EXTENSION_DAYS,
  TASK_HORIZON_TTL_DAYS,
  TTL_BASE_DAYS,
  TTL_MAX_DAYS,
  baseTtlDays,
  computeRevalidation,
  extendTtlOnFire,
  revalidateMemory,
  trustMultiplier,
  ttlDays,
  type ExtendTtlOnFireOptions,
  type RevalidateOptions,
  type RevalidateResult,
  type RevalidateSkipReason,
  type RevalidationPlan,
} from "./revalidate";
// Proposals (Phase B1): open/support, human and auto decisions, auto-demotion evaluation, expiry.
export * from "./proposals";
// 0.6.0-rc.3 (design §2): replacement resolution — a supersede contest against a candidate / ttl_expired target.
export * from "./replacement";
// A′: the autonomy ladder (advise → soft_deny on a second session's reinforce) and remember-as-human helpers.
export * from "./escalation";
export * from "./remember";
