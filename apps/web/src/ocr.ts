export type OcrProgress = { status: string; progress: number };

export type OcrResult = { text: string };

export type OcrArea = { x: number; y: number; w: number; h: number };

function clampArea(area: OcrArea, width: number, height: number): OcrArea | null {
  const x = Math.max(0, Math.min(width, Math.round(area.x)));
  const y = Math.max(0, Math.min(height, Math.round(area.y)));
  const w = Math.max(1, Math.min(width - x, Math.round(area.w)));
  const h = Math.max(1, Math.min(height - y, Math.round(area.h)));
  if (w < 8 || h < 8) return null;
  return { x, y, w, h };
}

export async function extractTextFromCanvas(
  source: HTMLCanvasElement,
  area: OcrArea | null,
  onProgress?: (value: OcrProgress) => void,
): Promise<OcrResult> {
  const crop = area ? clampArea(area, source.width, source.height) : { x: 0, y: 0, w: source.width, h: source.height };
  if (!crop) throw new Error('ocr-area');
  const canvas = document.createElement('canvas');
  canvas.width = crop.w;
  canvas.height = crop.h;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('ocr-unavailable');
  context.drawImage(source, crop.x, crop.y, crop.w, crop.h, 0, 0, crop.w, crop.h);
  try {
    const { createWorker } = await import('tesseract.js');
    const worker = await createWorker('eng+ara', 1, {
      logger: message => {
        if (onProgress && typeof message?.status === 'string') onProgress({ status: message.status, progress: Number(message.progress || 0) });
      },
    });
    try {
      const result = await worker.recognize(canvas);
      return { text: String(result?.data?.text || '').trim() };
    } finally {
      await worker.terminate();
    }
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
