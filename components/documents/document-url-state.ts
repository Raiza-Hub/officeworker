"use client";

import { useQueryStates, parseAsString, parseAsStringEnum } from "nuqs";
import { useMemo } from "react";
import {
  createdAfterFor,
  type DocumentDateRange,
  type DocumentFilters,
  type DocumentKind,
  type DocumentSizeBucket,
} from "@/components/documents/document-filters";

export const documentSearchParams = {
  q: parseAsString.withDefault(""),
  kind: parseAsStringEnum<DocumentKind>([
    "all",
    "pdf",
    "word",
    "spreadsheet",
    "slide",
    "image",
    "other",
  ]).withDefault("all"),
  size: parseAsStringEnum<DocumentSizeBucket>([
    "all",
    "small",
    "medium",
    "large",
  ]).withDefault("all"),
  date: parseAsStringEnum<DocumentDateRange>([
    "all",
    "today",
    "week",
    "month",
  ]).withDefault("all"),
};

export function useDocumentUrlState() {
  const [params, setParams] = useQueryStates(documentSearchParams, {
    history: "replace",
  });

  const filters = useMemo<DocumentFilters>(
    () => ({
      kind: params.kind,
      size: params.size,
      date: params.date,
      createdAfter: createdAfterFor(params.date),
    }),
    [params.kind, params.size, params.date],
  );

  return { params, setParams, filters };
}
