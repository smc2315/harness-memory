/**
 * Remember-as-human helpers (A′). The module moved to src/core/remember.ts in 0.6.0-rc.4 so the SessionStart hook can
 * render the remember notice without a src/promotion module in the hook bundle's graph; this file keeps the
 * promotion-layer path (and the `harness-memory` barrel's exports) unchanged.
 */

export * from "../core/remember";
