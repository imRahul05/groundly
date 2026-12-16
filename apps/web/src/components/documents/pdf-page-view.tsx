'use client';

import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useOriginalFile } from '@/hooks/use-documents';

interface PdfPageViewProps {
  documentId: string;
  versionId: string;
  pageNumber: number;
  onPageChange: (pageNumber: number) => void;
}

const ASSETS = '/pdfjs';
const ZOOM_LEVELS = [1, 1.5, 2, 3] as const;
/** Sharper than this only costs memory, which phones run out of first. */
const MAX_PIXEL_RATIO = 2;

const LOAD_ERROR =
  'This PDF could not be shown here. You can still download it or read its text.';

async function openPdf(file: Blob) {
  // The legacy build also runs in browsers that are a few years old.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = `${ASSETS}/pdf.worker.min.mjs`;
  return pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: `${ASSETS}/cmaps/`,
    standardFontDataUrl: `${ASSETS}/standard_fonts/`,
    wasmUrl: `${ASSETS}/wasm/`,
    iccUrl: `${ASSETS}/iccs/`,
    // Our security policy blocks WebAssembly; pdf.js ships plain JS instead.
    useWasm: false,
  });
}

/** One page of the original PDF, drawn in the reader's own browser. */
export function PdfPageView({
  documentId,
  versionId,
  pageNumber,
  onPageChange,
}: PdfPageViewProps) {
  const file = useOriginalFile(documentId, versionId);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [frameWidth, setFrameWidth] = useState(0);
  const [zoomIndex, setZoomIndex] = useState(0);
  const [drawnPage, setDrawnPage] = useState<number | null>(null);

  useEffect(() => {
    if (!file.data) return;
    let isCancelled = false;
    const opening = openPdf(file.data);
    opening
      .then((task) => task.promise)
      .then((opened) => {
        if (!isCancelled) setPdf(opened);
      })
      .catch(() => {
        if (!isCancelled) setHasFailed(true);
      });
    return () => {
      isCancelled = true;
      opening.then((task) => task.destroy()).catch(() => undefined);
    };
  }, [file.data]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const observer = new ResizeObserver(([entry]) => {
      setFrameWidth(Math.floor(entry?.contentRect.width ?? 0));
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  const pageCount = pdf?.numPages ?? null;
  const page =
    pageCount === null ? pageNumber : Math.min(pageNumber, pageCount);
  const zoom = ZOOM_LEVELS[zoomIndex] ?? 1;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!pdf || !canvas || frameWidth === 0) return;
    let isCancelled = false;
    let cancelDrawing: (() => void) | null = null;

    async function draw(source: PDFDocumentProxy, target: HTMLCanvasElement) {
      const pdfPage = await source.getPage(page);
      if (isCancelled) return;
      const fitScale = frameWidth / pdfPage.getViewport({ scale: 1 }).width;
      const pixelRatio = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO);
      const viewport = pdfPage.getViewport({
        scale: fitScale * zoom * pixelRatio,
      });
      target.width = Math.floor(viewport.width);
      target.height = Math.floor(viewport.height);
      target.style.width = `${Math.floor(frameWidth * zoom)}px`;
      const drawing = pdfPage.render({ canvas: target, viewport });
      cancelDrawing = () => drawing.cancel();
      await drawing.promise;
      if (!isCancelled) setDrawnPage(page);
    }

    draw(pdf, canvas).catch(() => {
      if (!isCancelled) setHasFailed(true);
    });
    return () => {
      isCancelled = true;
      cancelDrawing?.();
    };
  }, [pdf, page, frameWidth, zoom]);

  if (file.isError || hasFailed) {
    return (
      <p className="py-10 text-center font-prose text-sm text-muted-foreground">
        {file.error?.message ?? LOAD_ERROR}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
          >
            <ChevronLeft />
          </Button>
          <span
            aria-live="polite"
            className="min-w-24 text-center font-prose text-xs text-muted-foreground tabular-nums"
          >
            Page {page}
            {pageCount !== null && ` of ${pageCount}`}
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="Next page"
            disabled={pageCount === null || page >= pageCount}
            onClick={() => onPageChange(page + 1)}
          >
            <ChevronRight />
          </Button>
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="Zoom out"
            disabled={zoomIndex === 0}
            onClick={() => setZoomIndex((i) => i - 1)}
          >
            <ZoomOut />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="Zoom in"
            disabled={zoomIndex === ZOOM_LEVELS.length - 1}
            onClick={() => setZoomIndex((i) => i + 1)}
          >
            <ZoomIn />
          </Button>
        </div>
      </div>

      <div
        ref={frameRef}
        className="relative min-h-96 overflow-x-auto rounded-lg border border-border/80 bg-white"
      >
        {drawnPage === null && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 font-prose text-sm text-neutral-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Opening the original
          </div>
        )}
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Page ${page} of the original. The Text tab has the same content as text.`}
          className="block max-w-none"
        />
      </div>
    </div>
  );
}
