"use client";

import { Dialog } from "@base-ui/react/dialog";
import { usePaginatedQuery, useQuery } from "convex-helpers/react/cache/hooks";
import { useConvexAuth } from "convex/react";
import { useRouter } from "next/navigation";
import { Image as ImageIcon, LoaderCircle, MessageCircle, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { DocumentFileIcon } from "@/components/documents/document-file-icon";
import { Command as CommandMenu, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { api } from "@/convex/_generated/api";
import type { Doc } from "@/convex/_generated/dataModel";
import { cn } from "cn";

type SearchFilter = "all" | "chats" | "documents";
const filters: { id: SearchFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "chats", label: "Chats" },
  { id: "documents", label: "Documents" },
];

const CHAT_TITLE_WIDTHS = ["w-44", "w-56", "w-36"];
const CHAT_SNIPPET_WIDTHS = ["w-64", "w-48", "w-52"];
const FILE_NAME_WIDTHS = ["w-48", "w-36", "w-52"];

function SearchSkeletonGroup({
  heading,
  rows,
  variant,
}: {
  heading: string;
  rows: number;
  variant: "chat" | "file";
}) {
  return (
    <CommandGroup heading={heading}>
      <div aria-hidden="true">
        {Array.from({ length: rows }, (_, index) => (
          <div
            key={index}
            className={cn(
              "flex items-center gap-2 rounded-lg px-2 py-2",
              variant === "chat" ? "min-h-14" : "min-h-12",
            )}
          >
            <span className="size-8 shrink-0 animate-pulse rounded-lg bg-border-muted" />
            <span className="min-w-0 flex-1">
              <span
                className={cn(
                  "block h-3.5 animate-pulse rounded bg-border-muted",
                  variant === "chat"
                    ? CHAT_TITLE_WIDTHS[index % CHAT_TITLE_WIDTHS.length]
                    : FILE_NAME_WIDTHS[index % FILE_NAME_WIDTHS.length],
                )}
              />
              {variant === "chat" ? (
                <span
                  className={cn(
                    "mt-1.5 block h-3 animate-pulse rounded bg-border-muted",
                    CHAT_SNIPPET_WIDTHS[index % CHAT_SNIPPET_WIDTHS.length],
                  )}
                />
              ) : null}
            </span>
            <span
              className={cn(
                "h-3 shrink-0 animate-pulse rounded bg-border-muted",
                variant === "chat" ? "w-12" : "w-20",
              )}
            />
          </div>
        ))}
      </div>
    </CommandGroup>
  );
}

function formatDate(timestamp: number) {
  const date = new Date(timestamp);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
}

function fileLabel(file: Doc<"agentFiles">) {
  if (file.kind === "image") return "Image";
  if (file.kind === "pdf") return "PDF";
  if (file.kind === "word") return "Document";
  if (file.kind === "spreadsheet") return "Spreadsheet";
  if (file.kind === "slide") return "Presentation";
  return "File";
}

const SEARCH_PAGE_SIZE = 20;
const ALL_SECTION_LIMIT = 10;

export function GlobalSearchDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { isAuthenticated } = useConvexAuth();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<SearchFilter>("all");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [open, query]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setQuery("");
      setDebouncedQuery("");
      setFilter("all");
    }
    onOpenChange(nextOpen);
  };

  const isAllTab = open && isAuthenticated && filter === "all";
  const isChatsTab = open && isAuthenticated && filter === "chats";
  const isDocumentsTab = open && isAuthenticated && filter === "documents";

  const allChatResults = useQuery(
    api.chat.searchThreads,
    isAllTab ? { searchTerm: debouncedQuery } : "skip",
  );
  const allFileArgs = useMemo(
    () => (isAllTab ? { searchTerm: debouncedQuery } : "skip"),
    [isAllTab, debouncedQuery],
  );
  const allFiles = usePaginatedQuery(api.agentFilesDb.searchList, allFileArgs, {
    initialNumItems: ALL_SECTION_LIMIT,
  });

  const paginatedChatArgs = useMemo(
    () => (isChatsTab ? { searchTerm: debouncedQuery } : "skip"),
    [isChatsTab, debouncedQuery],
  );
  const paginatedChats = usePaginatedQuery(
    api.chat.searchThreadsPaginated,
    paginatedChatArgs,
    { initialNumItems: SEARCH_PAGE_SIZE },
  );

  const paginatedDocumentArgs = useMemo(
    () => (isDocumentsTab ? { searchTerm: debouncedQuery, excludeKind: "image" } : "skip"),
    [isDocumentsTab, debouncedQuery],
  );
  const paginatedDocuments = usePaginatedQuery(
    api.agentFilesDb.searchList,
    paginatedDocumentArgs,
    { initialNumItems: SEARCH_PAGE_SIZE },
  );

  const activePagination =
    filter === "chats" ? paginatedChats : filter === "documents" ? paginatedDocuments : null;
  const canLoadMore = activePagination?.status === "CanLoadMore";
  const isLoadingMore = activePagination?.status === "LoadingMore";
  const loadMore = activePagination?.loadMore;

  useEffect(() => {
    const sentinel = sentinelRef.current;
    const root = listRef.current;
    if (!sentinel || !root || !canLoadMore || !loadMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadMore(SEARCH_PAGE_SIZE);
        }
      },
      { root, rootMargin: "80px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [canLoadMore, loadMore]);

  const chatItems = useMemo(() => {
    if (filter === "all") return (allChatResults ?? []).slice(0, ALL_SECTION_LIMIT);
    if (filter === "chats") return paginatedChats.results;
    return [];
  }, [filter, allChatResults, paginatedChats.results]);

  const fileResults = useMemo(() => {
    if (filter === "all") return allFiles.results.slice(0, ALL_SECTION_LIMIT);
    if (filter === "documents") return paginatedDocuments.results;
    return [];
  }, [filter, allFiles.results, paginatedDocuments.results]);

  const isChatsLoading =
    (isAllTab && allChatResults === undefined) ||
    (isChatsTab && paginatedChats.status === "LoadingFirstPage");
  const isFilesLoading =
    (isAllTab && allFiles.status === "LoadingFirstPage") ||
    (isDocumentsTab && paginatedDocuments.status === "LoadingFirstPage");
  const isLoading = isChatsLoading || isFilesLoading;

  const openChat = (threadId: string) => {
    handleOpenChange(false);
    router.push(`/agent/${encodeURIComponent(threadId)}`);
  };
  const openFile = (key: string) => {
    handleOpenChange(false);
    router.push(`/documents?preview=${encodeURIComponent(key)}`);
  };

  const hasResults = chatItems.length > 0 || fileResults.length > 0;

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
        <Dialog.Viewport className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto px-4 pt-[12vh] pb-8">
          <Dialog.Popup className="w-full max-w-[620px] overflow-hidden rounded-xl border border-border/80 bg-popover text-popover-foreground shadow-[0_24px_80px_rgba(0,0,0,0.22)] outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
            <Dialog.Title className="sr-only">Search your workspace</Dialog.Title>
            <Dialog.Description className="sr-only">Search chats, messages, documents, and images.</Dialog.Description>
            <CommandMenu shouldFilter={false} className="bg-transparent" loop>
              <div className="flex h-14 items-center gap-3 border-b border-border/70 px-4">
                <Search aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />
                <CommandInput
                  autoFocus
                  value={query}
                  onValueChange={setQuery}
                  placeholder="Search chats, messages, and files..."
                  aria-label="Search workspace"
                  className="h-full flex-1 text-[15px]"
                />
                {isLoading ? <LoaderCircle aria-label="Searching" className="size-4 animate-spin text-muted-foreground" /> : null}
                <kbd className="hidden rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground sm:inline">ESC</kbd>
              </div>

              <div role="tablist" aria-label="Search categories" className="flex gap-1.5 border-b border-border/60 px-3 py-2">
                {filters.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={filter === item.id}
                    onClick={() => setFilter(item.id)}
                    className={cn(
                      "inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[11px] leading-none font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-ring/40",
                      filter === item.id
                        ? "bg-primary text-primary-foreground hover:bg-primary-hover"
                        : "text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <CommandList ref={listRef} aria-busy={isLoading || isLoadingMore} className="max-h-[min(56vh,480px)] min-h-28 overscroll-contain p-1">
                {!isLoading && !hasResults ? (
                  <CommandEmpty>{debouncedQuery ? `No results for “${debouncedQuery}”` : "No recent chats or files yet"}</CommandEmpty>
                ) : null}
                {isChatsLoading ? (
                  <SearchSkeletonGroup
                    heading={debouncedQuery ? "Chats and messages" : "Recent chats"}
                    rows={3}
                    variant="chat"
                  />
                ) : chatItems.length > 0 ? (
                  <CommandGroup heading={debouncedQuery ? "Chats and messages" : "Recent chats"}>
                    {chatItems.map((chat) => (
                      <CommandItem key={`chat-${chat.threadId}`} value={`chat-${chat.threadId}`} onSelect={() => openChat(chat.threadId)} className="min-h-14 cursor-pointer">
                        <span className="flex size-8 shrink-0 items-center justify-center text-muted-foreground"><MessageCircle aria-hidden="true" className="size-4" /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium">{chat.title}</span>
                          {chat.snippet ? <span className="mt-0.5 block truncate text-xs text-muted-foreground">{chat.snippet}</span> : null}
                        </span>
                        <span className="shrink-0 text-[11px] text-muted-foreground">{formatDate(chat.lastActivityAt)}</span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                ) : null}
                {isFilesLoading ? (
                  <SearchSkeletonGroup
                    heading={debouncedQuery ? "Files" : "Recent files"}
                    rows={3}
                    variant="file"
                  />
                ) : fileResults.length > 0 ? (
                  <CommandGroup heading={debouncedQuery ? "Files" : "Recent files"}>
                    {fileResults.map((file) => {
                      const isImage = file.kind === "image";
                      return (
                        <CommandItem key={`file-${file._id}`} value={`file-${file._id}`} onSelect={() => openFile(file.key)} className="min-h-14 cursor-pointer">
                          <span className="flex size-8 shrink-0 items-center justify-center text-muted-foreground">
                            {isImage ? (
                              <ImageIcon aria-hidden="true" className="size-4" />
                            ) : (
                              <DocumentFileIcon filename={file.name} className="size-6 shrink-0" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-medium">{file.name}</span>
                            <span className="mt-0.5 block truncate text-xs text-muted-foreground">{fileLabel(file)}</span>
                          </span>
                          <span className="shrink-0 text-[11px] text-muted-foreground">{formatDate(file.lastActivityAt ?? file._creationTime)}</span>
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                ) : null}
                {isLoadingMore ? (
                  <div className="flex items-center justify-center py-2 text-muted-foreground">
                    <LoaderCircle aria-label="Loading more results" className="size-4 animate-spin" />
                  </div>
                ) : null}
                {canLoadMore ? <div ref={sentinelRef} aria-hidden="true" className="h-1" /> : null}
              </CommandList>
              <div className="flex h-9 items-center justify-between border-t border-border/60 px-4 text-[11px] text-muted-foreground">
                <span>Search your workspace</span>
                <span><kbd className="rounded border border-border px-1">↑</kbd> <kbd className="rounded border border-border px-1">↓</kbd> to navigate · Enter to open</span>
              </div>
            </CommandMenu>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
