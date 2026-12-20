"use client";

import { useEffect, useRef } from "react";

interface CryptoGlyph {
  bx: number;
  by: number;
  vx: number;
  vy: number;
  kind: "seal" | "lock" | "doc" | "hash";
  label: string;
  size: number;
  phase: number;
  depth: number;
}

const HASH_LABELS = ["SHA-256", "0x9F4A", "OCSP:OK", "PAdES", "0x3E8C", "LFEA", "e.firma", "0x7B12"];

/**
 * Fondo cinematográfico procedural temático de Firma Electrónica y Encriptación.
 * Reacciona de forma pronunciada a la velocidad y posición del scroll,
 * con iconos de documentos firmados, sellos y candados 50% más grandes.
 */
export function CinematicBackground() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    // Mayor proporción de documentos ("doc") y 50% más grandes
    const kinds: CryptoGlyph["kind"][] = ["doc", "seal", "doc", "lock", "hash", "doc"];
    const count = width < 768 ? 22 : 36;
    const glyphs: CryptoGlyph[] = Array.from({ length: count }, (_, i) => {
      const sideBias = i % 2 === 0 ? (i % 7) * 0.048 : 1 - (i % 7) * 0.048;
      const bx = i % 5 === 0 ? ((i * 37) % 100) / 100 : sideBias;
      return {
        bx,
        by: ((i * 29 + 11) % 100) / 100,
        vx: ((i % 3) - 1) * 0.00014,
        vy: (((i + 1) % 3) - 1) * 0.00016,
        kind: kinds[i % kinds.length],
        label: HASH_LABELS[i % HASH_LABELS.length],
        size: 17 + (i % 3) * 5, // +50% respecto a 11-17px
        phase: i * 0.7,
        depth: 0.8 + (i % 4) * 0.45,
      };
    });

    let lastScrollY = window.scrollY;
    let scrollProgress = 0;
    let smoothScroll = 0;
    let scrollVelocity = 0;

    const updateScroll = () => {
      const curY = window.scrollY;
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      scrollProgress = Math.min(1, Math.max(0, curY / maxScroll));
      const delta = curY - lastScrollY;
      lastScrollY = curY;
      // Impulso proporcional al movimiento de la pantalla
      scrollVelocity = Math.max(-140, Math.min(140, scrollVelocity + delta * 0.65));
    };
    updateScroll();

    const drawSeal = (x: number, y: number, r: number, alpha: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i - Math.PI / 6;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.strokeStyle = `rgba(2, 132, 199, ${alpha})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(5, 150, 105, ${alpha * 1.15})`;
      ctx.stroke();
      ctx.restore();
    };

    const drawLock = (x: number, y: number, s: number, alpha: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.strokeStyle = `rgba(2, 132, 199, ${alpha})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, -s * 0.25, s * 0.3, Math.PI, 0);
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(-s * 0.45, -s * 0.2, s * 0.9, s * 0.7, 3);
      ctx.fillStyle = `rgba(56, 189, 248, ${alpha * 0.45})`;
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    };

    const drawDoc = (x: number, y: number, s: number, alpha: number) => {
      ctx.save();
      ctx.translate(x, y);
      const w = s * 0.88;
      const h = s * 1.16;
      ctx.strokeStyle = `rgba(2, 132, 199, ${alpha})`;
      ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.85, alpha * 1.8)})`;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.roundRect(-w / 2, -h / 2, w, h, 3);
      ctx.fill();
      ctx.stroke();
      // Líneas de contenido
      ctx.beginPath();
      ctx.moveTo(-w * 0.28, -h * 0.22);
      ctx.lineTo(w * 0.28, -h * 0.22);
      ctx.moveTo(-w * 0.28, -h * 0.02);
      ctx.lineTo(w * 0.22, -h * 0.02);
      ctx.stroke();
      // Mini rúbrica / sello verde de firma al pie del documento
      ctx.beginPath();
      ctx.moveTo(-w * 0.26, h * 0.22);
      ctx.quadraticCurveTo(0, h * 0.1, w * 0.26, h * 0.24);
      ctx.strokeStyle = `rgba(5, 150, 105, ${Math.min(0.8, alpha * 1.4)})`;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
    };

    let rafId = 0;
    const drawFrame = (timeMs: number) => {
      const t = timeMs * 0.001;
      smoothScroll += (scrollProgress - smoothScroll) * (reducedMotion ? 1 : 0.14);
      scrollVelocity *= reducedMotion ? 0 : 0.88;

      ctx.clearRect(0, 0, width, height);

      // Base suave Brandbook v2.0
      const bgGrad = ctx.createLinearGradient(0, 0, width, height);
      bgGrad.addColorStop(0, "#F8FAFC");
      bgGrad.addColorStop(0.55, "#F0F9FF");
      bgGrad.addColorStop(1, "#E0F2FE");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);

      // 1. Trazos caligráficos de firma sensibles al scroll
      const sigCount = 3;
      for (let w = 0; w < sigCount; w++) {
        ctx.beginPath();
        const baseY =
          height * (0.2 + w * 0.28) -
          smoothScroll * 140 * (w + 1) -
          scrollVelocity * 0.5 * (w + 1);
        for (let x = 0; x <= width; x += 22) {
          const curve =
            Math.sin(x * 0.0035 + t * 0.5 + smoothScroll * 10 + w * 1.5) *
              (28 + Math.abs(scrollVelocity) * 0.25) +
            Math.cos(x * 0.009 - t * 0.35 + w) * 10;
          const y = ((baseY + curve + height * 2) % (height * 1.2)) - height * 0.1;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle =
          w === 1 ? "rgba(56, 189, 248, 0.26)" : "rgba(2, 132, 199, 0.16)";
        ctx.lineWidth = w === 1 ? 2.2 : 1.4;
        ctx.stroke();
      }

      // 2. Documentos, sellos, candados y hashes con desplazamiento parallax pronunciado
      for (let i = 0; i < glyphs.length; i++) {
        const g = glyphs[i];
        if (!reducedMotion) {
          g.bx = (g.bx + g.vx + 1) % 1;
          g.by = (g.by + g.vy + 1) % 1;
        }
        let px = g.bx * width + Math.sin(smoothScroll * 6 + g.phase) * 18 * g.depth;
        let py =
          ((g.by - smoothScroll * 1.35 * g.depth + 10) % 1) * height -
          scrollVelocity * 0.85 * g.depth;
        py = ((py % height) + height) % height;

        if (!reducedMotion) {
          px += Math.sin(t * 0.7 + g.phase) * 6;
          py += Math.cos(t * 0.6 + g.phase) * 6;
        }

        const distFromCenter = Math.abs(px - width * 0.5) / (width * 0.5);
        const edgeBoost = 0.4 + distFromCenter * 0.6;
        const alpha = 0.32 * edgeBoost;

        if (g.kind === "seal") {
          drawSeal(px, py, g.size * 0.78, alpha);
        } else if (g.kind === "lock") {
          drawLock(px, py, g.size, alpha);
        } else if (g.kind === "doc") {
          drawDoc(px, py, g.size, alpha);
        } else {
          ctx.save();
          ctx.font = "600 12px ui-monospace, SFMono-Regular, Menlo, monospace";
          ctx.fillStyle = `rgba(2, 132, 199, ${(alpha * 0.95).toFixed(3)})`;
          ctx.fillText(g.label, px, py);
          ctx.restore();
        }
      }

      if (!reducedMotion) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    window.addEventListener("resize", resize);
    window.addEventListener("scroll", updateScroll, { passive: true });

    if (reducedMotion) {
      drawFrame(0);
    } else {
      rafId = requestAnimationFrame(drawFrame);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", updateScroll);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 h-full w-full"
    />
  );
}
