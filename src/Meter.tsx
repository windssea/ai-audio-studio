import { useEffect, useRef, useState } from "react";
import { Transport } from "./player";
export function Meter({
  player,
  playing,
}: {
  player: Transport;
  playing: boolean;
}) {
  const [db, D] = useState(-90);
  const samples = useRef(new Float32Array(256));
  useEffect(() => {
    if (!playing) {
      D(-90);
      return;
    }
    const id = setInterval(() => {
      const a = player.analyser;
      if (!a) return;
      a.getFloatTimeDomainData(samples.current);
      let peak = 0;
      for (const v of samples.current) peak = Math.max(peak, Math.abs(v));
      D(Math.max(-90, 20 * Math.log10(peak || 0.00001)));
    }, 70);
    return () => clearInterval(id);
  }, [player, playing]);
  return (
    <span className="meter" aria-label="输出峰值">
      <span>
        输出 <em>{db <= -90 ? "−∞" : db.toFixed(1)} dBFS</em>
      </span>
      <i>
        <b style={{ width: Math.max(0, ((db + 60) / 60) * 100) + "%" }} />
      </i>
    </span>
  );
}
