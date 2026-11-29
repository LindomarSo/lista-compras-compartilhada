import { Injectable } from '@angular/core';
import { priceCandidates, unitPriceCandidates } from '../models/price-candidates.ts';

@Injectable({ providedIn: 'root' })
export class LabelOcr {
  async recognize(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<number[]> {
    const { default: { createWorker, PSM } } = await import('tesseract.js');
    if (signal.aborted) throw new Error('Leitura interrompida.');
    const assets = new URL('./ocr/', document.baseURI);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(25000)]);
    let interrupt: () => void = () => {};
    const interrupted = new Promise<never>((_, reject) => {
      interrupt = () => reject(new Error('Leitura interrompida.'));
      deadline.addEventListener('abort', interrupt, { once: true });
    });
    let returned = false;
    const engine = Promise.resolve().then(() => createWorker('por', 1, {
      workerPath: new URL('worker.min.js', assets).href,
      corePath: assets.href,
      langPath: assets.href,
      workerBlobURL: false,
      errorHandler: () => interrupt(),
    }));
    void engine.then(worker => { if (returned) void worker.terminate(); }, () => {});
    let worker: Awaited<typeof engine> | undefined;
    try {
      worker = await Promise.race([engine, interrupted]);
      await Promise.race([worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT }), interrupted]);
      const { data } = await Promise.race([worker.recognize(canvas), interrupted]);
      const candidates = priceCandidates(data.text);
      if (candidates.length === 1 || unitPriceCandidates(data.text).length > 1) return candidates;

      const enlarged = document.createElement('canvas');
      enlarged.width = canvas.width * 2;
      enlarged.height = canvas.height * 2;
      const context = enlarged.getContext('2d');
      if (!context) return candidates;

      try {
        context.drawImage(canvas, 0, 0, enlarged.width, enlarged.height);
        await Promise.race([worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK }), interrupted]);
        const retry = await Promise.race([worker.recognize(enlarged), interrupted]);
        const unitPrices = unitPriceCandidates(retry.data.text);
        const [unitPrice] = unitPrices;
        return unitPrices.length === 1 && unitPrice !== undefined && (!candidates.length || candidates.includes(unitPrice))
          ? unitPrices : candidates;
      } finally {
        enlarged.width = 0;
      }
    } finally {
      returned = true;
      deadline.removeEventListener('abort', interrupt);
      if (worker) await worker.terminate();
    }
  }
}
