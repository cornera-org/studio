import { useEffect, useState } from "react";
import { create } from "zustand";
import { bytes, lapTime } from "../i18n/format.ts";
import { CloudCard } from "../screens/cloud.tsx";
import { clockText, dayText } from "../screens/names.ts";
import { ReceiverCard } from "../screens/receiver.tsx";
import { ask, browse, pick, reasonOf } from "../service/client.ts";
import type { DeviceInfo, RemoteInfo } from "../service/types.ts";
import { attempt, describe, importFiles, useStudio, useText } from "../state/studio.ts";
import { openConnectWizard } from "./connect-wizard.tsx";
import { Icon } from "./icons.tsx";
import { openMenu } from "./menu.tsx";

declare const __REPOSITORY__: string;

const useSyncDrawer = create<{ open: boolean }>(() => ({ open: false }));

export function openSyncDrawer() {
  useSyncDrawer.setState({ open: true });
}

export function closeSyncDrawer() {
  useSyncDrawer.setState({ open: false });
}

export function toggleSyncDrawer() {
  useSyncDrawer.setState(({ open }) => ({ open: !open }));
}

let watchCount = 0;

/** Ref-counted device discovery while any sync UI is mounted on desktop. */
export function useDeviceWatch(active: boolean) {
  useEffect(() => {
    if (!active || useStudio.getState().folder === null) return;
    watchCount += 1;
    if (watchCount === 1) {
      void ask({ do: "watch_devices", on: true }).catch(() => {});
    }
    return () => {
      watchCount = Math.max(0, watchCount - 1);
      if (watchCount === 0) {
        void ask({ do: "watch_devices", on: false }).catch(() => {});
      }
    };
  }, [active]);
}

export function DeviceCard({ device }: { device: DeviceInfo }) {
  const words = useText();
  const code = useStudio((state) => (state.code?.name === device.name ? state.code.code : null));
  const progress = useStudio((state) =>
    state.progress?.name === device.name ? state.progress.progress : null,
  );
  const [recordings, setRecordings] = useState<RemoteInfo[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { name, known, near } = device;

  const work = async (what: () => Promise<unknown>, mayBeAway = false) => {
    setBusy(true);
    setProblem(null);
    try {
      await what();
    } catch (error) {
      const reason = reasonOf(error);
      const away = reason.kind === "device" && reason.detail === "unreachable";
      if (!(away && mayBeAway)) setProblem(describe(reason));
    }
    setBusy(false);
    useStudio.setState({ code: null, progress: null });
  };
  const look = async () => setRecordings(await ask({ do: "list_recordings", name }));
  // One that does not announce itself may still answer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: when it comes or goes
  useEffect(() => {
    if (!near) setRecordings(null);
    if (known) void work(look, !near);
  }, [known, near]);

  const fresh = (recordings ?? []).filter((it) => it.missing > 0);
  const copy = (ids: string[]) =>
    work(async () => {
      await ask({ do: "copy_recordings", name, ids });
      await look();
    });
  const size = fresh.reduce((sum, it) => sum + it.missing, 0);
  return (
    <div className="card">
      <div className="row">
        <div className="grow" style={{ minWidth: 0 }}>
          <h3>{name}</h3>
          <span className="quiet">
            {near || recordings ? words.devices.here : words.devices.far}
          </span>
        </div>
        {known && (
          <button
            type="button"
            className="button plain"
            aria-label={words.devices.forget}
            onClick={(event) =>
              openMenu(event.currentTarget, [
                ...(recordings ?? []).slice(0, 30).map((it) => ({
                  text: `${dayText(it.created)} ${clockText(it.created)} · ${lapTime(it.best)}`,
                  key: it.missing > 0 ? bytes(it.missing) : words.devices.copied,
                  off: busy || it.missing === 0,
                  do: () => void copy([it.id]),
                })),
                "line",
                {
                  text: words.devices.forget,
                  do: () => void attempt(ask({ do: "forget_device", name })),
                },
              ])
            }
          >
            <Icon name="more" size={16} />
          </button>
        )}
      </div>
      {code && (
        <>
          <div className="code">{`${code.slice(0, 3)} ${code.slice(3)}`}</div>
          <p className="quiet">{words.devices.code}</p>
        </>
      )}
      {progress && (
        <>
          <div className="progress">
            <i style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
          </div>
          <div className="row">
            <span className="grow figure">
              {bytes(progress.done)} / {bytes(progress.total)}
            </span>
            <button
              type="button"
              className="button plain"
              onClick={() => void ask({ do: "stop_copy" })}
            >
              {words.devices.stop}
            </button>
          </div>
        </>
      )}
      {problem && <p className="bad">{problem}</p>}
      {!known && !code && (
        <>
          {!problem && <p className="quiet">{words.devices.pairHint}</p>}
          <button
            type="button"
            className="button main"
            disabled={busy}
            onClick={() => {
              const { address, protocol } = device;
              void work(() => ask({ do: "pair_device", name, address, protocol }));
            }}
          >
            {words.devices.pair}
          </button>
        </>
      )}
      {known && recordings && !progress && fresh.length === 0 && (
        <span className="quiet">{words.devices.upToDate}</span>
      )}
      {known && fresh.length > 0 && !progress && (
        <button
          type="button"
          className="button main"
          disabled={busy}
          onClick={() => void copy(fresh.map((it) => it.id))}
        >
          {words.devices.copyNew} · {fresh.length} · {bytes(size)}
        </button>
      )}
    </div>
  );
}

/** Normalizes a manually entered device address using the first catalog device protocol. */
export function addDeviceAddress(raw: string): DeviceInfo | null {
  const state = useStudio.getState();
  const kind = state.catalog.devices[0];
  const trimmed = raw.trim();
  if (!kind || !trimmed) return null;
  const place = trimmed.includes(":") ? trimmed : `${trimmed}:${kind.port}`;
  const device: DeviceInfo = {
    name: place,
    address: place,
    protocol: kind.protocol,
    known: false,
    near: true,
  };
  const rest = state.devices.filter((it) => it.name !== place);
  useStudio.setState({ devices: [...rest, device] });
  return device;
}

function DrawerContent() {
  const words = useText();
  const inBrowser = useStudio((state) => state.folder === null);
  const devices = useStudio((state) => state.devices);
  const extensions = useStudio((state) => state.extensions);
  const [address, setAddress] = useState("");
  useDeviceWatch(!inBrowser);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Leave nested dialogs/menus to close first.
      if (document.querySelector(".dialog, .palette, .menu")) return;
      event.stopPropagation();
      closeSyncDrawer();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const chooseFiles = async (folder: boolean) => {
    const paths = await pick(folder ? { folder } : { extensions });
    if (paths.length > 0) {
      closeSyncDrawer();
      await importFiles(paths);
    }
  };

  const connectAddress = () => {
    if (addDeviceAddress(address)) setAddress("");
  };

  return (
    <div
      className="drawer-scrim"
      role="presentation"
      onPointerDown={(event) => event.target === event.currentTarget && closeSyncDrawer()}
    >
      <aside
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={words.library.syncDrawer}
      >
        <div className="drawer-head">
          <h2>{words.library.syncDrawer}</h2>
          <button
            type="button"
            className="button plain"
            aria-label={words.common.close}
            onClick={closeSyncDrawer}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
        <div className="drawer-body">
          {!inBrowser && (
            <>
              <div className="row">
                <span className="label grow">{words.devices.title}</span>
                <button
                  type="button"
                  className="tile-chip accent"
                  onClick={() => {
                    closeSyncDrawer();
                    openConnectWizard();
                  }}
                >
                  <Icon name="plus" size={12} />
                  <span>{words.devices.connectWizard}</span>
                </button>
              </div>
              {devices.map((it) => (
                <DeviceCard key={it.name} device={it} />
              ))}
              {devices.length === 0 && <p className="quiet">{words.devices.none}</p>}
              <div className="row">
                <input
                  className="input grow"
                  value={address}
                  placeholder={words.devices.address}
                  aria-label={words.devices.address}
                  onChange={(event) => setAddress(event.target.value)}
                  onKeyDown={(event) => event.key === "Enter" && connectAddress()}
                />
                <button
                  type="button"
                  className="button"
                  disabled={!address.trim()}
                  onClick={connectAddress}
                >
                  {words.devices.addAddress}
                </button>
              </div>
              <ReceiverCard />
            </>
          )}
          <CloudCard />
          <span className="label">{words.library.import}</span>
          <div className="dropzone">
            <span>{words.library.drop}</span>
            <button type="button" className="button" onClick={() => void chooseFiles(false)}>
              {words.library.choose}
            </button>
            <button type="button" className="button" onClick={() => void chooseFiles(true)}>
              {words.library.chooseFolder}
            </button>
          </div>
          {inBrowser && (
            <>
              <p className="quiet">{words.browser.app}</p>
              <button
                type="button"
                className="button"
                onClick={() => void attempt(browse(`${__REPOSITORY__}/releases`))}
              >
                {words.browser.getApp}
              </button>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

export function SyncDrawerLayer() {
  const open = useSyncDrawer((state) => state.open);
  return open ? <DrawerContent /> : null;
}
