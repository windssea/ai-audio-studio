import { useState } from "react";
import { LoaderCircle, RefreshCw } from "lucide-react";
import { ApiError, Doc, Op, Track } from "./types";
import { ModalShell } from "./ModalShell";

export const roles: Record<string, string> = {
  dialogue: "对白",
  ambience: "环境音",
  foley: "拟音",
  sfx: "特效",
  bgm: "BGM",
  audio: "其他音频",
};

export function TrackDialog({
  doc,
  track,
  close,
  commit,
  notify,
}: {
  doc: Doc;
  track?: Track;
  close: () => void;
  commit: (
    ops: Op[],
    revision?: number,
    opts?: { silent?: boolean },
  ) => Promise<void>;
  notify: (s: string) => void;
}) {
  const [baseRev, setBaseRev] = useState(doc.revision);
  const [role, R] = useState(track?.role ?? "dialogue");
  const [name, N] = useState(track?.name ?? "");
  const [index, I] = useState(
    track
      ? doc.tracks.findIndex((t) => t.id === track.id) + 1
      : doc.tracks.length + 1,
  );
  const [gain, setGain] = useState(String(track?.gain ?? 0));
  const [pan, setPan] = useState(String(track?.pan ?? 0));
  const [error, E] = useState("");
  const [busy, B] = useState(false);
  const [conflictOps, setConflictOps] = useState<{
    ops: Op[];
    onSuccess?: () => void;
  } | null>(null);

  const liveRev = doc.revision;
  const clipCount = track
    ? doc.clips.filter((c) => c.track === track.id).length
    : 0;

  const send = async (
    ops: Op[],
    useRev = baseRev,
    onSuccess?: () => void,
  ) => {
    E("");
    setConflictOps(null);
    B(true);
    try {
      if (ops.length) await commit(ops, useRev, { silent: true });
      onSuccess?.();
      close();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setConflictOps({ ops, onSuccess });
      }
      E((e as Error).message);
    } finally {
      B(false);
    }
  };

  return (
    <ModalShell
      title={track ? "音轨设置" : "添加音轨"}
      close={close}
      short
    >
      <form
        className="dialog-body"
        onSubmit={(e) => {
          e.preventDefault();
          const trackName = name.trim() || roles[role];
          if (!track) {
            void send([{ type: "track.add", role, name: trackName }]);
            return;
          }
          const parsedGain = Number(gain);
          const parsedPan = Number(pan);
          if (
            !Number.isFinite(parsedGain) ||
            parsedGain < -96 ||
            parsedGain > 24
          ) {
            E("增益须位于 -96 到 +24 dB 之间");
            return;
          }
          if (!Number.isFinite(parsedPan) || parsedPan < -1 || parsedPan > 1) {
            E("声像须位于 -1 到 +1 之间");
            return;
          }
          const ops: Op[] = [];
          const setFields: Record<string, unknown> = {};
          if (trackName !== track.name) setFields.name = trackName;
          if (parsedGain !== track.gain) setFields.gain = parsedGain;
          if (parsedPan !== track.pan) setFields.pan = parsedPan;
          if (Object.keys(setFields).length) {
            ops.push({ type: "track", id: track.id, set: setFields });
          }
          const currentIdx = doc.tracks.findIndex((t) => t.id === track.id) + 1;
          if (index !== currentIdx) {
            ops.push({ type: "track.move", id: track.id, index: index - 1 });
          }
          void send(ops);
        }}
      >
        {liveRev > baseRev && !conflictOps && (
          <div className="rev-banner">
            <span>工程已同步至 r{liveRev}</span>
            <button
              type="button"
              onClick={() => setBaseRev(liveRev)}
            >
              采用最新 r{liveRev}
            </button>
          </div>
        )}
        <label>
          音轨名称
          <input
            data-autofocus
            autoComplete="off"
            spellCheck={false}
            value={name}
            onChange={(e) => N(e.target.value)}
            placeholder={roles[role]}
            maxLength={100}
          />
        </label>
        <label>
          音轨用途
          <select
            value={role}
            disabled={!!track}
            onChange={(e) => R(e.target.value)}
          >
            {Object.entries(roles).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        {track && (
          <>
            <div className="form-grid">
              <label>
                增益（dB）
                <input
                  type="number"
                  min={-96}
                  max={24}
                  step="0.5"
                  value={gain}
                  onChange={(e) => setGain(e.target.value)}
                  required
                />
              </label>
              <label>
                声像（−1 左 / +1 右）
                <input
                  type="number"
                  min={-1}
                  max={1}
                  step="0.05"
                  value={pan}
                  onChange={(e) => setPan(e.target.value)}
                  required
                />
              </label>
            </div>
            <label>
              排列位置
              <input
                type="number"
                min={1}
                max={doc.tracks.length}
                value={index}
                onChange={(e) => I(+e.target.value)}
                required
              />
            </label>
            <label>
              音轨 ID
              <input
                readOnly
                autoComplete="off"
                spellCheck={false}
                value={track.id}
                onFocus={(e) => e.target.select()}
              />
            </label>
          </>
        )}
        <div className="row">
          <button className="primary" disabled={busy}>
            {busy && <LoaderCircle size={14} className="spin" aria-hidden="true" />}
            {track ? "保存音轨" : "创建音轨"}
          </button>
          {track && (
            <button
              type="button"
              className="danger-btn"
              disabled={busy}
              onClick={() =>
                void send(
                  [{ type: "track.delete", id: track.id }],
                  baseRev,
                  () =>
                    notify(
                      clipCount > 0
                        ? `已删除音轨「${track.name}」及 ${clipCount} 个片段，按 Ctrl+Z 撤销`
                        : `已删除音轨「${track.name}」，按 Ctrl+Z 撤销`,
                    ),
                )
              }
            >
              删除音轨（{clipCount} 个片段）
            </button>
          )}
        </div>
        {error && (
          <div className="error-box">
            <p role="alert" className="error">
              {error}
            </p>
            {conflictOps && (
              <button
                type="button"
                className="retry-btn"
                disabled={busy}
                onClick={() => {
                  const latest = doc.revision;
                  setBaseRev(latest);
                  void send(conflictOps.ops, latest, conflictOps.onSuccess);
                }}
              >
                <RefreshCw size={13} aria-hidden="true" />
                按最新 r{liveRev} 重试
              </button>
            )}
          </div>
        )}
      </form>
    </ModalShell>
  );
}
