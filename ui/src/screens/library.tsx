import { useCallback, useEffect, useMemo, useState } from "react";
import { hasOverlay, typing } from "../commands.ts";
import { kilometres, lapTime, number } from "../i18n/format.ts";
import { askSure } from "../parts/ask.tsx";
import { choose } from "../parts/chooser.tsx";
import { openConnectWizard } from "../parts/connect-wizard.tsx";
import { Field } from "../parts/fields.tsx";
import { Icon } from "../parts/icons.tsx";
import { Dialog, openMenu } from "../parts/menu.tsx";
import { openSyncDrawer, useDeviceWatch } from "../parts/sync-drawer.tsx";
import { openVehiclesDialog } from "../parts/vehicles-dialog.tsx";
import { ahead } from "../service/ahead.ts";
import { ask, onDrop, pick, saveAs } from "../service/client.ts";
import type { SessionInfo } from "../service/types.ts";
import { record } from "../state/laps.ts";
import {
  attempt,
  compareSessions,
  deleteSessions,
  importFiles,
  notify,
  open,
  saveSession,
  text,
  useStudio,
  useText,
} from "../state/studio.ts";
import { useLook } from "../tiles/hooks.ts";
import { clockText, dayText, trackName } from "./names.ts";

/* The list. */

interface Filter {
  track: string | null;
  vehicle: string | null;
  year: string | null;
  words: string;
}

const NO_FILTER: Filter = { track: null, vehicle: null, year: null, words: "" };
const yearOf = (it: SessionInfo) => String(new Date(it.created * 1000).getFullYear());

/** Sessions on the same track on the same day are one group, the newest first. */
export function groupSessions(sessions: SessionInfo[]): SessionInfo[][] {
  const groups = new Map<string, SessionInfo[]>();
  for (const it of [...sessions].sort((a, b) => a.created - b.created)) {
    const key = `${new Date(it.created * 1000).toDateString()}/${it.track}`;
    const group = groups.get(key);
    if (group) group.push(it);
    else groups.set(key, [it]);
  }
  return [...groups.values()].reverse();
}

function LapBars({ laps }: { laps: number[] }) {
  const best = Math.min(...laps);
  const worst = Math.max(...laps);
  const span = Math.max(1, worst - best);
  // An out lap would make all others look the same.
  const limit = Math.min(span, best * 0.12);
  return (
    <span className="bars">
      {laps.slice(0, 40).map((it, index) => (
        <i
          // biome-ignore lint/suspicious/noArrayIndexKey: laps are their numbers
          key={index}
          className={it === best ? "best" : undefined}
          style={{ height: 6 + 14 * Math.min(1, (it - best) / limit) }}
        />
      ))}
    </span>
  );
}

function EditSession({ session, onClose }: { session: SessionInfo; onClose: () => void }) {
  const words = useText();
  const vehicles = useStudio((state) => state.vehicles);
  const [name, setName] = useState(session.name);
  const [notes, setNotes] = useState(session.notes);
  const [vehicle, setVehicle] = useState(session.vehicle ?? "");
  const save = () => {
    onClose();
    void saveSession({ ...session, name: name.trim(), notes, vehicle: vehicle || null });
  };
  return (
    <Dialog title={words.common.session} onClose={onClose}>
      <Field label={words.common.name}>
        <input
          className="input"
          value={name}
          placeholder={trackName(session.track)}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && save()}
        />
      </Field>
      <div className="field">
        <div className="row">
          <span className="grow">{words.library.vehicle}</span>
          <button
            type="button"
            className="tile-chip"
            onClick={() => openVehiclesDialog(vehicle || null)}
          >
            <Icon name="plus" size={11} />
            <span>{words.vehicles.manage}</span>
          </button>
        </div>
        <select
          className="input"
          value={vehicle}
          onChange={(event) => setVehicle(event.target.value)}
        >
          <option value="">{words.common.none}</option>
          {vehicles.map((it) => (
            <option key={it.id} value={it.id}>
              {it.name}
            </option>
          ))}
        </select>
      </div>
      <Field label={words.library.notes}>
        <textarea
          className="input"
          rows={4}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </Field>
      <div className="row end">
        <button type="button" className="button" onClick={onClose}>
          {words.common.cancel}
        </button>
        <button type="button" className="button main" onClick={save}>
          {words.common.save}
        </button>
      </div>
    </Dialog>
  );
}

async function exportSessions(ids: string[]) {
  const path = await saveAs(ids.length === 1 ? `${ids[0]}.zip` : "sessions.zip");
  if (path) await attempt(ask({ do: "export_sessions", ids, path }));
}

/** A replay has everybody who was there. */
async function addCar({ id, cars, car }: SessionInfo) {
  const choices = cars
    .map((it, index) => ({ id: String(index), text: it }))
    .filter((_, index) => index !== car);
  const chosen = await choose(text().library.addCar, choices);
  if (chosen === null) return;
  const added = await attempt(ask({ do: "add_car", id, car: Number(chosen) }));
  if (added) notify(text().common.done);
}

function Group({
  sessions,
  marked,
  focusedId,
  mark,
  edit,
}: {
  sessions: SessionInfo[];
  marked: Set<string>;
  focusedId: string | null;
  mark: (id: string) => void;
  edit: (session: SessionInfo) => void;
}) {
  const words = useText();
  const speed = useLook("speed");
  const vehicles = useStudio((state) => state.vehicles);
  const vehicleNames = useMemo(() => new Map(vehicles.map((it) => [it.id, it.name])), [vehicles]);
  const first = sessions[0];
  const fastest = record(sessions);
  if (!first) return null;
  const dayDistance = sessions.reduce((sum, it) => sum + (it.distance ?? 0), 0);
  const menu = (at: Parameters<typeof openMenu>[0], session: SessionInfo) => {
    const ids = marked.has(session.id) ? [...marked] : [session.id];
    const remove = async () => {
      const { library, common } = text();
      if (await askSure(library.delete, library.deleteAsk, common.delete))
        await deleteSessions(ids);
    };
    const others = session.cars.length > 1 && ids.length === 1;
    openMenu(at, [
      { text: words.library.editSession, off: ids.length > 1, do: () => edit(session) },
      ...(others ? [{ text: `${words.library.addCar}…`, do: () => void addCar(session) }] : []),
      { text: words.library.export, do: () => void exportSessions(ids) },
      "line",
      { text: words.common.delete, colour: "var(--bad)", do: () => void remove() },
    ]);
  };
  return (
    <section className="group">
      <header>
        <h2>{trackName(first.track)}</h2>
        <span className="quiet">{dayText(first.created)}</span>
        <span className="grow" />
        <span className="quiet wide-only">
          {sessions.length} {words.library.sessionsCount}
          {dayDistance > 0 ? ` · ${kilometres(dayDistance)}` : ""}
        </span>
      </header>
      <table>
        <thead>
          <tr>
            <th className="col-check" />
            <th className="left">{words.library.start}</th>
            <th>{words.common.laps}</th>
            <th>{words.library.best}</th>
            <th className="left">{words.library.lapTimes}</th>
            <th>{words.library.topSpeed}</th>
            <th>{words.library.distance}</th>
            <th>{words.library.duration}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {sessions.map((it) => {
            const best = it.laps.length > 0 ? Math.min(...it.laps) : null;
            const checked = marked.has(it.id);
            const vehicleName = it.vehicle ? vehicleNames.get(it.vehicle) : undefined;
            return (
              <tr
                key={it.id}
                data-session={it.id}
                data-focused={focusedId === it.id || undefined}
                aria-selected={checked}
                onPointerEnter={() => ahead.session(it.id)}
                onClick={(event) => {
                  if (event.ctrlKey || event.metaKey) mark(it.id);
                  else void open(it.id);
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  menu(event, it);
                }}
              >
                <td className="col-check">
                  <button
                    type="button"
                    className={checked ? "row-check on" : "row-check"}
                    aria-label={words.shortcuts.selectItem}
                    aria-pressed={checked}
                    onClick={(event) => {
                      event.stopPropagation();
                      mark(it.id);
                    }}
                  >
                    {checked && <Icon name="check" size={11} />}
                  </button>
                </td>
                <td>
                  <span className="name">
                    <b className="figure">{clockText(it.created)}</b>
                    <span>{it.name}</span>
                    {vehicleName && <span className="vehicle-tag">{vehicleName}</span>}
                    {it.simulated && <span className="tag">{words.library.simulated}</span>}
                    <span className="quiet wide-only">{it.notes.split("\n")[0]?.slice(0, 60)}</span>
                  </span>
                </td>
                <td className="figure">{it.laps.length || "–"}</td>
                <td
                  className="figure"
                  style={
                    best !== null && best === fastest && !it.simulated
                      ? { color: "var(--lap-0)" }
                      : undefined
                  }
                >
                  {lapTime(best)}
                </td>
                <td className="left">{it.laps.length > 0 && <LapBars laps={it.laps} />}</td>
                <td className="figure">
                  {number(it.top_speed, 0)} <span className="quiet">{speed.unit}</span>
                </td>
                <td className="figure">{kilometres(it.distance)}</td>
                <td className="figure">{lapTime(it.duration, 0)}</td>
                <td>
                  <button
                    type="button"
                    className="button plain"
                    aria-label={words.palette.open}
                    onClick={(event) => {
                      event.stopPropagation();
                      menu(event.currentTarget, it);
                    }}
                  >
                    <Icon name="more" size={16} />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function FilterDropdown({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: [string, string][];
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const words = useText();
  if (options.length < 2) return null;
  const activeName = value ? options.find(([id]) => id === value)?.[1] : undefined;
  return (
    <button
      type="button"
      className={value ? "filter-pill active" : "filter-pill"}
      onClick={(event) =>
        openMenu(event.currentTarget, [
          {
            text: words.library.all,
            colour: value === null ? "var(--accent)" : undefined,
            do: () => onChange(null),
          },
          "line",
          ...options.map(([id, name]) => ({
            text: name,
            colour: value === id ? "var(--accent)" : undefined,
            do: () => onChange(id),
          })),
        ])
      }
    >
      <span>{activeName ? `${label}: ${activeName}` : label}</span>
      <Icon name="down" size={12} />
    </button>
  );
}

export function LibraryScreen() {
  const words = useText();
  const byId = useStudio((state) => state.sessions);
  const tracks = useStudio((state) => state.tracks);
  const vehicles = useStudio((state) => state.vehicles);
  const extensions = useStudio((state) => state.extensions);
  const cloud = useStudio((state) => state.cloud);
  const inBrowser = useStudio((state) => state.folder === null);
  const online = useStudio(
    (state) =>
      state.devices.some((it) => it.near) ||
      Boolean(state.receiver?.device) ||
      state.cloud?.account != null,
  );
  const [filter, setFilter] = useState(NO_FILTER);
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const alike = useStudio((state) => state.alike);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [edited, setEdited] = useState<SessionInfo | null>(null);
  const [over, setOver] = useState(false);

  useDeviceWatch(!inBrowser);

  useEffect(
    () =>
      onDrop(({ over, paths }) => {
        setOver(over);
        if (paths) void importFiles(paths);
      }),
    [],
  );

  useEffect(() => {
    if (alike.length > 0) setMarked(new Set(alike));
  }, [alike]);
  const twice = marked.size > 0 && [...marked].every((it) => alike.includes(it));

  const sessions = useMemo(() => Object.values(byId), [byId]);
  const totalDistance = useMemo(
    () => sessions.reduce((sum, it) => sum + (it.distance ?? 0), 0),
    [sessions],
  );
  const trackOptions = useMemo<[string, string][]>(() => {
    const ids = [...new Set(sessions.flatMap((it) => it.track ?? []))];
    return ids.map((id) => [id, tracks[id]?.name || words.tracks.unnamed]);
  }, [sessions, tracks, words.tracks.unnamed]);
  const vehicleOptions = useMemo<[string, string][]>(
    () =>
      vehicles
        .filter((it) => sessions.some((session) => session.vehicle === it.id))
        .map((it) => [it.id, it.name]),
    [vehicles, sessions],
  );
  const yearOptions = useMemo<[string, string][]>(
    () =>
      [...new Set(sessions.map(yearOf))]
        .sort()
        .reverse()
        .map((y) => [y, y]),
    [sessions],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: names of tracks can be searched
  const groups = useMemo(() => {
    const wanted = filter.words.toLowerCase().split(/\s+/).filter(Boolean);
    const fits = (it: SessionInfo) => {
      const text = `${it.name} ${it.notes} ${trackName(it.track)}`.toLowerCase();
      return (
        (!filter.track || it.track === filter.track) &&
        (!filter.vehicle || it.vehicle === filter.vehicle) &&
        (!filter.year || yearOf(it) === filter.year) &&
        wanted.every((word) => text.includes(word))
      );
    };
    return groupSessions(sessions.filter(fits));
  }, [sessions, filter, tracks]);

  const flatIds = useMemo(() => groups.flat().map((it) => it.id), [groups]);

  const mark = useCallback(
    (id: string) =>
      setMarked((before) => {
        const next = new Set(before);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    [],
  );

  const filtered = Boolean(filter.track || filter.vehicle || filter.year || filter.words);

  useEffect(() => {
    const onLibraryKey = (event: KeyboardEvent) => {
      if (hasOverlay() || typing(event.target) || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (flatIds.length === 0) return;
        event.preventDefault();
        const at = focusedId ? flatIds.indexOf(focusedId) : -1;
        const next =
          event.key === "ArrowDown"
            ? (flatIds[at + 1] ?? flatIds[0])
            : (flatIds[at - 1] ?? flatIds.at(-1));
        if (!next) return;
        setFocusedId(next);
        document
          .querySelector<HTMLElement>(`[data-session="${next}"]`)
          ?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (event.key === "Enter" && focusedId && flatIds.includes(focusedId)) {
        event.preventDefault();
        void open(focusedId);
        return;
      }
      if (event.key === " " && focusedId && flatIds.includes(focusedId)) {
        event.preventDefault();
        mark(focusedId);
        return;
      }
      if (event.key === "Escape") {
        if (marked.size > 0) setMarked(new Set());
        else if (filtered) setFilter(NO_FILTER);
        else setFocusedId(null);
        return;
      }
      if (event.key.toLowerCase() === "i") {
        event.preventDefault();
        void pick({ extensions }).then((paths) => importFiles(paths));
      }
    };
    window.addEventListener("keydown", onLibraryKey);
    return () => window.removeEventListener("keydown", onLibraryKey);
  }, [flatIds, focusedId, marked.size, filtered, extensions, mark]);

  const removeMarked = async () => {
    const ids = [...marked];
    if (ids.length === 0) return;
    const { library, common } = text();
    if (await askSure(library.delete, library.deleteAsk, common.delete)) {
      await deleteSessions(ids);
      setMarked(new Set());
    }
  };

  const example = async () => {
    const id = await attempt(ask({ do: "add_example" }));
    if (id) void open(id);
  };

  const chooseImport = (folder: boolean) =>
    void pick(folder ? { folder } : { extensions }).then((paths) => importFiles(paths));

  const pairMarked = marked.size === 2 ? [...marked].flatMap((id) => byId[id] ?? []) : [];
  const [firstPair, secondPair] = pairMarked;
  const canCompare =
    firstPair !== undefined &&
    secondPair !== undefined &&
    firstPair.track !== null &&
    firstPair.track === secondPair.track &&
    firstPair.laps.length > 0 &&
    secondPair.laps.length > 0;
  const compareReason =
    firstPair && secondPair
      ? firstPair.track !== secondPair.track || firstPair.track === null
        ? words.errors.other_track
        : words.tile.noLaps
      : undefined;
  const runCompare = () => {
    if (!firstPair || !secondPair || !canCompare) return;
    const [primary, ref] =
      firstPair.created >= secondPair.created ? [firstPair, secondPair] : [secondPair, firstPair];
    void compareSessions(primary.id, ref.id);
  };

  return (
    <div className={over ? "library-page dropping" : "library-page"}>
      <div className="library-bar">
        <div className="search-box library-search">
          <input
            className="input"
            type="search"
            data-search="true"
            placeholder={words.common.search}
            aria-label={words.common.search}
            value={filter.words}
            onChange={(event) => setFilter({ ...filter, words: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                if (filter.words) setFilter({ ...filter, words: "" });
                else event.currentTarget.blur();
              }
            }}
          />
          {!filter.words && <kbd className="search-kbd">/</kbd>}
        </div>
        <FilterDropdown
          label={words.library.track}
          options={trackOptions}
          value={filter.track}
          onChange={(track) => setFilter({ ...filter, track })}
        />
        <FilterDropdown
          label={words.library.vehicle}
          options={vehicleOptions}
          value={filter.vehicle}
          onChange={(vehicle) => setFilter({ ...filter, vehicle })}
        />
        <FilterDropdown
          label={words.library.year}
          options={yearOptions}
          value={filter.year}
          onChange={(year) => setFilter({ ...filter, year })}
        />
        {filtered && (
          <button
            type="button"
            className="button plain"
            aria-label={words.common.reset}
            onClick={() => setFilter(NO_FILTER)}
          >
            <Icon name="close" size={14} />
            <span className="wide-only">{words.common.reset}</span>
          </button>
        )}
        <span className="grow" />
        {sessions.length > 0 && (
          <span className="quiet wide-only" style={{ whiteSpace: "nowrap" }}>
            {sessions.length} · {kilometres(totalDistance)}
          </span>
        )}
        <div className="library-actions">
          <button
            type="button"
            className="button"
            onClick={(event) =>
              openMenu(event.currentTarget, [
                { text: words.library.choose, do: () => chooseImport(false) },
                { text: words.library.chooseFolder, do: () => chooseImport(true) },
              ])
            }
          >
            <Icon name="upload" size={14} />
            <span>{words.library.import}</span>
          </button>
          {(!inBrowser || cloud !== null) && (
            <button type="button" className="button" onClick={openSyncDrawer}>
              <i className={online ? "dot-online" : "dot-idle"} />
              <span>{words.view.sync}</span>
            </button>
          )}
        </div>
      </div>

      <div className="groups">
        {over && <div className="drop-banner">{words.library.drop}</div>}
        {marked.size > 0 && (
          <div className="selection-bar">
            <span className="grow">
              <b className="figure">{marked.size}</b>{" "}
              {twice ? words.library.alike : words.library.selected}
            </span>
            {marked.size === 2 && (
              <button
                type="button"
                className="button main"
                disabled={!canCompare}
                title={canCompare ? undefined : compareReason}
                onClick={runCompare}
              >
                {words.library.compare}
              </button>
            )}
            <button
              type="button"
              className="button"
              onClick={() => void exportSessions([...marked])}
            >
              {words.library.export}
            </button>
            <button type="button" className="button bad" onClick={() => void removeMarked()}>
              {words.common.delete}
            </button>
            <button type="button" className="button plain" onClick={() => setMarked(new Set())}>
              {words.common.clear}
            </button>
          </div>
        )}
        {groups.map((it) => (
          <Group
            key={it[0]?.id}
            sessions={it}
            marked={marked}
            focusedId={focusedId}
            mark={mark}
            edit={setEdited}
          />
        ))}
        {sessions.length > 0 && groups.length === 0 && (
          <div className="empty">
            <span>{words.palette.nothing}</span>
            <button type="button" className="button" onClick={() => setFilter(NO_FILTER)}>
              {words.common.reset}
            </button>
          </div>
        )}
        {sessions.length === 0 && (
          <div className="welcome">
            <h2>{words.library.welcomeTitle}</h2>
            <p className="quiet">{inBrowser ? words.browser.empty : words.library.emptyHint}</p>
            <div className="welcome-grid">
              <div className="welcome-card">
                <span className="wizard-card-icon">
                  <Icon name="laps" size={18} />
                </span>
                <h3>{words.library.example}</h3>
                <p className="quiet">{words.library.welcomeExampleDesc}</p>
                <button type="button" className="button main" onClick={() => void example()}>
                  {words.library.example}
                </button>
              </div>
              <div className="welcome-card">
                <span className="wizard-card-icon">
                  <Icon name="upload" size={18} />
                </span>
                <h3>{words.library.import}</h3>
                <p className="quiet">{words.library.welcomeImportDesc}</p>
                <div className="row" style={{ flexWrap: "wrap" }}>
                  <button type="button" className="button" onClick={() => chooseImport(false)}>
                    {words.library.choose}
                  </button>
                  <button type="button" className="button" onClick={() => chooseImport(true)}>
                    {words.library.chooseFolder}
                  </button>
                </div>
              </div>
              {(!inBrowser || cloud !== null) && (
                <div className="welcome-card">
                  <span className="wizard-card-icon">
                    <Icon name="sync" size={18} />
                  </span>
                  <h3>{inBrowser ? words.view.sync : words.devices.connectWizard}</h3>
                  <p className="quiet">{words.library.welcomeConnectDesc}</p>
                  <div className="row" style={{ flexWrap: "wrap" }}>
                    {!inBrowser && (
                      <button type="button" className="button" onClick={openConnectWizard}>
                        {words.devices.connectWizard}
                      </button>
                    )}
                    <button type="button" className="button" onClick={openSyncDrawer}>
                      {words.library.syncDrawer}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      {edited && <EditSession session={edited} onClose={() => setEdited(null)} />}
    </div>
  );
}
