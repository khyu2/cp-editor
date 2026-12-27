import { useEffect } from "react";

interface ShortcutActions {
  onRunAll: () => void;
  onCancelRun: () => void;
  onSave: () => void;
  onNewTab: () => void;
  onCloseTab: () => void;
}

export function useGlobalShortcuts(actions: ShortcutActions) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;

      if (e.key === "Enter") {
        e.preventDefault();
        actions.onRunAll();
      } else if (e.key === ".") {
        e.preventDefault();
        actions.onCancelRun();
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
