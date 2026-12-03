import { RATE, Doc, duration } from "./types";
type Slice = { start: number; at: number; stop: number; rate: number };
export class Transport {
  context?: AudioContext;
  analyser?: AnalyserNode;
  private nodes = new Set<AudioBufferSourceNode>();
  private epoch = 0;
  private slices: Slice[] = [];
  private cache = new Map<string, AudioBuffer>();
  private cursor = 0;
  private raf = 0;
  active = false;
  position = 0;
  playbackRate = 1;
  onFrame: (s: number) => void = () => {};
  onState: (s: string) => void = () => {};
  onError: (s: string) => void = () => {};
  stop() {
    this.epoch++;
    this.active = false;
    cancelAnimationFrame(this.raf);
    for (const n of this.nodes) {
      try {
        n.stop();
      } catch {}
      n.disconnect();
    }
    this.nodes.clear();
    this.slices = [];
    this.onState("暂停");
  }
  seek(sample: number) {
    this.position = sample;
    this.onFrame(sample);
  }
  async play(
    d: Doc,
    start: number,
    loop: [number, number] | null,
    original: string,
    rate = 1,
  ) {
    this.stop();
    const epoch = this.epoch;
    const speed = Number.isFinite(rate) && rate > 0 ? rate : 1;
    this.playbackRate = speed;
    const limit = loop?.[1] ?? duration(d);
    if (limit < 1) return;
    if (start >= limit || (loop && start < loop[0])) start = loop?.[0] ?? 0;
    this.active = true;
    this.onState("缓冲");
    this.seek(start);
    try {
      this.context ??= new AudioContext({ sampleRate: RATE });
      const ctx = this.context;
      await ctx.resume();
      if (!this.analyser) {
        this.analyser = ctx.createAnalyser();
        this.analyser.fftSize = 256;
        this.analyser.connect(ctx.destination);
      }
      let next = start;
      let nextAt = 0;
      let pending = false;
      let finished = false;
      const schedule = async () => {
        if (pending || finished || epoch !== this.epoch) return;
        pending = true;
        try {
          while (
            epoch === this.epoch &&
            (!nextAt || nextAt - ctx.currentTime < 5.5) &&
            this.slices.length < 8
          ) {
            const count = Math.min(4 * RATE, limit - next);
            if (count <= 0) break;
            const url =
              "/api/projects/" +
              d.id +
              "/preview?" +
              new URLSearchParams({
                revision: String(d.revision),
                start: String(next),
                count: String(count),
                original,
              });
            let audio = this.cache.get(url);
            if (!audio) {
              const r = await fetch(url);
              if (!r.ok) throw Error((await r.json()).detail);
              audio = await ctx.decodeAudioData(await r.arrayBuffer());
              if (epoch !== this.epoch) return;
              if (this.cache.size >= 8)
                this.cache.delete(this.cache.keys().next().value!);
              this.cache.set(url, audio);
            }
            if (epoch !== this.epoch) return;
            const at = Math.max(nextAt, ctx.currentTime + 0.025);
            const n = ctx.createBufferSource();
            n.buffer = audio;
            n.playbackRate.value = speed;
            n.connect(this.analyser!);
            this.nodes.add(n);
            n.onended = () => {
              n.disconnect();
              this.nodes.delete(n);
            };
            n.start(at);
            nextAt = at + count / (RATE * speed);
            this.slices.push({ at, start: next, stop: nextAt, rate: speed });
            next += count;
            if (next >= limit) {
              if (loop) next = loop[0];
              else {
                finished = true;
                break;
              }
            }
          }
        } catch (e) {
          if (epoch === this.epoch) {
            this.stop();
            this.onError(String(e));
          }
        } finally {
          pending = false;
        }
      };
      const frame = () => {
        if (epoch !== this.epoch) return;
        const now = ctx.currentTime;
        this.slices = this.slices.filter((s) => s.stop > now);
        const active = this.slices.find((s) => s.at <= now);
        if (active) {
          this.cursor = Math.min(
            limit,
            Math.floor(active.start + (now - active.at) * RATE * active.rate),
          );
          this.position = this.cursor;
          this.onFrame(this.cursor);
          this.onState("播放");
        } else if (finished && !this.slices.length) {
          this.stop();
          this.seek(limit);
          return;
        } else this.onState("缓冲");
        void schedule();
        this.raf = requestAnimationFrame(frame);
      };
      frame();
    } catch (e) {
      if (epoch === this.epoch) {
        this.stop();
        this.onError(String(e));
      }
    }
  }
}
