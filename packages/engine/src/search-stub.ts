// Not a copy: stands in for the engine's search types, which pull in half of the engine.
// `SearchAnswer`, `SearchCounts` and `Occurrence` are verbatim (engine/src/types.ts, search/search.ts, search/occurrences.ts);
// `WorkspaceOutcome` is opaque here (the real one is engine/src/search/workspace.ts:33).
import type { SearchAnswer } from "./types.ts";

export type SearchCounts = Record<SearchAnswer, number>;

/** Where a wordform sits in a file. Line and column are 0-based UTF-16 positions; start and end are raw offsets. */
export interface Occurrence {
  path: string;
  line: number;
  column: number;
  start: number;
  end: number;
}

export interface WorkspaceOutcome {
  [key: string]: unknown;
}
