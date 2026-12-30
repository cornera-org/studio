import { type ComponentType, useEffect, useRef, useState } from "react";
import {
  go,
  onKey,
  openPalette,
  openSheet,
  toggleExtrema,
  toggleSidebar,
  toggleTheme,
} from "./commands.ts";
import { lapTime, metres, signed } from "./i18n/format.ts";
import {
  addSheet,
  deleteSheet,
  historyState,
  moveSheet,
  redo,
  renameSheet,
  restoreDefault,
  undo,
} from "./layout/edit.ts";
import { newId } from "./layout/tree.ts";
import { askSure, askText, QuestionLayer } from "./parts/ask.tsx";
import { ChooserLayer, choose } from "./parts/chooser.tsx";
import { ConnectWizardLayer } from "./parts/connect-wizard.tsx";
import { Switch } from "./parts/fields.tsx";
import { Icon, type IconName, Mark } from "./parts/icons.tsx";
import { type MenuItem, MenuLayer, openMenu } from "./parts/menu.tsx";
import { openSheetWizard, SheetWizardLayer } from "./parts/sheet-wizard.tsx";
import { MAC, ShortcutsLayer, toggleShortcuts } from "./parts/shortcuts.tsx";
import { SyncDrawerLayer, toggleSyncDrawer } from "./parts/sync-drawer.tsx";
import { openVehiclesDialog, VehiclesDialogLayer } from "./parts/vehicles-dialog.tsx";
import { refreshColours } from "./plot/colours.ts";
import { forget, nextFrame } from "./plot/frame.ts";
import { useSignal } from "./plot/signal.ts";
import { ChannelsScreen } from "./screens/channels.tsx";
import { LapsScreen } from "./screens/laps.tsx";
import { LibraryScreen } from "./screens/library.tsx";
import { MathsScreen } from "./screens/maths.tsx";
import { dayText, sessionTitle } from "./screens/names.ts";
import { SettingsScreen } from "./screens/settings.tsx";
import { TracksScreen } from "./screens/tracks.tsx";
import { browse } from "./service/client.ts";
import {
  canZoomBack,
  datum,
  fit,
  markDatum,
  nextCorner,
  pin,
  pinned,
  setDatum,
  zoomBack,
  zoomCorner,
  zoomDatum,
} from "./state/moves.ts";
import { cyclePlaybackRate, playbackRate, playing, togglePlayback } from "./state/playback.ts";
import {
  attempt,
  currentWorkbook,
  cursor,
  deleteWorkbook,
  dismissNotice,
  fitText,
  open,
  range,
  type Screen,
  saveSettings,
  saveWorkbook,
  setAxis,
  shownAxis,
  text,
  useStudio,
  useText,
} from "./state/studio.ts";
import { defaultWorkbook, type Sheet } from "./state/workbook.ts";
import { useAxis } from "./tiles/hooks.ts";

const SCREENS: Record<Screen, { icon: IconName; View: ComponentType }> = {
  library: { icon: "library", View: LibraryScreen },
  laps: { icon: "laps", View: LapsScreen },
  channels: { icon: "channels", View: ChannelsScreen },
  maths: { icon: "maths", View: MathsScreen },
  tracks: { icon: "tracks", View: TracksScreen },
  settings: { icon: "settings", View: SettingsScreen },
};

function sheetMenu(sheet: Sheet): MenuItem[] {
  const words = text().workbook;
  const rename = async () => {
    const name = await askText(words.rename, sheet.name, text().common.save);
    if (name) renameSheet(sheet.id, name);
  };
  return [
    { text: words.rename, do: () => void rename() },
    { text: words.duplicateSheet, do: () => addSheet(sheet) },
    { text: words.left, do: () => moveSheet(sheet.id, -1) },
    { text: words.right, do: () => moveSheet(sheet.id, 1) },
    "line",
    { text: words.deleteSheet, do: () => deleteSheet(sheet.id) },
  ];
}

function workbookMenu(): MenuItem[] {
  const state = useStudio.getState();
  const book = currentWorkbook(state);
  const words = text().workbook;
  const { common } = text();
  const use = (id: string) => {
    saveSettings({ workbook: id });
    useStudio.setState({ sheet: currentWorkbook(useStudio.getState()).sheets[0]?.id ?? "" });
  };
  const add = async () => {
    const name = await askText(words.new, "", common.add);
    if (!name) return;
    const id = newId();
    saveWorkbook({ ...defaultWorkbook(text()), id, name });
    use(id);
  };
  const rename = async () => {
    const name = await askText(words.rename, book.name, common.save);
    if (name) saveWorkbook({ ...book, name });
  };
  const remove = async () => {
    if (await askSure(words.delete, book.name, common.delete)) deleteWorkbook(book.id);
  };
  return [
    { title: words.title },
    ...state.workbooks.map((it) => ({
      text: it.name,
      colour: it === book ? "var(--accent)" : undefined,
      do: () => use(it.id),
    })),
    "line",
    { text: `${words.new}…`, do: () => void add() },
    { text: `${words.rename}…`, do: () => void rename() },
    { text: words.reset, do: restoreDefault },
    { text: `${words.delete}…`, off: state.workbooks.length < 2, do: () => void remove() },
  ];
}

function WorkbookButton() {
  const words = useText();
  const book = useStudio(currentWorkbook);
  return (
    <button
      type="button"
      className="button plain workbook-btn"
      aria-label={words.workbook.title}
      title={words.workbook.title}
      onClick={(event) => openMenu(event.currentTarget, workbookMenu())}
    >
      <span className="workbook-name">{book.name}</span>
      <Icon name="down" size={12} />
    </button>
  );
}

function SheetTabs() {
  const words = useText();
  const sheets = useStudio((state) => currentWorkbook(state).sheets);
  const sheet = useStudio((state) => state.sheet);
  const openTab = sheets.find((it) => it.id === sheet) ?? sheets[0];
  return (
    <>
      <div className="tabs" role="tablist">
        {sheets.map((it) => (
          <button
            key={it.id}
            type="button"
            role="tab"
            aria-selected={it === openTab}
            onClick={() => openSheet(it.id)}
            onContextMenu={(event) => {
              event.preventDefault();
              openMenu(event, sheetMenu(it));
            }}
          >
            {it.name}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="button plain"
        aria-label={words.sheets.new}
        title={words.sheets.new}
        onClick={openSheetWizard}
      >
        <Icon name="plus" size={16} />
      </button>
    </>
  );
}

function CornerStepper() {
  const words = useText();
  const axis = useAxis();
  const hasCorners = useStudio((state) => {
    const corners = state.session ? state.details[state.session]?.track?.corners : undefined;
    return (corners?.length ?? 0) > 0;
  });
  if (axis !== "distance" || !hasCorners) return null;
  return (
    <span className="corner-group wide-only">
      <button
        type="button"
        className="button plain"
        aria-label={words.view.prevCorner}
        title={`${words.view.prevCorner} ([)`}
        onClick={() => nextCorner(-1)}
      >
        <Icon name="prev" size={14} />
      </button>
      <button
        type="button"
        className="button plain"
        aria-label={words.view.zoomCorner}
        title={`${words.view.zoomCorner} (Z)`}
        onClick={zoomCorner}
      >
        <Icon name="zoom" size={13} />
      </button>
      <button
        type="button"
        className="button plain"
        aria-label={words.view.nextCorner}
        title={`${words.view.nextCorner} (])`}
        onClick={() => nextCorner(1)}
      >
        <Icon name="next" size={14} />
      </button>
    </span>
  );
}

function DatumToggle() {
  const words = useText();
  const hasDatum = useSignal(datum) !== null;
  return (
    <button
      type="button"
      className="button plain toggle wide-only"
      aria-pressed={hasDatum}
      aria-label={words.view.measure}
      title={`${hasDatum ? words.view.clearDatum : words.view.setDatum} (M)`}
      onClick={markDatum}
    >
      <Icon name="measure" size={14} />
      <span className="tool-label">{words.view.measure}</span>
    </button>
  );
}

function ExtremaToggle() {
  const words = useText();
  const showExtrema = useStudio((state) => state.showExtrema);
  return (
    <button
      type="button"
      className="button plain toggle wide-only"
      aria-pressed={showExtrema}
      aria-label={words.view.extrema}
      title={`${words.view.extrema} (V)`}
      onClick={toggleExtrema}
    >
      <Icon name="extrema" size={14} />
    </button>
  );
}

function SessionPill() {
  const words = useText();
  const session = useStudio((state) => (state.session ? state.sessions[state.session] : undefined));
  const vehicle = useStudio((state) =>
    session?.vehicle ? state.vehicles.find((it) => it.id === session.vehicle) : undefined,
  );
  if (!session) return null;
  const switchSession = async () => {
    const state = useStudio.getState();
    const choices = Object.values(state.sessions)
      .sort((a, b) => b.created - a.created)
      .map((it) => {
        const best = it.laps.length > 0 ? Math.min(...it.laps) : null;
        return {
          id: it.id,
          text: sessionTitle(it),
          hint: [dayText(it.created), best !== null ? lapTime(best) : null]
            .filter(Boolean)
            .join(" · "),
        };
      });
    const chosen = await choose(text(state).view.switchSession, choices);
    if (chosen) void open(chosen);
  };
  return (
    <button
      type="button"
      className="session-pill"
      aria-label={words.view.switchSession}
      title={words.view.switchSession}
      onClick={() => void switchSession()}
    >
      <span className="session-pill-title">{sessionTitle(session)}</span>
      {vehicle && <span className="session-pill-badge wide-only">{vehicle.name}</span>}
      <Icon name="down" size={12} />
    </button>
  );
}

function SyncPill() {
  const words = useText();
  const show = useStudio(
    (state) =>
      (state.folder !== null && (state.devices.length > 0 || state.receiver !== null)) ||
      state.cloud !== null,
  );
  const online = useStudio(
    (state) =>
      state.devices.some((it) => it.near) ||
      Boolean(state.receiver?.device) ||
      state.cloud?.account != null,
  );
  if (!show) return null;
  return (
    <>
      <button
        type="button"
        className="sync-pill wide-only"
        aria-label={words.view.sync}
        title={words.library.syncDrawer}
        onClick={toggleSyncDrawer}
      >
        <i className={online ? "dot-online" : "dot-idle"} />
        <span>{words.view.sync}</span>
      </button>
      <button
        type="button"
        className="button plain narrow-only"
        aria-label={words.library.syncDrawer}
        title={words.library.syncDrawer}
        onClick={toggleSyncDrawer}
      >
        <Icon name="sync" size={16} />
      </button>
    </>
  );
}

function toolsMenu(screen: Screen, words: ReturnType<typeof useText>): MenuItem[] {
  return [
    {
      text: words.screens.channels,
      key: "G 3",
      colour: screen === "channels" ? "var(--accent)" : undefined,
      do: () => go("channels"),
    },
    {
      text: words.screens.maths,
      key: "G 4",
      colour: screen === "maths" ? "var(--accent)" : undefined,
      do: () => go("maths"),
    },
    "line",
    {
      text: `${words.screens.vehicles}…`,
      do: () => openVehiclesDialog(),
    },
  ];
}

function ViewMoreMenu() {
  const words = useText();
  const openTools = (target: Element) => {
    const state = useStudio.getState();
    const axis = shownAxis(state);
    const hasCorners =
      axis === "distance" &&
      (state.session ? (state.details[state.session]?.track?.corners.length ?? 0) > 0 : false);
    const hasDatum = datum.get() !== null;
    const isZoomed = range.get() !== null;
    const hasBack = canZoomBack.get();
    const isPlaying = playing.get();
    const items: MenuItem[] = [
      {
        text: isPlaying ? words.view.pause : words.view.play,
        key: "P",
        do: togglePlayback,
      },
      {
        text: hasDatum ? words.view.clearDatum : words.view.setDatum,
        key: "M",
        do: markDatum,
      },
      ...(hasDatum && cursor.get() !== null
        ? [{ text: words.view.zoomDatum, key: "↵", do: () => void zoomDatum() }]
        : []),
      ...(hasBack ? [{ text: words.view.zoomBack, key: "⌫", do: () => void zoomBack() }] : []),
      ...(isZoomed ? [{ text: fitText(state), key: "F", do: fit }] : []),
      ...(hasCorners
        ? [
            "line" as const,
            { text: words.view.prevCorner, key: "[", do: () => nextCorner(-1) },
            { text: words.view.nextCorner, key: "]", do: () => nextCorner(1) },
            { text: words.view.zoomCorner, key: "Z", do: zoomCorner },
          ]
        : []),
      "line",
      {
        text: words.view.extrema,
        key: "V",
        colour: state.showExtrema ? "var(--accent)" : undefined,
        do: toggleExtrema,
      },
      {
        text: `${words.view.distance} / ${words.view.time}`,
        key: "D",
        do: () => setAxis(state.axis === "distance" ? "time" : "distance"),
      },
      "line",
      {
        text: words.view.edit,
        key: "E",
        do: () => useStudio.setState({ editing: true, maximized: null }),
      },
    ];
    openMenu(target, items);
  };
  return (
    <button
      type="button"
      className="button plain narrow-only"
      aria-label={words.view.moreTools}
      title={words.view.moreTools}
      onClick={(event) => openTools(event.currentTarget)}
    >
      <Icon name="more" size={16} />
    </button>
  );
}

function PlaybackControls() {
  const words = useText();
  const isPlaying = useSignal(playing);
  const rate = useSignal(playbackRate);
  return (
    <span className="play-group wide-only">
      <button
        type="button"
        className="button plain toggle"
        aria-pressed={isPlaying}
        aria-label={isPlaying ? words.view.pause : words.view.play}
        title={`${isPlaying ? words.view.pause : words.view.play} (P)`}
        onClick={togglePlayback}
      >
        <Icon name={isPlaying ? "pause" : "play"} size={14} />
      </button>
      {isPlaying && (
        <button
          type="button"
          className="button plain figure"
          title={`${words.view.speed} (Shift P)`}
          onClick={cyclePlaybackRate}
        >
          {rate}×
        </button>
      )}
    </span>
  );
}

function ZoomReset() {
  const words = useText();
  const zoomed = useSignal(range) !== null;
  const hasBack = useSignal(canZoomBack);
  const label = useStudio(fitText);
  if (!zoomed && !hasBack) return null;
  return (
    <>
      {hasBack && (
        <button
          type="button"
          className="button plain wide-only"
          title={`${words.view.zoomBack} (⌫)`}
          aria-label={words.view.zoomBack}
          onClick={() => zoomBack()}
        >
          <Icon name="back" size={14} />
        </button>
      )}
      {zoomed && (
        <button
          type="button"
          className="button wide-only"
          title={`${label} (F)`}
          aria-label={words.view.fit}
          onClick={fit}
        >
          <Icon name="fit" size={14} />
          {label}
        </button>
      )}
    </>
  );
}

function ViewControls() {
  const words = useText();
  const editing = useStudio((state) => state.editing);
  const wanted = useStudio((state) => state.axis);
  const axis = useAxis();
  const history = useSignal(historyState);
  if (editing) {
    return (
      <>
        <span className="quiet wide-only">{words.view.editing}</span>
        <button
          type="button"
          className="button"
          disabled={!history.canUndo}
          title={`${words.common.undo} (${MAC ? "⌘ Z" : "Ctrl Z"})`}
          onClick={undo}
        >
          {words.common.undo}
        </button>
        <button
          type="button"
          className="button"
          disabled={!history.canRedo}
          title={`${words.common.redo} (${MAC ? "⌘ ⇧ Z" : "Ctrl ⇧ Z"})`}
          onClick={redo}
        >
          {words.common.redo}
        </button>
        <button
          type="button"
          className="button main"
          title={`${words.common.done} (E)`}
          onClick={() => useStudio.setState({ editing: false, selected: null })}
        >
          {words.common.done}
        </button>
      </>
    );
  }
  return (
    <>
      <PlaybackControls />
      <CornerStepper />
      <DatumToggle />
      <ExtremaToggle />
      <ZoomReset />
      <div className="wide-only" title={`${words.view.distance} / ${words.view.time} (D)`}>
        <Switch
          label={words.view.view}
          value={axis}
          options={[
            ["distance", words.view.distance],
            ["time", words.view.time],
          ]}
          off={axis !== wanted}
          onChange={setAxis}
        />
      </div>
      <button
        type="button"
        className="button wide-only"
        title={`${words.view.edit} (E)`}
        onClick={() => useStudio.setState({ editing: true })}
      >
        {words.view.edit}
      </button>
      <ViewMoreMenu />
    </>
  );
}

/** What the cursor and the view are, without React for each move. */
function Status() {
  const words = useText();
  const session = useStudio((state) => (state.session ? state.sessions[state.session] : undefined));
  const chord = useStudio((state) => state.chord);
  const place = useRef<HTMLElement>(null);
  const part = useRef<HTMLElement>(null);
  const pinBadge = useRef<HTMLButtonElement>(null);
  const datumBadge = useRef<HTMLButtonElement>(null);
  const datumZoom = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const write = () => {
      const state = useStudio.getState();
      const distance = shownAxis(state) === "distance";
      const say = (it: number) => (distance ? metres(it) : lapTime(it, 2));
      const [at, seen, ref] = [cursor.get(), range.get(), datum.get()];
      if (place.current) place.current.textContent = at === null ? "–" : say(at);
      if (part.current) {
        const whole = fitText(state);
        part.current.textContent = seen ? `${say(seen[0])} – ${say(seen[1])}` : whole;
      }
      if (pinBadge.current) pinBadge.current.hidden = !pinned.get();
      if (datumBadge.current) {
        datumBadge.current.hidden = ref === null;
        if (ref !== null) {
          if (at !== null && Math.abs(at - ref) > 1e-3) {
            const delta = at - ref;
            const span = distance ? `${signed(delta, 0)} m` : `${signed(delta, 2)} s`;
            datumBadge.current.textContent = `Δ ${span}`;
          } else {
            datumBadge.current.textContent = `${words.view.datum} ${say(ref)}`;
          }
        }
      }
      if (datumZoom.current) {
        datumZoom.current.hidden = ref === null || at === null || Math.abs(at - ref) <= 1e-3;
      }
    };
    write();
    const soon = () => nextFrame(write);
    const stops = [
      cursor.subscribe(soon),
      datum.subscribe(soon),
      range.subscribe(soon),
      pinned.subscribe(soon),
      useStudio.subscribe(soon),
    ];
    return () => {
      for (const stop of stops) stop();
      forget(write);
    };
  }, [words.view.datum]);
  return (
    <footer className="status">
      {session && (
        <>
          <span>
            {words.view.cursor} <b ref={place} />
            <button
              ref={pinBadge}
              type="button"
              className="pin-pill"
              title={words.shortcuts.pinCursor}
              onClick={() => pin(false)}
              hidden
            >
              {words.view.pinned}
            </button>
          </span>
          <button
            ref={datumBadge}
            type="button"
            className="datum-pill"
            title={`${words.view.clearDatum} (M)`}
            onClick={() => setDatum(null)}
            hidden
          />
          <button
            ref={datumZoom}
            type="button"
            className="pin-pill"
            title={`${words.view.zoomDatum} (↵)`}
            onClick={() => zoomDatum()}
            hidden
          >
            {words.view.zoomDatum}
          </button>
          <span>
            {words.view.view} <b ref={part} />
          </span>
        </>
      )}
      <span className="grow" />
      {chord === "g" && <span className="pin-pill">G · {words.shortcuts.chord}</span>}
      {session && <span>{sessionTitle(session)}</span>}
    </footer>
  );
}

function NewVersion() {
  const words = useText();
  const newer = useStudio((state) => state.newer);
  if (!newer) return null;
  return (
    <button type="button" className="button" onClick={() => void attempt(browse(newer.page))}>
      <b className="figure">{newer.version}</b> {words.settings.isOut}
    </button>
  );
}

function useAppearance(): boolean {
  const { theme, touch } = useStudio((state) => state.settings);
  const [isLight, setIsLight] = useState(
    () =>
      theme === "light" ||
      (theme === "system" && window.matchMedia("(prefers-color-scheme: light)").matches),
  );
  useEffect(() => {
    const system = window.matchMedia("(prefers-color-scheme: light)");
    const apply = () => {
      const light = theme === "light" || (theme === "system" && system.matches);
      setIsLight(light);
      document.documentElement.dataset.theme = light ? "light" : "dark";
      document.documentElement.dataset.touch = String(touch);
      refreshColours();
    };
    apply();
    system.addEventListener("change", apply);
    return () => system.removeEventListener("change", apply);
  }, [theme, touch]);
  return isLight;
}

export function App() {
  const words = useText();
  const ready = useStudio((state) => state.ready);
  const screen = useStudio((state) => state.screen);
  const session = useStudio((state) => state.session);
  const editing = useStudio((state) => state.editing);
  const sidebarOpen = useStudio((state) => state.sidebarOpen);
  const notice = useStudio((state) => state.notice);
  const isLight = useAppearance();
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (!ready) return null;
  const { View } = SCREENS[screen];
  const inTools = screen === "channels" || screen === "maths";
  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">
          <Mark />
          <span>
            CORNERA <b>STUDIO</b>
          </span>
        </span>
        <span className="subbar-sep wide-only" />
        <nav className="top-nav wide-only" aria-label="Cornera Studio">
          <button
            type="button"
            aria-current={screen === "library" ? "page" : undefined}
            title={`${words.screens.library} (G 1)`}
            onClick={() => go("library")}
          >
            {words.screens.library}
          </button>
          <button
            type="button"
            aria-current={screen === "laps" ? "page" : undefined}
            title={`${words.screens.laps} (G 2)`}
            onClick={() => go("laps")}
          >
            {words.screens.laps}
          </button>
          <button
            type="button"
            aria-current={screen === "tracks" ? "page" : undefined}
            title={`${words.screens.tracks} (G 5)`}
            onClick={() => go("tracks")}
          >
            {words.screens.tracks}
          </button>
          <button
            type="button"
            aria-current={inTools ? "page" : undefined}
            onClick={(event) => openMenu(event.currentTarget, toolsMenu(screen, words))}
          >
            <span>{words.screens.tools}</span>
            <Icon name="down" size={12} />
          </button>
        </nav>
        <span className="grow" />
        <SessionPill />
        <span className="grow" />
        <SyncPill />
        <NewVersion />
        <button
          type="button"
          className="button plain wide-only"
          aria-label={words.settings.switchTheme}
          title={words.settings.switchTheme}
          onClick={toggleTheme}
        >
          <Icon name={isLight ? "moon" : "sun"} size={15} />
        </button>
        <button
          type="button"
          className="button plain wide-only"
          aria-label={words.shortcuts.title}
          title={`${words.shortcuts.title} (?)`}
          onClick={toggleShortcuts}
        >
          <kbd>?</kbd>
        </button>
        <button
          type="button"
          className="button plain wide-only"
          aria-label={words.palette.open}
          title={`${words.palette.open} (${MAC ? "⌘ K" : "Ctrl K"})`}
          onClick={() => void openPalette()}
        >
          <kbd>{MAC ? "⌘ K" : "Ctrl K"}</kbd>
        </button>
        <button
          type="button"
          className="button plain wide-only"
          aria-current={screen === "settings" ? "page" : undefined}
          aria-label={words.screens.settings}
          title={`${words.screens.settings} (G 6)`}
          onClick={() => go("settings")}
        >
          <Icon name="settings" size={16} />
        </button>
        <button
          type="button"
          className="button plain narrow-only"
          aria-label={words.palette.open}
          onClick={() => void openPalette()}
        >
          <Icon name="search" size={16} />
        </button>
      </header>
      {screen === "laps" && session && (
        <div className="subbar">
          {!editing && (
            <button
              type="button"
              className="button plain toggle"
              aria-pressed={sidebarOpen}
              aria-label={words.view.sidebar}
              title={`${words.view.sidebar} (B)`}
              onClick={toggleSidebar}
            >
              <Icon name="sidebar" size={16} />
            </button>
          )}
          <WorkbookButton />
          <span className="subbar-sep wide-only" />
          <SheetTabs />
          <span className="grow" />
          <ViewControls />
        </div>
      )}
      <main>
        <View />
      </main>
      <nav className="bottom-nav narrow-only" aria-label="Cornera Studio">
        <button
          type="button"
          aria-current={screen === "library" ? "page" : undefined}
          onClick={() => go("library")}
        >
          <Icon name="library" size={20} />
          {words.screens.library}
        </button>
        <button
          type="button"
          aria-current={screen === "laps" ? "page" : undefined}
          onClick={() => go("laps")}
        >
          <Icon name="laps" size={20} />
          {words.screens.laps}
        </button>
        <button
          type="button"
          aria-current={screen === "tracks" ? "page" : undefined}
          onClick={() => go("tracks")}
        >
          <Icon name="tracks" size={20} />
          {words.screens.tracks}
        </button>
        <button
          type="button"
          aria-current={inTools ? "page" : undefined}
          onClick={(event) => openMenu(event.currentTarget, toolsMenu(screen, words))}
        >
          <Icon name="tools" size={20} />
          {words.screens.tools}
        </button>
        <button
          type="button"
          aria-current={screen === "settings" ? "page" : undefined}
          onClick={() => go("settings")}
        >
          <Icon name="settings" size={20} />
          {words.screens.settings}
        </button>
      </nav>
      <Status />
      <MenuLayer />
      <ChooserLayer />
      <QuestionLayer />
      <ShortcutsLayer />
      <SheetWizardLayer />
      <SyncDrawerLayer />
      <ConnectWizardLayer />
      <VehiclesDialogLayer />
      {notice && (
        <output className={notice.bad ? "notice wrong" : "notice"} style={{ padding: 0 }}>
          <button
            type="button"
            className="notice-btn"
            title={words.common.close}
            onClick={dismissNotice}
          >
            {notice.text}
          </button>
        </output>
      )}
    </div>
  );
}
