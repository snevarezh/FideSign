"use client";

import { PDFDocument } from "pdf-lib";
import { useEffect, useMemo, useRef, useState } from "react";

export interface PlacedSignerItem {
  key: string;
  label: string;
  capacity?: string | null;
  method: "EFIRMA_SAT" | "SIMPLE_SIGNATURE" | "SIMPLE_KYC";
  box?: {
    page: number;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null;
}

interface PdfVisualPlacerProps {
  pdfFile: File;
  signers: PlacedSignerItem[];
  onChangeBox: (
    signerKey: string,
    box: { page: number; x1: number; y1: number; x2: number; y2: number }
  ) => void;
}

const MIN_BOX_W = 148;
const MAX_BOX_W = 340;
const STAMP_ASPECT = 220 / 860; // Mantiene proporción exacta de texto + QR sin deformar

const COLORS = [
  { border: "border-sky-600", bg: "bg-sky-500/15", text: "text-sky-900", chip: "bg-sky-600", handle: "bg-sky-600" },
  { border: "border-emerald-600", bg: "bg-emerald-500/15", text: "text-emerald-900", chip: "bg-emerald-600", handle: "bg-emerald-600" },
  { border: "border-violet-600", bg: "bg-violet-500/15", text: "text-violet-900", chip: "bg-violet-600", handle: "bg-violet-600" },
  { border: "border-amber-600", bg: "bg-amber-500/15", text: "text-amber-900", chip: "bg-amber-600", handle: "bg-amber-600" },
  { border: "border-rose-600", bg: "bg-rose-500/15", text: "text-rose-900", chip: "bg-rose-600", handle: "bg-rose-600" },
];

type DragState = {
  mode: "move" | "resize";
  signerKey: string;
  startClientX: number;
  startClientY: number;
  startBox: { page: number; x1: number; y1: number; x2: number; y2: number };
};

export function PdfVisualPlacer({
  pdfFile,
  signers,
  onChangeBox,
}: PdfVisualPlacerProps) {
  const [pageCount, setPageCount] = useState(1);
  const [activePage, setActivePage] = useState(0);
  const [pageDims, setPageDims] = useState<{ width: number; height: number }>({
    width: 612,
    height: 792,
  });
  const [pageBlobUrl, setPageBlobUrl] = useState<string | null>(null);
  const [activeKey, setActiveKey] = useState<string>(signers[0]?.key || "");
  const [widthsByKey, setWidthsByKey] = useState<Record<string, number>>({});
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    if (signers.length > 0 && !signers.some((s) => s.key === activeKey)) {
      setActiveKey(signers[0].key);
    }
  }, [signers, activeKey]);

  // Cargar PDF para conocer páginas y dimensiones
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const bytes = await pdfFile.arrayBuffer();
        const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
        if (cancelled) return;
        const count = doc.getPageCount();
        setPageCount(count);
        setActivePage(Math.max(0, count - 1));
      } catch {
        if (!cancelled) {
          setPageCount(1);
          setActivePage(0);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pdfFile]);

  // Extraer la página activa a un PDF de 1 hoja para vista previa 1:1
  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;
    (async () => {
      try {
        const bytes = await pdfFile.arrayBuffer();
        const srcDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
        const safeIdx = Math.min(Math.max(0, activePage), srcDoc.getPageCount() - 1);
        const page = srcDoc.getPage(safeIdx);
        const { width, height } = page.getSize();

        const singleDoc = await PDFDocument.create();
        const [copied] = await singleDoc.copyPages(srcDoc, [safeIdx]);
        singleDoc.addPage(copied);
        const singleBytes = await singleDoc.save();
        const blob = new Blob([new Uint8Array(singleBytes)], { type: "application/pdf" });
        createdUrl = URL.createObjectURL(blob);

        if (!cancelled) {
          setPageDims({ width, height });
          setPageBlobUrl(createdUrl);
        } else {
          URL.revokeObjectURL(createdUrl);
        }
      } catch {
        if (!cancelled) setPageBlobUrl(null);
      }
    })();
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [pdfFile, activePage]);

  // Listeners globales para mover o redimensionar con el mouse/touch
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      const overlay = overlayRef.current;
      if (!drag || !overlay) return;

      const rect = overlay.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dxPdf = ((e.clientX - drag.startClientX) / rect.width) * pageDims.width;
      const dyPdf = ((drag.startClientY - e.clientY) / rect.height) * pageDims.height;

      if (Math.abs(e.clientX - drag.startClientX) > 2 || Math.abs(e.clientY - drag.startClientY) > 2) {
        suppressClickRef.current = true;
      }

      const sb = drag.startBox;
      if (drag.mode === "move") {
        const w = sb.x2 - sb.x1;
        const h = sb.y2 - sb.y1;
        const x1 = Math.max(12, Math.min(pageDims.width - w - 12, sb.x1 + dxPdf));
        const y1 = Math.max(24, Math.min(pageDims.height - h - 12, sb.y1 + dyPdf));
        onChangeBox(drag.signerKey, {
          page: sb.page,
          x1: Math.round(x1),
          y1: Math.round(y1),
          x2: Math.round(x1 + w),
          y2: Math.round(y1 + h),
        });
      } else {
        // Resize desde esquina inferior derecha (ancla esquina superior izquierda: x1, y2)
        const startW = sb.x2 - sb.x1;
        const maxAllowedW = Math.min(MAX_BOX_W, pageDims.width - sb.x1 - 12);
        const rawW = startW + dxPdf;
        const newW = Math.max(MIN_BOX_W, Math.min(maxAllowedW, rawW));
        const newH = Math.max(38, Math.round(newW * STAMP_ASPECT));
        const newY1 = Math.max(24, sb.y2 - newH);
        const finalH = sb.y2 - newY1;
        const finalW = Math.max(MIN_BOX_W, Math.round(finalH / STAMP_ASPECT));

        setWidthsByKey((prev) => ({ ...prev, [drag.signerKey]: finalW }));
        onChangeBox(drag.signerKey, {
          page: sb.page,
          x1: Math.round(sb.x1),
          y1: Math.round(sb.y2 - finalH),
          x2: Math.round(sb.x1 + finalW),
          y2: Math.round(sb.y2),
        });
      }
    };

    const handlePointerUp = () => {
      if (dragRef.current) {
        dragRef.current = null;
        setTimeout(() => {
          suppressClickRef.current = false;
        }, 40);
      }
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [pageDims, onChangeBox]);

  const activeSigner = useMemo(
    () => signers.find((s) => s.key === activeKey) || signers[0],
    [signers, activeKey]
  );

  const getBoxWidth = (s: PlacedSignerItem | undefined): number => {
    if (!s) return 200;
    if (widthsByKey[s.key]) return widthsByKey[s.key];
    if (s.box) return Math.min(MAX_BOX_W, Math.max(MIN_BOX_W, Math.round(s.box.x2 - s.box.x1)));
    return s.method === "EFIRMA_SAT" ? 220 : 195;
  };

  const handleOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) return;
    if (!overlayRef.current || !activeSigner) return;
    const rect = overlayRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const normX = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const normY = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));

    const boxW = getBoxWidth(activeSigner);
    const boxH = Math.max(38, Math.round(boxW * STAMP_ASPECT));

    const clickPdfX = normX * pageDims.width;
    const clickPdfY = (1 - normY) * pageDims.height;

    const x1 = Math.max(12, Math.min(pageDims.width - boxW - 12, clickPdfX - boxW / 2));
    const y1 = Math.max(24, Math.min(pageDims.height - boxH - 12, clickPdfY - boxH / 2));

    onChangeBox(activeSigner.key, {
      page: activePage,
      x1: Math.round(x1),
      y1: Math.round(y1),
      x2: Math.round(x1 + boxW),
      y2: Math.round(y1 + boxH),
    });

    const nextUnplaced = signers.find((s) => s.key !== activeSigner.key && !s.box);
    if (nextUnplaced) {
      setActiveKey(nextUnplaced.key);
    }
  };

  return (
    <div className="space-y-3 rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-[#334155]">
          <strong>1. Selecciona un firmante</strong>, <strong>2. Haz clic sobre el PDF</strong> y{" "}
          <strong>arrastra el recuadro o su esquina ↘</strong> para moverlo y ajustar su tamaño.
        </div>
        <div className="flex items-center gap-1.5 text-xs">
          <button
            type="button"
            disabled={activePage <= 0}
            onClick={() => setActivePage((p) => Math.max(0, p - 1))}
            className="rounded border border-[#CBD5E1] bg-white px-2 py-1 text-[11px] font-semibold disabled:opacity-40"
          >
            ← Anterior
          </button>
          <span className="px-2 font-medium text-[#0F172A]">
            Pág. {activePage + 1} / {pageCount}
          </span>
          <button
            type="button"
            disabled={activePage >= pageCount - 1}
            onClick={() => setActivePage((p) => Math.min(pageCount - 1, p + 1))}
            className="rounded border border-[#CBD5E1] bg-white px-2 py-1 text-[11px] font-semibold disabled:opacity-40"
          >
            Siguiente →
          </button>
        </div>
      </div>

      {/* Selector de firmante activo + dimensión actual */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {signers.map((s, idx) => {
            const color = COLORS[idx % COLORS.length];
            const isActive = s.key === activeSigner?.key;
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => setActiveKey(s.key)}
                className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                  isActive
                    ? "border-[#0F172A] bg-[#0F172A] text-white"
                    : "border-[#CBD5E1] bg-white text-[#334155] hover:bg-slate-50"
                }`}
              >
                <span className={`inline-block h-2 w-2 rounded-full ${color.chip}`} />
                <span>
                  {idx + 1}. {s.label || "Sin nombre"}
                  {s.capacity ? ` (${s.capacity})` : ""}
                </span>
                {s.box ? (
                  <span className="text-[10px] text-emerald-400">✓ p.{s.box.page + 1}</span>
                ) : (
                  <span className="text-[10px] opacity-70">Sin ubicar</span>
                )}
              </button>
            );
          })}
        </div>

        {activeSigner?.box && (
          <span className="rounded bg-white px-2 py-0.5 font-mono text-[10px] text-[#475569] border border-[#E2E8F0]">
            Sello activo: {Math.round(activeSigner.box.x2 - activeSigner.box.x1)}×
            {Math.round(activeSigner.box.y2 - activeSigner.box.y1)} pt (
            {((activeSigner.box.x2 - activeSigner.box.x1) * 0.03527).toFixed(1)} cm)
          </span>
        )}
      </div>

      {/* Lienzo PDF con overlay interactivo */}
      <div className="mx-auto max-w-[680px]">
        <div
          ref={overlayRef}
          onClick={handleOverlayClick}
          style={{ aspectRatio: `${pageDims.width} / ${pageDims.height}` }}
          className="relative w-full cursor-crosshair select-none overflow-hidden rounded-[8px] border border-[#CBD5E1] bg-white shadow-xs"
        >
          {pageBlobUrl ? (
            <iframe
              src={`${pageBlobUrl}#toolbar=0&navpanes=0&scrollbar=0&view=Fit`}
              title="Vista previa PDF"
              className="pointer-events-none h-full w-full border-0"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-slate-400">
              Cargando vista previa de página...
            </div>
          )}

          {/* Cajas de firma colocadas en esta página (arrastrables y redimensionables con mouse) */}
          {signers.map((s, idx) => {
            if (!s.box || s.box.page !== activePage) return null;
            const color = COLORS[idx % COLORS.length];
            const leftPct = (s.box.x1 / pageDims.width) * 100;
            const widthPct = ((s.box.x2 - s.box.x1) / pageDims.width) * 100;
            const topPct = ((pageDims.height - s.box.y2) / pageDims.height) * 100;
            const heightPct = ((s.box.y2 - s.box.y1) / pageDims.height) * 100;
            return (
              <div
                key={s.key}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setActiveKey(s.key);
                  if (!s.box) return;
                  dragRef.current = {
                    mode: "move",
                    signerKey: s.key,
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    startBox: { ...s.box },
                  };
                }}
                style={{
                  left: `${leftPct}%`,
                  top: `${topPct}%`,
                  width: `${widthPct}%`,
                  height: `${heightPct}%`,
                }}
                title="Arrastra para mover; usa la esquina inferior derecha para cambiar tamaño"
                className={`absolute flex cursor-move flex-col justify-center rounded border-2 px-1.5 py-0.5 text-[10px] leading-tight ${color.border} ${color.bg} ${color.text}`}
              >
                <span className="truncate font-bold">
                  {idx + 1}. {s.label || "Firmante"}
                </span>
                {s.capacity && <span className="truncate text-[9px]">Calidad: {s.capacity}</span>}

                {/* Manija inferior derecha para ajustar tamaño con el mouse */}
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setActiveKey(s.key);
                    if (!s.box) return;
                    dragRef.current = {
                      mode: "resize",
                      signerKey: s.key,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      startBox: { ...s.box },
                    };
                  }}
                  title="Arrastra para ajustar tamaño (mínimo 5.2 cm)"
                  className={`absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-sm border border-white shadow ${color.handle}`}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
