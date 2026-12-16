// TYPE-ONLY EXTRACT of vern's packages/engine, for the Guide code that was copied out of vern.
// Real files: search/run-line.ts (guide-run uses queryOfRunLine), types.ts, config/types.ts, config/vernacular.ts, internal/util.ts, keyboard/types.ts, roots/types.ts.
// This is the PanGloss seam (see PORTING.md): the FWMD extension has no PanGloss, so these types are what the Guide
// code still expects from it. Replace, do not grow.
export * from "./types.ts";
export * from "./search-stub.ts";
export * from "./search/run-line.ts";
