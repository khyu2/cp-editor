import { useEffect } from "react";

interface ShortcutActions {
  onRunAll: () => void;
  onRunSelectedCase: () => void;
  onCancelRun: () => void;
  onCopySubmission: () => void;
  onFormat: () => void;
  onSave: () => void;
  onNewTab: () => void;
  onCloseTab: () => void;
  onOpenSettings: () => void;
  onToggleSidebar: () => void;
  onToggleNotePane: () => void;
  onToggleAiPane: () => void;
  onAskAiQuick: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
}

export function useGlobalShortcuts(actions: ShortcutActions) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.shiftKey && e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        actions.onFormat();
        return;
      }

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
      } else if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        actions.onZoomIn();
      } else if (e.key === "-") {
        e.preventDefault();
        actions.onZoomOut();
      } else if (e.key === "0") {
        e.preventDefault();
        actions.onZoomReset();
      } else if (!e.shiftKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        actions.onToggleSidebar();
      } else if (e.shiftKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        actions.onToggleNotePane();
      } else if (e.shiftKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        actions.onToggleAiPane();
      } else if (e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        actions.onAskAiQuick();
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
