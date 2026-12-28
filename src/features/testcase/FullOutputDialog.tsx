import { Download, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ipc } from "@/lib/ipc";
import { formatBytes } from "@/lib/tabHelpers";
import type { OutputStreamKind } from "@/types/ipc";

export interface FullOutputRequest {
  outputRefId: string;
  stream: OutputStreamKind;
  caseNumber: number;
}

interface FullOutputDialogProps {
  request: FullOutputRequest | null;
  onClose: () => void;
  onToast: (message: string, tone?: "info" | "error") => void;
}

const CHUNK_SIZE = 65536;

export function FullOutputDialog({ request, onClose, onToast }: FullOutputDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [text, setText] = useState("");
  const [loadedBytes, setLoadedBytes] = useState(0);
  const [totalBytes, setTotalBytes] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadChunk = useCallback(
    async (req: FullOutputRequest, offset: number, append: boolean) => {
      setLoading(true);
      setError(null);
      try {
        const chunk = await ipc.readCaseOutputChunk(
          req.outputRefId,
          req.stream,
          offset,
          CHUNK_SIZE,
        );
        setText((prev) => (append ? prev + chunk.text : chunk.text));
        setLoadedBytes(chunk.nextOffsetBytes);
        setTotalBytes(chunk.totalBytes);
        setHasMore(chunk.hasMore);
      } catch (err) {
        setError(String(err));
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (request) {
      if (!dialog.open) dialog.showModal();
      setText("");
      setLoadedBytes(0);
      setTotalBytes(0);
      setHasMore(false);
      void loadChunk(request, 0, false);
    } else if (dialog.open) {
      dialog.close();
    }
  }, [request, loadChunk]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    };
    dialog.addEventListener("pointerdown", onDown);
    dialog.addEventListener("pointerup", onUp);
    return () => {
      dialog.removeEventListener("pointerdown", onDown);
      dialog.removeEventListener("pointerup", onUp);
    };
  }, []);

  const handleSave = async () => {
    if (!request) return;
    const path = await ipc.pickTextSavePath(
      `case-${request.caseNumber}-${request.stream}.txt`,
    );
    if (!path) return;
    try {
      await ipc.saveCaseOutputFile(request.outputRefId, request.stream, path);
      onToast("전체 출력을 파일로 저장했습니다.");
    } catch (err) {
      onToast(`출력 저장 실패: ${String(err)}`, "error");
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="full-output-title"
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = "";
        onClose();
      }}
      className="cp-dialog m-auto h-[80vh] w-[760px] max-w-[92vw] rounded-lg border border-border-strong bg-elevated p-0 text-fg shadow-md"
    >
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-4">
        <div className="flex items-center gap-2.5">
          <h1 id="full-output-title" className="text-sm font-semibold tracking-tight">
            {request
              ? `Case #${request.caseNumber} — ${request.stream}`
              : "Full Output"}
          </h1>
          <span className="font-mono text-xs tabular-nums text-fg-muted">
            {formatBytes(loadedBytes)} / {formatBytes(totalBytes)}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={!request}
            className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border px-2.5 text-xs leading-none text-fg-muted hover:bg-muted hover:text-fg disabled:opacity-50"
          >
            <Download className="size-3.5 shrink-0" />
            <span>Save .txt</span>
          </button>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close full output viewer"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-muted hover:text-fg"
          >
            <X className="size-4 shrink-0" />
          </button>
        </div>
      </div>

      <div className="cp-scroll min-h-0 flex-1 overflow-auto bg-bg p-3">
        {error ? (
          <p className="font-mono text-xs text-wa">{error}</p>
        ) : (
          <pre className="m-0 whitespace-pre-wrap break-all font-mono text-xs text-fg">
            {text || (loading ? "Loading..." : "(empty)")}
          </pre>
        )}
      </div>

      <div className="flex h-11 shrink-0 items-center justify-between border-t border-border bg-subtle px-4">
        <span className="font-mono text-[11px] tabular-nums text-fg-faint">
          {hasMore
            ? `Remaining: ${formatBytes(Math.max(0, totalBytes - loadedBytes))}`
            : "End of output"}
        </span>
        {hasMore && request && (
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadChunk(request, loadedBytes, true)}
            className="inline-flex h-7 shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-border bg-bg px-3 text-xs font-medium leading-none text-fg hover:bg-muted disabled:opacity-50"
          >
            {loading ? "Loading..." : "Load Next 64 KB"}
          </button>
        )}
      </div>
    </dialog>
  );
}
