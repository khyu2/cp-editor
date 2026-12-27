import { useEffect } from "react";

interface ShortcutActions {
  onRunAll: () => void;
  onRunSelectedCase: () => void;
  onCancelRun: () => void;
  onCopySubmission: () => void;
  onSave: () => void;
  onNewTab: () => void;
  onCloseTab: () => void;
  onOpenSettings: () => void;
}

export function useGlobalShortcuts(actions: ShortcutActions) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;

      if (e.key === "Enter" && e.shiftKey) {
        e.preventDefault();
        actions.onRunSelectedCase();
      } else if (e.key === "Enter") {
        e.preventDefault();
        actions.onRunAll();
      } else if (e.key === ".") {
        e.preventDefault();
        actions.onCancelRun();
      } else if (e.key === ",") {
        e.preventDefault();
        actions.onOpenSettings();
      } else if (e.shiftKey && e.key.toLowerCase() === "c") {
        const hasSelection = (window.getSelection()?.toString().length ?? 0) > 0;
        if (!hasSelection) {
          e.preventDefault();
          actions.onCopySubmission();
        }
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        actions.onSave();
      } else if (e.key.toLowerCase() === "t") {
        e.preventDefault();
        actions.onNewTab();
      } else if (e.key.toLowerCase() === "w") {
        e.preventDefault();
        actions.onCloseTab();
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [actions]);
}
