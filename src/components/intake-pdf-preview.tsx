"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";

const button = "rounded border border-slate-300 px-3 py-2 text-sm font-medium disabled:opacity-50";

export function IntakePdfPreview({ endpoint, fileName }: { endpoint: string; fileName: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [document, setDocument] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [width, setWidth] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!viewport.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => Promise<void>) | undefined;
    async function load() {
      const pdf = await import("pdfjs-dist");
      if (cancelled) return;
      pdf.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
      const task = pdf.getDocument({ url: endpoint, disableRange: true, useWasm: false });
      destroy = () => task.destroy();
      const result = await task.promise;
      if (!cancelled) setDocument(result);
    }
    load().catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; void destroy?.().catch(() => {}); };
  }, [endpoint, attempt]);

  useEffect(() => {
    if (!document || !width) return;
    let cancelled = false;
    let cancelRender: (() => void) | undefined;
    const target = canvas.current;
    async function render() {
      const currentPage = await document!.getPage(page);
      if (cancelled || !target) return;
      const natural = currentPage.getViewport({ scale: 1 });
      const scale = Math.min(1, (width - 2) / natural.width) * zoom / 100;
      const view = currentPage.getViewport({ scale });
      const pixels = Math.min(window.devicePixelRatio || 1, Math.sqrt(6_000_000 / (view.width * view.height)));
      target.width = Math.ceil(view.width * pixels);
      target.height = Math.ceil(view.height * pixels);
      target.style.width = `${view.width}px`;
      target.style.height = `${view.height}px`;
      const task = currentPage.render({ canvas: target, viewport: view, transform: [pixels, 0, 0, pixels, 0, 0] });
      cancelRender = () => task.cancel();
      await task.promise;
      if (!cancelled) setLoaded(true);
    }
    render().catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; cancelRender?.(); };
  }, [document, page, width, zoom]);

  function retry() {
    setError(false);
    setLoaded(false);
    setPage(1);
    setDocument(undefined);
    setAttempt(value => value + 1);
  }

  return <div className="min-w-0 space-y-2" aria-label={`PDF preview for ${fileName}`}>
    {document && !error && <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="PDF controls">
      <button className={button} disabled={page === 1} onClick={() => { setLoaded(false); setPage(page - 1); }}>Previous page</button>
      <span aria-live="polite">Page {page} of {document.numPages}</span>
      <button className={button} disabled={page === document.numPages} onClick={() => { setLoaded(false); setPage(page + 1); }}>Next page</button>
      <button className={button} disabled={zoom <= 50} onClick={() => { setLoaded(false); setZoom(zoom - 25); }}>Zoom out</button>
      <span aria-live="polite">{zoom}%</span>
      <button className={button} disabled={zoom >= 200} onClick={() => { setLoaded(false); setZoom(zoom + 25); }}>Zoom in</button>
    </div>}
    {!loaded && !error && <p role="status" className="text-sm text-slate-600">Loading PDF preview…</p>}
    {error && <div className="space-y-2 text-sm"><p role="alert">Unable to preview this PDF. Use Open Document or retry.</p>
      <button className={button} onClick={retry}>Retry preview</button></div>}
    <div ref={viewport} className="max-h-[65vh] overflow-auto rounded border border-slate-200 bg-slate-100">
      <canvas ref={canvas} role="img" aria-label={`${fileName}, page ${page}`} className={loaded && !error ? "mx-auto block bg-white" : "hidden"} />
    </div>
  </div>;
}
