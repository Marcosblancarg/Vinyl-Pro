import { CutTrackInput, cutRecord } from '../dsp/cut.ts';

interface LatheRequest {
  id: number;
  tracks: CutTrackInput[];
  sampleRate: number;
  albumTitle?: string;
  seamless?: boolean;
  flip?: boolean;
  maxSideSec?: number;
}

self.onmessage = (ev: MessageEvent<LatheRequest>) => {
  const { id, tracks, sampleRate, albumTitle, seamless, flip, maxSideSec } = ev.data;
  try {
    const rec = cutRecord(tracks, sampleRate, {
      albumTitle,
      maxSideSec,
      onProgress: (pct, stage) => {
        self.postMessage({ type: 'progress', id, pct, stage, seamless: !!seamless, flip: !!flip });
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
      { type: 'done', id, record: rec, seamless: !!seamless, flip: !!flip },
      uniqueTransfers
    );
  } catch (err) {
    self.postMessage({
      type: 'error',
      id,
      seamless: !!seamless,
      flip: !!flip,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
