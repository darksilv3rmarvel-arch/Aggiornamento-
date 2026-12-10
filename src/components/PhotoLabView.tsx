import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  Eye,
  FlipHorizontal,
  Image as ImageIcon,
  Loader2,
  RotateCw,
  SlidersHorizontal,
  Upload,
  Wand2,
} from 'lucide-react';
import type { NovaBrain, NovaSavedFileEntry, PhotoAdjustments } from '../types/nova';
import { saveDataUrlFile } from '../utils/platform';
import { sessionAiFetch } from '../utils/authFetch';

interface PhotoLabViewProps {
  brain: NovaBrain;
  onSavePhotoRequest: (text: string) => void;
  onSavePrivateFile?: (params: {
    name: string;
    mimeType: string;
    data: string;
    encoding: 'utf8' | 'base64';
    source: NovaSavedFileEntry['source'];
  }) => Promise<unknown>;
}

const DEFAULT_ADJUSTMENTS: PhotoAdjustments = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  warmth: 0,
  tint: 0,
  sepia: 0,
  grayscale: 0,
  vignette: 0,
  sharpen: 0,
  blur: 0,
  rotate: 0,
  flipH: false,
  cropRatio: 'original',
};

function computeCropRect(
  w: number,
  h: number,
  ratio: PhotoAdjustments['cropRatio']
): { sx: number; sy: number; sw: number; sh: number } {
  if (ratio === 'original') return { sx: 0, sy: 0, sw: w, sh: h };
  const targetMap: Record<Exclude<PhotoAdjustments['cropRatio'], 'original'>, number> = {
    '1:1': 1,
    '4:3': 4 / 3,
    '16:9': 16 / 9,
    '3:4': 3 / 4,
  };
  const target = targetMap[ratio];
  const current = w / h;
  if (current > target) {
    const sw = Math.round(h * target);
    return { sx: Math.round((w - sw) / 2), sy: 0, sw, sh: h };
  }
  const sh = Math.round(w / target);
  return { sx: 0, sy: Math.round((h - sh) / 2), sw: w, sh };
}

export const PhotoLabView: React.FC<PhotoLabViewProps> = ({
  brain,
  onSavePhotoRequest,
  onSavePrivateFile,
}) => {
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [sourceMime, setSourceMime] = useState<string>('image/jpeg');
  const [instruction, setInstruction] = useState(brain.photoRequest || '');
  const [adjustments, setAdjustments] = useState<PhotoAdjustments>(DEFAULT_ADJUSTMENTS);
  const [showOriginal, setShowOriginal] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [aiAnalysis, setAiAnalysis] = useState<{ presetName?: string; explanation?: string } | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showSliders, setShowSliders] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const renderCanvas = useCallback(
    (img: HTMLImageElement, adj: PhotoAdjustments, rawOnly: boolean) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const activeAdj = rawOnly ? DEFAULT_ADJUSTMENTS : adj;
      const rotated = activeAdj.rotate === 90 || activeAdj.rotate === 270;
      const baseW = rotated ? img.naturalHeight : img.naturalWidth;
      const baseH = rotated ? img.naturalWidth : img.naturalHeight;

      const { sx, sy, sw, sh } = computeCropRect(baseW, baseH, activeAdj.cropRatio);

      // Scale preview canvas cleanly for responsive sharpness (max 1400px edge)
      const maxEdge = 1400;
      const scale = Math.min(1, maxEdge / Math.max(sw, sh));
      const outW = Math.max(1, Math.round(sw * scale));
      const outH = Math.max(1, Math.round(sh * scale));

      canvas.width = outW;
      canvas.height = outH;

      // First draw rotated/flipped image onto an offscreen canvas at scaled base size
      const off = document.createElement('canvas');
      off.width = Math.max(1, Math.round(baseW * scale));
      off.height = Math.max(1, Math.round(baseH * scale));
      const offCtx = off.getContext('2d');
      if (!offCtx) return;

      offCtx.save();
      offCtx.translate(off.width / 2, off.height / 2);
      offCtx.rotate((activeAdj.rotate * Math.PI) / 180);
      if (activeAdj.flipH) offCtx.scale(-1, 1);

      const drawW = Math.round(img.naturalWidth * scale);
      const drawH = Math.round(img.naturalHeight * scale);
      offCtx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
      offCtx.restore();

      // Apply CSS-equivalent filters cleanly on main canvas
      const bVal = 100 + activeAdj.brightness;
      const cVal = 100 + activeAdj.contrast;
      const sVal = 100 + activeAdj.saturation;
      const filterParts = [
        `brightness(${Math.max(20, bVal)}%)`,
        `contrast(${Math.max(20, cVal)}%)`,
        `saturate(${Math.max(0, sVal)}%)`,
      ];
      if (activeAdj.sepia > 0) filterParts.push(`sepia(${activeAdj.sepia}%)`);
      if (activeAdj.grayscale > 0) filterParts.push(`grayscale(${activeAdj.grayscale}%)`);
      if (activeAdj.blur > 0) filterParts.push(`blur(${activeAdj.blur * 0.5}px)`);

      ctx.save();
      ctx.filter = filterParts.join(' ');
      ctx.drawImage(
        off,
        Math.round(sx * scale),
        Math.round(sy * scale),
        outW,
        outH,
        0,
        0,
        outW,
        outH
      );
      ctx.restore();

      // Pixel pass for warmth, tint, and sharpen
      if (activeAdj.warmth !== 0 || activeAdj.tint !== 0 || activeAdj.sharpen > 0) {
        const imgData = ctx.getImageData(0, 0, outW, outH);
        const data = imgData.data;

        if (activeAdj.warmth !== 0 || activeAdj.tint !== 0) {
          const wShift = activeAdj.warmth * 0.7;
          const tShift = activeAdj.tint * 0.5;
          for (let i = 0; i < data.length; i += 4) {
            data[i] = Math.min(255, Math.max(0, data[i] + wShift + tShift * 0.4));
            data[i + 1] = Math.min(255, Math.max(0, data[i + 1] - tShift * 0.6));
            data[i + 2] = Math.min(255, Math.max(0, data[i + 2] - wShift + tShift * 0.4));
          }
        }

        if (activeAdj.sharpen > 0) {
          const amount = (activeAdj.sharpen / 100) * 0.65;
          const copy = new Uint8ClampedArray(data);
          const stride = outW * 4;
          for (let y = 1; y < outH - 1; y++) {
            for (let x = 1; x < outW - 1; x++) {
              const idx = (y * outW + x) * 4;
              for (let c = 0; c < 3; c++) {
                const center = copy[idx + c];
                const neighbors =
                  (copy[idx - 4 + c] +
                    copy[idx + 4 + c] +
                    copy[idx - stride + c] +
                    copy[idx + stride + c]) *
                  0.25;
                data[idx + c] = Math.min(255, Math.max(0, center + (center - neighbors) * amount));
              }
            }
          }
        }
        ctx.putImageData(imgData, 0, 0);
      }

      // Vignette overlay
      if (activeAdj.vignette > 0) {
        const cx = outW / 2;
        const cy = outH / 2;
        const radius = Math.hypot(cx, cy);
        const grad = ctx.createRadialGradient(cx, cy, radius * 0.35, cx, cy, radius);
        grad.addColorStop(0, 'rgba(0,0,0,0)');
        grad.addColorStop(1, `rgba(0,0,0,${Math.min(0.85, (activeAdj.vignette / 100) * 0.78)})`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, outW, outH);
      }
    },
    []
  );

  useEffect(() => {
    if (!sourceUrl) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      loadedImageRef.current = img;
      renderCanvas(img, adjustments, showOriginal);
    };
    img.src = sourceUrl;
  }, [sourceUrl, adjustments, showOriginal, renderCanvas]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setAiAnalysis(null);
    setAdjustments(DEFAULT_ADJUSTMENTS);
    setSourceMime(file.type || 'image/jpeg');
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSourceUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const loadSamplePhoto = async () => {
    setErrorMsg(null);
    setAiAnalysis(null);
    setAdjustments(DEFAULT_ADJUSTMENTS);
    setSourceMime('image/jpeg');
    setSourceUrl('/src/assets/images/sample_photo_terrace_1795990004199.jpg');
  };

  const getBase64ForApi = async (): Promise<{ base64: string; mimeType: string }> => {
    const img = loadedImageRef.current;
    if (!img) throw new Error('Carica prima una fotografia.');
    // Export clean JPEG max 1024px for fast AI vision analysis
    const temp = document.createElement('canvas');
    const scale = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
    temp.width = Math.max(1, Math.round(img.naturalWidth * scale));
    temp.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const tctx = temp.getContext('2d');
    if (!tctx) throw new Error('Canvas non disponibile.');
    tctx.drawImage(img, 0, 0, temp.width, temp.height);
    const dataUrl = temp.toDataURL('image/jpeg', 0.88);
    return {
      base64: dataUrl.split(',')[1] || '',
      mimeType: sourceMime === 'image/png' ? 'image/jpeg' : 'image/jpeg',
    };
  };

  const handleAnalyzeAndApply = async (customInstruction?: string) => {
    const text = (customInstruction ?? instruction).trim();
    if (!text) {
      setErrorMsg('Scrivi come desideri elaborare la fotografia.');
      return;
    }
    if (!sourceUrl) {
      setErrorMsg('Carica prima una foto o seleziona la foto di esempio.');
      return;
    }

    onSavePhotoRequest(text);
    setErrorMsg(null);
    setIsProcessing(true);

    try {
      const { base64, mimeType } = await getBase64ForApi();
      const resp = await sessionAiFetch('/api/photo/analyze', '/api/guest/photo/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64: base64, mimeType, instruction: text }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Errore durante l’analisi fotografica AI.');
      }

      const validRotate = [0, 90, 180, 270].includes(data.rotate) ? data.rotate : 0;
      const validCrop = ['original', '1:1', '4:3', '16:9', '3:4'].includes(data.cropRatio)
        ? data.cropRatio
        : 'original';

      setAdjustments({
        brightness: Number(data.brightness) || 0,
        contrast: Number(data.contrast) || 0,
        saturation: Number(data.saturation) || 0,
        warmth: Number(data.warmth) || 0,
        tint: Number(data.tint) || 0,
        sepia: Number(data.sepia) || 0,
        grayscale: Number(data.grayscale) || 0,
        vignette: Number(data.vignette) || 0,
        sharpen: Number(data.sharpen) || 0,
        blur: Number(data.blur) || 0,
        rotate: validRotate as PhotoAdjustments['rotate'],
        flipH: Boolean(data.flipH),
        cropRatio: validCrop as PhotoAdjustments['cropRatio'],
      });
      setAiAnalysis({
        presetName: data.presetName,
        explanation: data.explanation,
      });
      setShowOriginal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Errore elaborazione foto.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownloadEdited = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/jpeg', 0.94);
    const b64 = url.split(',')[1] || '';
    if (b64) {
      void onSavePrivateFile?.({
        name: `nova_foto_${new Date().toISOString().slice(0, 10)}.jpg`,
        mimeType: 'image/jpeg',
        data: b64,
        encoding: 'base64',
        source: 'photo_lab',
      });
    }
    void saveDataUrlFile(url, 'nova_foto_elaborata.jpg');
  };

  const updateSlider = (key: keyof PhotoAdjustments, value: number | boolean | string) => {
    setAdjustments((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-[#EDF1FA]">Laboratorio fotografico AI</h2>
          <p className="mt-1 text-sm text-[#9BAAC4]">
            Analisi visiva intelligente e sviluppo ottico in tempo reale su colore, esposizione, ritaglio e nitidezza.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl bg-[#4F6DF5] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#5F7BFF] transition-colors cursor-pointer"
          >
            <Upload className="h-4 w-4" />
            <span>Carica foto</span>
          </button>
          <button
            type="button"
            onClick={loadSamplePhoto}
            className="inline-flex items-center gap-2 rounded-xl border border-white/12 bg-[#161E31] px-4 py-2.5 text-sm font-medium text-[#EDF1FA] hover:bg-[#1E2942] transition-colors cursor-pointer"
          >
            <ImageIcon className="h-4 w-4 text-[#8CA4FF]" />
            <span>Foto di esempio</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Canvas Stage */}
        <section className="lg:col-span-7 rounded-2xl border border-white/10 bg-[#121826] p-4 sm:p-5 space-y-4">
          {!sourceUrl ? (
            <div className="flex min-h-[340px] flex-col items-center justify-center rounded-xl border border-dashed border-white/15 bg-[#0B0F19] p-8 text-center">
              <ImageIcon className="h-10 w-10 text-[#64748B]" />
              <p className="mt-3 text-base font-medium text-[#EDF1FA]">
                Nessuna fotografia selezionata
              </p>
              <p className="mt-1 max-w-sm text-sm text-[#9BAAC4]">
                Carica un’immagine dal tuo dispositivo oppure prova subito con la foto di esempio.
              </p>
            </div>
          ) : (
            <>
              <div className="relative overflow-hidden rounded-xl border border-white/8 bg-[#0B0F19] flex items-center justify-center min-h-[300px]">
                <canvas
                  ref={canvasRef}
                  className="max-h-[480px] w-auto max-w-full object-contain"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowOriginal((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                      showOriginal
                        ? 'border-[#4F6DF5] bg-[#4F6DF5]/20 text-white'
                        : 'border-white/10 bg-[#161E31] text-[#CBD5E1] hover:bg-[#1E2942]'
                    }`}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>{showOriginal ? 'Originale attivo' : 'Confronta originale'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      updateSlider('rotate', ((adjustments.rotate + 90) % 360) as PhotoAdjustments['rotate'])
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#161E31] px-3 py-1.5 text-xs text-[#CBD5E1] hover:bg-[#1E2942] cursor-pointer"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    <span>Ruota 90°</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => updateSlider('flipH', !adjustments.flipH)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#161E31] px-3 py-1.5 text-xs text-[#CBD5E1] hover:bg-[#1E2942] cursor-pointer"
                  >
                    <FlipHorizontal className="h-3.5 w-3.5" />
                    <span>Specchia</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setAdjustments(DEFAULT_ADJUSTMENTS);
                      setAiAnalysis(null);
                    }}
                    className="rounded-lg border border-white/10 bg-[#161E31] px-3 py-1.5 text-xs text-[#9BAAC4] hover:text-white cursor-pointer"
                  >
                    Ripristina
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleDownloadEdited}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#4F6DF5] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#5F7BFF] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Scarica JPG</span>
                </button>
              </div>
            </>
          )}
        </section>

        {/* AI Photo Engine Controls */}
        <section className="lg:col-span-5 rounded-2xl border border-white/10 bg-[#121826] p-5 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-[#EDF1FA]">
              Direzione fotografica AI
            </h3>
            <p className="mt-1 text-xs text-[#9BAAC4]">
              Descrivi l’atmosfera, il taglio o le correzioni desiderate. NOVA analizzerà luce e colori della foto.
            </p>
          </div>

          <textarea
            rows={3}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="Es: Rendi la luce più calda come al tramonto, aumenta leggermente nitidezza e contrasto..."
            className="w-full rounded-xl border border-white/12 bg-[#0E1420] p-3.5 text-sm text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
          />

          <div className="flex flex-wrap gap-2">
            {[
              'Tramonto caldo mediterraneo',
              'Bianco e nero Leica ad alto contrasto',
              'Bilancia esposizione e nitidezza',
              'Ritaglio quadrato 1:1 con vignettatura',
            ].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setInstruction(preset);
                  if (sourceUrl) handleAnalyzeAndApply(preset);
                }}
                disabled={isProcessing}
                className="rounded-lg border border-white/8 bg-[#161E31] px-2.5 py-1.5 text-xs text-[#CBD5E1] hover:border-[#4F6DF5]/50 hover:text-white transition-colors cursor-pointer"
              >
                {preset}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => handleAnalyzeAndApply()}
            disabled={isProcessing || !sourceUrl}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#4F6DF5] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#5F7BFF] disabled:opacity-50 transition-colors cursor-pointer"
          >
            {isProcessing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Wand2 className="h-4 w-4" />
            )}
            <span>{isProcessing ? 'Analisi in corso...' : 'Elabora fotografia con AI'}</span>
          </button>

          {errorMsg && (
            <p className="rounded-xl border border-red-500/35 bg-red-950/40 px-3.5 py-2.5 text-xs text-red-200">
              {errorMsg}
            </p>
          )}

          {aiAnalysis?.explanation && (
            <div className="rounded-xl border border-[#4F6DF5]/35 bg-[#18233E] p-4 space-y-1">
              {aiAnalysis.presetName && (
                <p className="text-xs font-semibold text-[#8CA4FF]">{aiAnalysis.presetName}</p>
              )}
              <p className="text-xs leading-relaxed text-[#E2E8F0]">{aiAnalysis.explanation}</p>
            </div>
          )}

          {/* Manual Fine Tuning */}
          <div className="border-t border-white/8 pt-4">
            <button
              type="button"
              onClick={() => setShowSliders((s) => !s)}
              className="flex w-full items-center justify-between text-sm font-medium text-[#CBD5E1] hover:text-white cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-[#8CA4FF]" />
                <span>Regolazione fine manuale</span>
              </span>
              <span className="text-xs text-[#9BAAC4]">{showSliders ? 'Nascondi' : 'Mostra'}</span>
            </button>

            {showSliders && (
              <div className="mt-4 space-y-3 text-xs">
                <div>
                  <label className="flex justify-between text-[#9BAAC4]">
                    <span>Formato ritaglio</span>
                    <span className="font-mono text-[#EDF1FA]">{adjustments.cropRatio}</span>
                  </label>
                  <select
                    value={adjustments.cropRatio}
                    onChange={(e) => updateSlider('cropRatio', e.target.value)}
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#0E1420] px-3 py-1.5 text-xs text-[#EDF1FA]"
                  >
                    <option value="original">Originale</option>
                    <option value="1:1">1:1 Quadrato</option>
                    <option value="4:3">4:3 Classico</option>
                    <option value="16:9">16:9 Panoramico</option>
                    <option value="3:4">3:4 Verticale</option>
                  </select>
                </div>

                {(
                  [
                    ['brightness', 'Luminosità', -60, 60],
                    ['contrast', 'Contrasto', -60, 60],
                    ['saturation', 'Saturazione', -100, 100],
                    ['warmth', 'Temperatura colore', -60, 60],
                    ['sharpen', 'Nitidezza', 0, 100],
                    ['vignette', 'Vignettatura', 0, 100],
                    ['grayscale', 'Bianco e nero', 0, 100],
                    ['sepia', 'Seppia', 0, 100],
                  ] as const
                ).map(([key, label, min, max]) => (
                  <div key={key}>
                    <div className="flex justify-between text-[#9BAAC4]">
                      <span>{label}</span>
                      <span className="font-mono tabular-nums text-[#EDF1FA]">
                        {adjustments[key]}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      value={adjustments[key]}
                      onChange={(e) => updateSlider(key, Number(e.target.value))}
                      className="mt-1 w-full accent-[#4F6DF5]"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
