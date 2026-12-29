import { useCallback, useEffect, useRef, useState } from "react";
import { kilometres, lapTime } from "../i18n/format.ts";
import { Switch } from "../parts/fields.tsx";
import { Dialog } from "../parts/menu.tsx";
import { ask, reasonOf } from "../service/client.ts";
import type { CloudInfo, CloudRecording } from "../service/types.ts";
import { attempt, describe, notify, open, text, useStudio, useText } from "../state/studio.ts";
import { clockText, dayText } from "./names.ts";

type Scope = "mine" | "shared" | "public";

/** How often it looks whether somebody typed the code, in milliseconds. */
const LOOK = 3000;
/** Codes work for ten minutes. */
const PATIENCE = 10 * 60_000;
/** After the last key, before it searches. */
const TYPING = 350;

const isLink = (text: string) => /^\s*\S+:\/\/\S+#\S+\s*$/.test(text);

function keep(cloud: CloudInfo) {
  useStudio.setState({ cloud });
}

/** What went wrong. Its texts are about a server, not about a device. */
function problemOf(error: unknown): string {
  const reason = reasonOf(error);
  const { cloud } = text();
  if (reason.kind === "device") {
    if (reason.detail === "unreachable") return cloud.unreachable;
    if (reason.detail === "not_allowed") {
      // Its owner signed this computer out, on the phone.
      const now = useStudio.getState().cloud;
      if (now) keep({ ...now, account: null });
      return cloud.signedOut;
    }
  }
  if (reason.kind === "not_a_recording") return cloud.incomplete;
  return describe(reason);
}

/** Copies a recording into the library, and gives the session. */
async function copy(
  id: string,
  progress: (part: number) => void,
  stopped: () => boolean,
): Promise<string | null> {
  while (!stopped()) {
    const { done, total, session } = await ask({ do: "cloud_copy", id });
    if (session) return session;
    progress(done / Math.max(1, total));
  }
  return null;
}

function Row({
  it,
  part,
  busy,
  onCopy,
}: {
  it: CloudRecording;
  part: number | null;
  busy: boolean;
  onCopy: () => void;
}) {
  const words = useText();
  const there = useStudio((state) => (it.copied && state.sessions[it.copied] ? it.copied : null));
  const about = [
    it.by,
    it.track,
    it.vehicle,
    it.distance > 0 ? kilometres(it.distance) : null,
  ].filter(Boolean);
  return (
    <div className="cloud-row">
      <div className="grow">
        <b>{it.name || it.track || words.library.noTrack}</b>
        <span className="quiet">
          {dayText(it.created)} {clockText(it.created)}
        </span>
        <span className="quiet">{about.join(" · ")}</span>
      </div>
      <span className="figure">{it.best === null ? "" : lapTime(it.best)}</span>
      {part !== null ? (
        <div className="progress">
          <i style={{ width: `${part * 100}%` }} />
        </div>
      ) : there ? (
        <button type="button" className="button" onClick={() => void open(there)}>
          {words.cloud.open}
        </button>
      ) : (
        <button
          type="button"
          className="button"
          disabled={busy || it.coming}
          title={it.coming ? words.cloud.incomplete : undefined}
          onClick={onCopy}
        >
          {words.devices.copy}
        </button>
      )}
    </div>
  );
}

function Browser({ title, onClose }: { title: string; onClose: () => void }) {
  const words = useText();
  const [scope, setScope] = useState<Scope>("mine");
  const [typed, setTyped] = useState("");
  const [found, setFound] = useState<CloudRecording[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [copying, setCopying] = useState<{ id: string; part: number } | null>(null);
  const closed = useRef(false);
  /** Only the answer to the last question counts. */
  const asked = useRef(0);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);

  const wanted = isLink(typed) ? "" : typed.trim();
  const look = useCallback(
    async (from: string | null) => {
      asked.current += 1;
      const mine = asked.current;
      setProblem(null);
      try {
        const page = await ask({ do: "cloud_recordings", scope, text: wanted, from });
        if (mine !== asked.current) return;
        setFound((before) => [...(from ? (before ?? []) : []), ...page.recordings]);
        setNext(page.next);
      } catch (error) {
        if (mine === asked.current) setProblem(problemOf(error));
      }
    },
    [scope, wanted],
  );
  useEffect(() => {
    const timer = window.setTimeout(() => void look(null), wanted ? TYPING : 0);
    return () => window.clearTimeout(timer);
  }, [look, wanted]);

  const get = async (id: string, thenOpen: boolean) => {
    setCopying({ id, part: 0 });
    setProblem(null);
    try {
      const session = await copy(
        id,
        (part) => setCopying({ id, part }),
        () => closed.current,
      );
      if (session) {
        setFound((before) =>
          (before ?? []).map((it) => (it.id === id ? { ...it, copied: session } : it)),
        );
        if (thenOpen) void open(session);
      }
    } catch (error) {
      if (closed.current) notify(problemOf(error), true);
      else setProblem(problemOf(error));
    }
    setCopying(null);
  };
  const follow = async () => {
    setProblem(null);
    try {
      const id = await ask({ do: "cloud_follow", link: typed.trim() });
      setTyped("");
      setScope("shared");
      await get(id, true);
    } catch (error) {
      setProblem(problemOf(error));
    }
  };

  return (
    <Dialog title={title} onClose={onClose} className="dialog wide-dialog">
      <div className="row">
        <Switch
          value={scope}
          options={[
            ["mine", words.cloud.mine],
            ["shared", words.cloud.shared],
            ["public", words.cloud.public],
          ]}
          onChange={(it) => {
            setFound(null);
            setNext(null);
            setScope(it);
          }}
          label={title}
        />
        <input
          className="input grow"
          value={typed}
          placeholder={words.cloud.search}
          aria-label={words.cloud.search}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && isLink(typed) && !copying) void follow();
          }}
        />
        {isLink(typed) && (
          <button
            type="button"
            className="button main"
            disabled={copying !== null}
            onClick={() => void follow()}
          >
            {words.cloud.open}
          </button>
        )}
      </div>
      {problem && <p className="bad">{problem}</p>}
      <div className="cloud-list">
        {(found ?? []).map((it) => (
          <Row
            key={it.id}
            it={it}
            part={copying?.id === it.id ? copying.part : null}
            busy={copying !== null}
            onCopy={() => void get(it.id, false)}
          />
        ))}
        {found?.length === 0 && !problem && <p className="quiet">{words.palette.nothing}</p>}
      </div>
      {next && (
        <button type="button" className="button" onClick={() => void look(next)}>
          {words.cloud.more}
        </button>
      )}
    </Dialog>
  );
}

/** The recordings that people keep on a server, and what others share. */
export function CloudCard() {
  const words = useText();
  const cloud = useStudio((state) => state.cloud);
  const [code, setCode] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const account = cloud?.account ?? null;

  useEffect(() => {
    if (!code) return;
    const begun = Date.now();
    let timer = 0;
    const look = async () => {
      const now = await ask({ do: "cloud_account" }).catch(() => null);
      if (timer < 0) return;
      if (now) keep(now);
      if (now?.account != null || Date.now() - begun > PATIENCE) setCode(null);
      else timer = window.setTimeout(look, LOOK);
    };
    timer = window.setTimeout(look, LOOK);
    return () => {
      window.clearTimeout(timer);
      timer = -1;
    };
  }, [code]);

  if (!cloud) return null;
  const signIn = async () => {
    setBusy(true);
    setProblem(null);
    try {
      setCode(await ask({ do: "cloud_sign_in" }));
    } catch (error) {
      setProblem(problemOf(error));
    }
    setBusy(false);
  };
  const signOut = async () => {
    const now = await attempt(ask({ do: "cloud_sign_out" }));
    if (now) keep(now);
  };
  return (
    <div className="card">
      <div className="row">
        <div className="grow" style={{ minWidth: 0 }}>
          <h3>{cloud.title}</h3>
          <span className="quiet">{account ?? words.cloud.hint}</span>
        </div>
        {account !== null && (
          <button type="button" className="button plain" onClick={() => void signOut()}>
            {words.cloud.signOut}
          </button>
        )}
      </div>
      {problem && <p className="bad">{problem}</p>}
      {account !== null ? (
        <button type="button" className="button main" onClick={() => setBrowsing(true)}>
          {words.cloud.browse}
        </button>
      ) : code ? (
        <>
          <div className="code">{`${code.slice(0, 4)} ${code.slice(4)}`}</div>
          <p className="quiet">{words.cloud.code}</p>
          <button type="button" className="button" onClick={() => setCode(null)}>
            {words.common.cancel}
          </button>
        </>
      ) : (
        <button type="button" className="button" disabled={busy} onClick={() => void signIn()}>
          {words.cloud.signIn}
        </button>
      )}
      {browsing && account !== null && (
        <Browser title={cloud.title} onClose={() => setBrowsing(false)} />
      )}
    </div>
  );
}
