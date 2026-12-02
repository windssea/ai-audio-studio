import { useState } from "react";
import { X } from "lucide-react";
import { Doc, Op, Track } from "./types";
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
}: {
  doc: Doc;
  track?: Track;
  close: () => void;
  commit: (ops: Op[], revision: number) => Promise<void>;
}) {
  const [rev] = useState(doc.revision),
    [role, R] = useState(track?.role ?? "dialogue"),
    [name, N] = useState(track?.name ?? ""),
    [index, I] = useState(
      track
        ? doc.tracks.findIndex((t) => t.id === track.id) + 1
        : doc.tracks.length + 1,
    );
  const [error, E] = useState(""),
    [busy, B] = useState(false);
  const send = async (ops: Op[]) => {
    B(true);
    try {
      if (ops.length) await commit(ops, rev);
      close();
    } catch (e) {
      E((e as Error).message);
    } finally {
      B(false);
    }
  };
  return (
    <div className="scrim">
      <section
        className="dialog short"
        role="dialog"
        aria-label={track ? "音轨设置" : "添加音轨"}
      >
        <header>
          <h2>{track ? "音轨设置" : "添加音轨"}</h2>
          <button aria-label="关闭" onClick={close}>
            <X size={16} />
          </button>
        </header>
        <form
          className="dialog-body"
          onSubmit={(e) => {
            e.preventDefault();
            const trackName = name.trim() || roles[role];
            if (!track) {
              void send([{ type: "track.add", role, name: trackName }]);
              return;
            }
            const ops: Op[] = [];
            if (name !== track.name)
              ops.push({
                type: "track",
                id: track.id,
                set: { name: trackName },
              });
            if (index !== doc.tracks.findIndex((t) => t.id === track.id) + 1)
              ops.push({ type: "track.move", id: track.id, index: index - 1 });
            void send(ops);
          }}
        >
          <label>
            音轨名称
            <input
              autoFocus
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
                  value={track.id}
                  onFocus={(e) => e.target.select()}
                />
              </label>
            </>
          )}
          <div className="row">
            <button className="primary" disabled={busy}>
              {track ? "保存音轨" : "创建音轨"}
            </button>
            {track && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void send([{ type: "track.delete", id: track.id }])
                }
              >
                删除音轨（{doc.clips.filter((c) => c.track === track.id).length}{" "}
                个片段）
              </button>
            )}
          </div>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </form>
      </section>
    </div>
  );
}
