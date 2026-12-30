import { useEffect } from "react";
import { toggleSidebar, toggleWholeSession } from "../commands.ts";
import { lapTime, signed } from "../i18n/format.ts";
import { addTile, configureTile } from "../layout/edit.ts";
import { tiles } from "../layout/tree.ts";
import { useTileDrag, Workbench } from "../layout/workbench.tsx";
import { choose } from "../parts/chooser.tsx";
import { Icon } from "../parts/icons.tsx";
import { openMenu } from "../parts/menu.tsx";
import { lapColour } from "../plot/colours.ts";
import { ahead } from "../service/ahead.ts";
import { ask, saveAs } from "../service/client.ts";
import { bestLap, duration, type LapRef, rivals, sameLap } from "../state/laps.ts";
import {
  attempt,
  currentWorkbook,
  lapOf,
  load,
  show,
  text,
  toggleLap,
  useStudio,
  useText,
} from "../state/studio.ts";
import { channelChoices } from "../tiles/channels.ts";
import { useLaps } from "../tiles/hooks.ts";
import { type KindName, kindNames, kindOf } from "../tiles/registry.ts";
import { dayText, sessionTitle } from "./names.ts";

export async function exportCsv(lap: LapRef) {
  const path = await saveAs(`${lap.session}-${lap.lap}.csv`);
  if (!path) return;
  const channels = channelChoices(false).map((it): [string, string] => [it.id, it.text]);
  await attempt(ask({ do: "export_csv", id: lap.session, lap: lap.lap, channels, path }));
}

/** The best lap of every session on the same track, to compare with. */
export async function chooseReference() {
  const { sessions, session } = useStudio.getState();
  const track = session && sessions[session]?.track;
  const words = text();
  const choices = rivals(Object.values(sessions), track).map((it) => ({
    id: it.id,
    text: `${lapTime(Math.min(...it.laps))}  ${sessionTitle(it)}`,
    hint: `${it.simulated ? `${words.library.simulated} · ` : ""}${dayText(it.created)}`,
  }));
  const id = await choose(words.laps.compareWith, choices);
  if (!id) return;
  const detail = await attempt(load(id));
  const lap = bestLap(detail);
  if (lap !== null) useStudio.setState({ reference: { session: id, lap } });
}

function LapPanel() {
  const words = useText();
  const session = useStudio((state) => (state.session ? state.sessions[state.session] : undefined));
  const sessions = useStudio((state) => state.sessions);
  const detail = useStudio((state) => (state.session ? state.details[state.session] : undefined));
  const reference = useStudio((state) => state.reference);
  const chosen = useStudio((state) => state.laps);
  const shown = useLaps();
  if (!session) return null;
  const best = bestLap(detail);
  const bestTime = detail?.laps.find((it) => it.number === best);
  const activeRef = reference ?? (best !== null ? { session: session.id, lap: best } : null);
  const refLap = activeRef ? lapOf(useStudio.getState(), activeRef) : undefined;
  const refSession = activeRef ? sessions[activeRef.session] : undefined;
  const other = activeRef && activeRef.session !== session.id;
  const refBase = refLap ?? bestTime;
  const whole: LapRef = { session: session.id, lap: 0 };
  const isWhole = chosen.some((it) => sameLap(it, whole));

  const openRefMenu = (target: Element) => {
    openMenu(target, [
      {
        text: words.laps.sessionBest,
        colour: !reference ? "var(--accent)" : undefined,
        do: () => useStudio.setState({ reference: null }),
      },
      ...(detail && detail.laps.length > 0 ? ["line" as const] : []),
      ...(detail?.laps ?? []).map((lap) => {
        const ref: LapRef = { session: session.id, lap: lap.number };
        const isCurrent = reference !== null && sameLap(reference, ref);
        return {
          text: `${words.common.lap} ${lap.number}`,
          key: lapTime(duration(lap)),
          colour: isCurrent ? "var(--accent)" : undefined,
          do: () => useStudio.setState({ reference: ref }),
        };
      }),
      "line",
      { text: `${words.laps.otherSessions}…`, do: () => void chooseReference() },
    ]);
  };

  return (
    <aside className="panel">
      <div className="row">
        <div className="grow" style={{ minWidth: 0 }}>
          <h2>{sessionTitle(session)}</h2>
          <p className="quiet">
            {dayText(session.created)}{" "}
            {session.simulated && <span className="tag">{words.library.simulated}</span>}
          </p>
        </div>
        <button
          type="button"
          className="button plain narrow-only"
          aria-label={words.view.sidebar}
          onClick={toggleSidebar}
        >
          <Icon name="close" size={14} />
        </button>
      </div>

      {activeRef && (
        <div className="ref-card">
          <div className="ref-card-top">
            <span>
              {words.laps.reference.slice(0, 3).toUpperCase()} · {words.common.lap} {activeRef.lap}
            </span>
            <button
              type="button"
              className="ref-change-btn"
              title={`${words.laps.compareWith} (R)`}
              onClick={(event) => openRefMenu(event.currentTarget)}
            >
              <span>{words.laps.changeRef}</span>
              <Icon name="down" size={11} />
            </button>
          </div>
          <div className="ref-card-main">
            <b className="figure ref-card-time">{lapTime(refLap ? duration(refLap) : null)}</b>
            <span className="quiet ref-card-source">
              {!reference
                ? words.laps.sessionBest
                : other && refSession
                  ? `${sessionTitle(refSession)} · ${dayText(refSession.created)}`
                  : `${words.common.lap} ${activeRef.lap}`}
            </span>
          </div>
        </div>
      )}

      <div className="laplist-head">
        <span className="label">
          {words.common.laps} ({detail?.laps.length ?? 0})
        </span>
        <button
          type="button"
          className="tile-chip toggle"
          aria-pressed={isWhole}
          title={`${words.laps.whole} (W)`}
          onClick={toggleWholeSession}
        >
          {words.laps.whole}
        </button>
      </div>

      <div className="laplist">
        {detail?.laps.map((lap) => {
          const ref: LapRef = { session: session.id, lap: lap.number };
          const on = shown.find((it) => sameLap(it, ref));
          const colour = on && `var(--${lapColour(on.colour)})`;
          const isRef = activeRef !== null && sameLap(activeRef, ref);
          const off = refBase ? duration(lap) - duration(refBase) : 0;
          return (
            <div
              key={lap.number}
              className="lap-row"
              data-active={on !== undefined || undefined}
              onPointerEnter={() => ahead.lap(ref)}
              onContextMenu={(event) => {
                event.preventDefault();
                openMenu(event, [
                  {
                    text: words.laps.useAsReference,
                    do: () => useStudio.setState({ reference: ref }),
                  },
                  { text: words.laps.exportCsv, do: () => void exportCsv(ref) },
                ]);
              }}
            >
              <button
                type="button"
                className="lap-check"
                aria-label={words.laps.toggleOverlay}
                aria-pressed={on !== undefined}
                title={words.laps.toggleOverlay}
                style={colour ? { background: colour, borderColor: colour } : undefined}
                onClick={() => toggleLap(ref)}
              />
              <button
                type="button"
                className="lap-main-btn"
                onClick={(event) => {
                  const more = event.ctrlKey || event.metaKey || event.shiftKey;
                  if (more) toggleLap(ref);
                  else show([ref]);
                }}
              >
                <span className="off">{lap.number}</span>
                <span style={{ color: lap.number === best ? "var(--lap-0)" : undefined }}>
                  {lapTime(duration(lap))}
                </span>
              </button>
              <span className="lap-right">
                {isRef ? (
                  <span className="tag">{words.laps.reference.slice(0, 3).toUpperCase()}</span>
                ) : (
                  <>
                    <span className="off lap-delta-text">
                      {lap.number === best && !other ? words.laps.best : signed(off, 2)}
                    </span>
                    <button
                      type="button"
                      className="lap-ref-btn"
                      title={words.laps.useAsReference}
                      onClick={() => useStudio.setState({ reference: ref })}
                    >
                      {words.laps.setRef}
                    </button>
                  </>
                )}
              </span>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        className="button compare-btn"
        title={`${words.laps.compareWith} (R)`}
        onClick={() => void chooseReference()}
      >
        <Icon name="plus" size={13} />
        <span className="grow" style={{ textAlign: "left" }}>
          {words.laps.otherSessions}
        </span>
      </button>
    </aside>
  );
}

function KindButton({ name }: { name: KindName }) {
  const words = useText();
  const drag = useTileDrag({ kind: name });
  const icon = kindOf(name)?.icon;
  return (
    <button
      type="button"
      className="button"
      style={{ justifyContent: "flex-start", touchAction: "none" }}
      {...drag.handlers}
      onClick={() => !drag.wasDragged() && addTile(name)}
    >
      {icon && <Icon name={icon} size={16} />} {words.tiles[name]}
    </button>
  );
}

function EditPanel() {
  const words = useText();
  const selected = useStudio((state) => {
    const { sheets } = currentWorkbook(state);
    const sheet = sheets.find((it) => it.id === state.sheet) ?? sheets[0];
    return tiles(sheet?.layout ?? null).find((it) => it.id === state.selected);
  });
  const kind = selected && kindOf(selected.type);
  return (
    <aside className="panel">
      <span className="label">{words.layout.addTile}</span>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 6 }}>
        {kindNames.map((it) => (
          <KindButton key={it} name={it} />
        ))}
      </div>
      <hr className="sep" />
      {selected && kind ? (
        <>
          <span className="label">{words.tiles[selected.type as KindName]}</span>
          {kind.Options && (
            <kind.Options
              key={selected.id}
              settings={selected.settings}
              configure={(change) => configureTile(selected.id, change)}
            />
          )}
        </>
      ) : (
        <p className="quiet">{words.layout.selectHint}</p>
      )}
    </aside>
  );
}

export function LapsScreen() {
  const words = useText();
  const session = useStudio((state) => state.session);
  const loaded = useStudio((state) => (session ? state.details[session] !== undefined : false));
  const editing = useStudio((state) => state.editing);
  const sidebarOpen = useStudio((state) => state.sidebarOpen);
  const layout = useStudio((state) => {
    const { sheets } = currentWorkbook(state);
    return (sheets.find((it) => it.id === state.sheet) ?? sheets[0])?.layout ?? null;
  });
  useEffect(() => ahead.watch(), []);
  if (!session) {
    return (
      <div className="empty">
        <span>{words.laps.choose}</span>
        <button
          type="button"
          className="button main"
          onClick={() => useStudio.setState({ screen: "library" })}
        >
          {words.screens.library}
        </button>
      </div>
    );
  }
  return (
    <div className={editing ? "laps editing" : sidebarOpen ? "laps" : "laps collapsed"}>
      {!editing && sidebarOpen && <LapPanel />}
      {loaded ? <Workbench layout={layout} /> : <div />}
      {editing && <EditPanel />}
    </div>
  );
}
