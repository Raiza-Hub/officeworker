export function previewCacheSuffix(storageKey: string, download = false) {
  return `${download ? "dl" : "view"}:${storageKey}`;
}

export function redisPreviewCacheKeys(storageKey: string) {
  return [
    `preview:${previewCacheSuffix(storageKey)}`,
    `preview:${previewCacheSuffix(storageKey, true)}`,
  ];
}
