import { cutRecord } from '../dsp/cut.ts';

interface LatheRequest {
  id: number;
  L: Float32Array;
  R: Float32Array;
  sampleRate: number;
  title: string;
}

self.onmessage = (ev: MessageEvent<LatheRequest>) => {
  const { id, L, R, sampleRate, title } = ev.data;
  try {
    const rec = cutRecord([{ L, R, title }], sampleRate, {
      onProgress: (pct, stage) => {
        self.postMessage({ type: 'progress', id, pct, stage });
      },
    });

    const transfers: ArrayBuffer[] = [
      rec.vinylL.buffer as ArrayBuffer,
      rec.vinylR.buffer as ArrayBuffer,
      rec.refL.buffer as ArrayBuffer,
      rec.refR.buffer as ArrayBuffer,
      rec.rTab.buffer as ArrayBuffer,
      rec.vis.data.buffer as ArrayBuffer,
    ];
    const uniqueTransfers = Array.from(new Set(transfers));
    (self as unknown as Worker).postMessage(
      { type: 'done', id, record: rec },
      uniqueTransfers
    );
  } catch (err) {
    self.postMessage({
      type: 'error',
      id,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
