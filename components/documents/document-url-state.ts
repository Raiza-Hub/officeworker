"use client";

import { useQueryStates, parseAsString } from "nuqs";

export const documentSearchParams = {
  preview: parseAsString,
};

export function useDocumentUrlState() {
  const [params, setParams] = useQueryStates(documentSearchParams, {
    history: "replace",
  });

  return { params, setParams };
}
