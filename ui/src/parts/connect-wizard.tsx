import { useEffect, useState } from "react";
import { create } from "zustand";
import { ReceiverCard } from "../screens/receiver.tsx";
import { ask, reasonOf } from "../service/client.ts";
import type { DeviceInfo } from "../service/types.ts";
import { describe, useStudio, useText } from "../state/studio.ts";
import { Icon } from "./icons.tsx";
import { Dialog } from "./menu.tsx";
import { addDeviceAddress, DeviceCard, useDeviceWatch } from "./sync-drawer.tsx";

type Step = "find" | "pair" | "sync";

const useConnectWizard = create<{ open: boolean }>(() => ({ open: false }));

export function openConnectWizard() {
  useConnectWizard.setState({ open: true });
}

export function closeConnectWizard() {
  useConnectWizard.setState({ open: false });
}

function ConnectWizardContent() {
  const words = useText();
  const devices = useStudio((state) => state.devices);
  const code = useStudio((state) => state.code);
  const [step, setStep] = useState<Step>("find");
  const [targetName, setTargetName] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useDeviceWatch(true);

  const target = targetName ? devices.find((it) => it.name === targetName) : undefined;
  const activeCode = target && code?.name === target.name ? code.code : null;

  useEffect(() => {
    if (step === "pair" && target?.known) {
      setBusy(false);
      setProblem(null);
      setStep("sync");
    }
  }, [step, target?.known]);

  const startPair = async (device: DeviceInfo) => {
    setTargetName(device.name);
    setProblem(null);
    setBusy(true);
    setStep("pair");
    try {
      await ask({
        do: "pair_device",
        name: device.name,
        address: device.address,
        protocol: device.protocol,
      });
      setStep("sync");
    } catch (error) {
      setProblem(describe(reasonOf(error)));
    } finally {
      setBusy(false);
      useStudio.setState({ code: null });
    }
  };

  const connectManual = () => {
    const added = addDeviceAddress(address);
    if (!added) return;
    setAddress("");
    void startPair(added);
  };

  const steps: [Step, string][] = [
    ["find", words.devices.stepFind],
    ["pair", words.devices.stepPair],
    ["sync", words.devices.stepSync],
  ];

  return (
    <Dialog
      title={words.devices.connectWizard}
      className="dialog wide-dialog"
      onClose={closeConnectWizard}
    >
      <div className="wizard-steps">
        {steps.map(([id, label], index) => {
          const currentIndex = steps.findIndex(([it]) => it === step);
          const done = index < currentIndex;
          return (
            <span
              key={id}
              className={
                id === step ? "wizard-step active" : done ? "wizard-step done" : "wizard-step"
              }
            >
              {label}
            </span>
          );
        })}
      </div>

      {step === "find" && (
        <>
          <p className="quiet">{words.devices.pairHint}</p>
          <div style={{ display: "grid", gap: 8 }}>
            {devices.map((it) => (
              <div key={it.name} className="card">
                <div className="row">
                  <div className="grow" style={{ minWidth: 0 }}>
                    <h3>{it.name}</h3>
                    <span className="quiet">
                      {it.near ? words.devices.here : words.devices.far}
                    </span>
                  </div>
                  {it.known ? (
                    <>
                      <span className="tag">{words.devices.paired}</span>
                      <button
                        type="button"
                        className="button"
                        onClick={() => {
                          setTargetName(it.name);
                          setStep("sync");
                        }}
                      >
                        {words.devices.copy}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="button main"
                      onClick={() => void startPair(it)}
                    >
                      {words.devices.pair}
                    </button>
                  )}
                </div>
              </div>
            ))}
            {devices.length === 0 && <p className="quiet">{words.devices.none}</p>}
          </div>
          <div className="row">
            <input
              className="input grow"
              value={address}
              placeholder={words.devices.address}
              aria-label={words.devices.address}
              onChange={(event) => setAddress(event.target.value)}
              onKeyDown={(event) => event.key === "Enter" && connectManual()}
            />
            <button
              type="button"
              className="button"
              disabled={!address.trim()}
              onClick={connectManual}
            >
              {words.devices.addAddress}
            </button>
          </div>
          <div className="row">
            <button type="button" className="button plain" onClick={() => setStep("sync")}>
              {words.devices.autoSetup}
            </button>
            <span className="grow" />
            <button type="button" className="button" onClick={closeConnectWizard}>
              {words.common.cancel}
            </button>
          </div>
        </>
      )}

      {step === "pair" && (
        <>
          <div
            className="card"
            style={{ justifyItems: "center", textAlign: "center", padding: 24 }}
          >
            {target && <h3>{target.name}</h3>}
            {activeCode ? (
              <>
                <div className="code">{`${activeCode.slice(0, 3)} ${activeCode.slice(3)}`}</div>
                <p className="quiet">{words.devices.code}</p>
              </>
            ) : problem ? (
              <p className="bad">{problem}</p>
            ) : (
              <p className="quiet">{words.devices.pairHint}</p>
            )}
          </div>
          <div className="row">
            <button
              type="button"
              className="button"
              onClick={() => {
                setProblem(null);
                setStep("find");
              }}
            >
              <Icon name="back" size={14} />
              {words.devices.back}
            </button>
            <span className="grow" />
            {problem && target && (
              <button
                type="button"
                className="button main"
                disabled={busy}
                onClick={() => void startPair(target)}
              >
                {words.devices.pair}
              </button>
            )}
            <button type="button" className="button" onClick={closeConnectWizard}>
              {words.common.cancel}
            </button>
          </div>
        </>
      )}

      {step === "sync" && (
        <>
          <div style={{ display: "grid", gap: 10 }}>
            {target?.known && <DeviceCard device={target} />}
            <ReceiverCard />
          </div>
          <div className="row">
            <button type="button" className="button" onClick={() => setStep("find")}>
              <Icon name="back" size={14} />
              {words.devices.back}
            </button>
            <span className="grow" />
            <button type="button" className="button main" onClick={closeConnectWizard}>
              {words.common.done}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}

export function ConnectWizardLayer() {
  const open = useConnectWizard((state) => state.open);
  return open ? <ConnectWizardContent /> : null;
}
