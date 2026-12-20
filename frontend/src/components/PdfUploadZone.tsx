"use client";

import { useRef } from "react";

interface PdfUploadZoneProps {
  selectedFile: File | null;
  onFileSelect: (file: File | null) => void;
}

export function PdfUploadZone({
  selectedFile,
  onFileSelect,
}: PdfUploadZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    onFileSelect(file);
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const file = event.dataTransfer.files?.[0] ?? null;
    if (file && file.type === "application/pdf") {
      onFileSelect(file);
    }
  };

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
      className="rounded-[12px] border-2 border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-6 text-center transition hover:border-[#0284C7] hover:bg-[#E0F2FE]/25"
    >
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        onChange={handleChange}
        className="hidden"
      />

      {selectedFile ? (
        <div className="space-y-2.5">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[#ECFDF5] px-3 py-1 text-xs font-semibold text-[#059669]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#059669]" />
            PDF cargado localmente en navegador
          </div>
          <p className="text-sm font-semibold text-[#0F172A]">
            {selectedFile.name}
          </p>
          <p className="font-mono text-xs text-[#334155]">
            {(selectedFile.size / 1024).toFixed(1)} KB
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={() => onFileSelect(null)}
              className="text-xs font-medium text-[#0284C7] underline hover:text-[#0369A1]"
            >
              Cambiar documento
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <p className="text-sm font-semibold text-[#0F172A]">
            Arrastra tu documento PDF aquí o selecciónalo desde tu equipo
          </p>
          <p className="text-xs text-[#334155]">
            El documento se prepara localmente para el flujo de firma PAdES.
          </p>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="mt-2 inline-flex items-center rounded-[10px] bg-[#0284C7] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#0369A1]"
          >
            Seleccionar PDF
          </button>
        </div>
      )}
    </div>
  );
}
