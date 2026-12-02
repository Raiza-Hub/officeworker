"use client";

import { useEffect, useMemo } from "react";
import { useConvexAuth } from "convex/react";
import { usePaginatedQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@/convex/_generated/api";
import type { Doc } from "@/convex/_generated/dataModel";
import {
  defaultDocumentFilters,
  documentFiltersToQueryArgs,
  type DocumentFilters,
} from "@/components/documents/document-filters";

export const DOCUMENTS_PAGE_SIZE = 50;

type PaginationStatus = "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted";

type StableAgentFileSearch = {
  results: Doc<"agentFiles">[];
  status: PaginationStatus;
  loadMore: (numItems: number) => void;
  searchTerm: string;
};

const liveAgentSnapshots = new WeakMap<object, StableAgentFileSearch>();

/**
 * Adapted from useStablePaginatedQuery in get-convex/convex-helpers
 * (https://stack.convex.dev/help-my-app-is-overreacting): when the search
 * term changes, it keeps returning the previously loaded results until the
 * new first page has loaded, so the list does not flash empty mid-refetch.
 * The returned results are paired with the search term they were fetched for.
 * Runs over the agentFiles materialized list (agent-edited copies + browser
 * run outputs).
 */
export function useStableAgentFileSearch(
  searchTerm: string,
  filters: DocumentFilters = defaultDocumentFilters,
): StableAgentFileSearch {
  const { isAuthenticated } = useConvexAuth();
  const filterArgs = useMemo(() => documentFiltersToQueryArgs(filters), [filters]);
  const queryArgs = useMemo(
    () =>
      isAuthenticated
        ? {
            searchTerm,
            kind: filterArgs.kind,
            sizeBucket: filterArgs.sizeBucket,
            activityAfter: filterArgs.createdAfter,
          }
        : "skip",
    [isAuthenticated, searchTerm, filterArgs],
  );
  const result = usePaginatedQuery(api.agentFilesDb.searchList, queryArgs, {
    initialNumItems: DOCUMENTS_PAGE_SIZE,
  });
  const isLive =
    result.status !== "LoadingFirstPage" && result.status !== "LoadingMore";
  const live = useMemo<StableAgentFileSearch>(
    () => ({
      results: result.results,
      status: result.status,
      loadMore: result.loadMore,
      searchTerm,
    }),
    [result.results, result.status, result.loadMore, searchTerm],
  );
  const snapshotKey = useMemo(() => ({}), []);
  useEffect(() => {
    if (isLive) liveAgentSnapshots.set(snapshotKey, live);
  }, [isLive, live, snapshotKey]);
  return isLive ? live : (liveAgentSnapshots.get(snapshotKey) ?? live);
}
