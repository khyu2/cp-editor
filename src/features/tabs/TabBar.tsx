import { Plus, X } from "lucide-react";
import { useMemo } from "react";
import { formatShortcut } from "@/lib/platform";
import { groupTabsForBar } from "@/lib/tabHelpers";
import type { TabSession } from "@/types/ipc";

interface TabBarProps {
  tabs: TabSession[];
  activeTabId: string;
  runningTabs: Record<string, boolean>;
  onSelect: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onAdd: () => void;
}

export function TabBar({
  tabs,
  activeTabId,
  runningTabs,
  onSelect,
  onClose,
  onAdd,
}: TabBarProps) {
  const segments = useMemo(() => groupTabsForBar(tabs), [tabs]);

  return (
    <div className="flex h-9 shrink-0 items-stretch border-b border-border bg-subtle">
      <div className="cp-scroll flex min-w-0 flex-1 items-stretch overflow-x-auto">
        {segments.map((segment) => {
          if (!segment.label) {
            const tab = segment.tabs[0];
            return (
              <TabItem
                key={tab.id}
                tab={tab}
                active={tab.id === activeTabId}
                running={Boolean(runningTabs[tab.id])}
                onSelect={onSelect}
                onClose={onClose}
              />
            );
          }

          return (
            <div
              key={segment.key}
              className="flex items-stretch border-r border-border-strong bg-muted/40"
            >
              <span
                className="inline-flex items-center whitespace-nowrap border-r border-border px-2 text-[11px] font-medium leading-none text-fg-faint select-none"
                title={segment.label}
              >
                {segment.label}
              </span>
              {segment.tabs.map((tab) => (
                <TabItem
                  key={tab.id}
                  tab={tab}
                  active={tab.id === activeTabId}
                  running={Boolean(runningTabs[tab.id])}
                  onSelect={onSelect}
                  onClose={onClose}
                />
              ))}
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={onAdd}
        title={`New Scratchpad Tab (${formatShortcut("⌘T", "Ctrl+T")})`}
        aria-label="New tab"
        className="inline-flex w-9 shrink-0 items-center justify-center border-l border-border text-fg-muted transition-colors hover:bg-muted hover:text-fg"
      >
        <Plus className="size-3.5 shrink-0" />
      </button>
    </div>
  );
}

interface TabItemProps {
  tab: TabSession;
  active: boolean;
  running: boolean;
  onSelect: (tabId: string) => void;
  onClose: (tabId: string) => void;
}

function TabItem({ tab, active, running, onSelect, onClose }: TabItemProps) {
  return (
    <div
      role="tab"
      aria-selected={active}
      tabIndex={0}
      onClick={() => onSelect(tab.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(tab.id);
        }
      }}
      className={`group flex max-w-[210px] shrink-0 cursor-pointer items-center gap-2 border-r border-border px-3 text-xs leading-none transition-colors select-none ${
        active
          ? "bg-bg text-fg font-medium"
          : "bg-transparent text-fg-muted hover:bg-muted/60 hover:text-fg"
      }`}
    >
      <span
        className={`size-1.5 shrink-0 rounded-full ${
          running
            ? "bg-tle animate-pulse"
            : tab.dirty
              ? "bg-fg-muted"
              : "bg-transparent"
        }`}
      />
      <span className="min-w-0 truncate py-0.5 leading-tight">{tab.title}</span>
      <span className="shrink-0 font-mono text-[10px] leading-none uppercase text-fg-faint">
        {tab.language}
      </span>
      <button
        type="button"
        aria-label={`Close ${tab.title}`}
        onClick={(e) => {
          e.stopPropagation();
          onClose(tab.id);
        }}
        className="ml-auto inline-flex size-4 shrink-0 items-center justify-center rounded text-fg-faint opacity-0 transition-opacity hover:bg-muted hover:text-fg group-hover:opacity-100 focus:opacity-100"
      >
        <X className="size-3 shrink-0" />
      </button>
    </div>
  );
}
