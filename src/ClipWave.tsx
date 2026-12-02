import { memo, useEffect, useMemo, useState } from "react";
import { loadWaveformData } from "@waveform-playlist/browser";
import { Channel } from "@waveform-playlist/ui-components";
import type { Peaks } from "@waveform-playlist/core";

type SourcePeaks = Awaited<ReturnType<typeof loadWaveformData>>;
const pending = new Map<string, Promise<SourcePeaks>>();
function load(id: string) {
  let task = pending.get(id);
  if (!task) {
    task = loadWaveformData("/api/assets/" + id + "/peaks.dat").catch((err) => {
      pending.delete(id);
      throw err;
    });
    pending.set(id, task);
  }
  return task;
}
type Props = {
  asset: string;
  clip: string;
  track: string;
  sourceStart: number;
  sourceStop: number;
  scale: number;
  height: number;
  color: string;
};
export const ClipWave = memo(function ClipWave({
  asset,
  clip,
  track,
  sourceStart,
  sourceStop,
  scale,
  height,
  color,
}: Props) {
  const [source, S] = useState<SourcePeaks | null>(null),
    [error, E] = useState("");
  useEffect(() => {
    let active = true;
    S(null);
    E("");
    load(asset)
      .then((v) => {
        if (active) S(v);
      })
      .catch((e) => {
        if (active) E(String(e));
      });
    return () => {
      active = false;
    };
  }, [asset]);
  const data = useMemo<Peaks | null>(() => {
    if (!source || sourceStop <= sourceStart) return null;
    const count = Math.ceil((sourceStop - sourceStart) / scale);
    const peaks = new Int8Array(2 * count),
      channel = source.channel(0);
    for (let x = 0; x < count; x++) {
      const first = Math.floor((sourceStart + x * scale) / source.scale);
      const stop = Math.min(
        source.length,
        Math.ceil(
          Math.min(sourceStop, sourceStart + (x + 1) * scale) / source.scale,
        ),
      );
      let min = 0,
        max = 0;
      for (let i = first; i < stop; i++) {
        min = Math.min(min, channel.min_sample(i));
        max = Math.max(max, channel.max_sample(i));
      }
      peaks[2 * x] = min;
      peaks[2 * x + 1] = max;
    }
    return peaks;
  }, [source, sourceStart, sourceStop, scale]);
  return (
    <div
      className="clip-wave"
      data-wave-clip={clip}
      data-wave-track={track}
      data-source-start={sourceStart}
      data-source-stop={sourceStop}
      data-samples-per-pixel={scale}
      aria-hidden="true"
    >
      {error ? (
        <small title={error}>波形读取失败</small>
      ) : (
        data && (
          <Channel
            index={0}
            data={data}
            bits={8}
            length={data.length / 2}
            waveHeight={height}
            devicePixelRatio={window.devicePixelRatio || 1}
            transparentBackground
            drawMode="normal"
            waveFillColor={color}
          />
        )
      )}
    </div>
  );
});
