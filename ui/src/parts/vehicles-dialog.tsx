import { useState } from "react";
import { create } from "zustand";
import { newId } from "../layout/tree.ts";
import { formulaName } from "../screens/maths.tsx";
import type { Constant, Vehicle } from "../service/types.ts";
import { deleteVehicle, saveVehicle, text, useStudio, useText } from "../state/studio.ts";
import { askSure } from "./ask.tsx";
import { NumberInput, TextInput } from "./fields.tsx";
import { Icon } from "./icons.tsx";
import { Dialog } from "./menu.tsx";

export type VehiclePresetId = "moto" | "car" | "kart" | "blank";

export const VEHICLE_PRESETS: Record<VehiclePresetId, Constant[]> = {
  moto: [{ name: "mass", value: 195, unit: "kg" }],
  car: [{ name: "mass", value: 1350, unit: "kg" }],
  kart: [{ name: "mass", value: 165, unit: "kg" }],
  blank: [],
};

const PRESET_IDS: readonly VehiclePresetId[] = ["moto", "car", "kart", "blank"];

const useVehiclesDialog = create<{ open: boolean; selectedId: string | null }>(() => ({
  open: false,
  selectedId: null,
}));

export function openVehiclesDialog(vehicleId?: string | null) {
  useVehiclesDialog.setState({ open: true, selectedId: vehicleId ?? null });
}

export function closeVehiclesDialog() {
  useVehiclesDialog.setState({ open: false });
}

function VehicleEditor({ vehicle }: { vehicle: Vehicle }) {
  const words = useText();
  const { constants } = vehicle;
  const change = (next: Constant[]) => void saveVehicle({ ...vehicle, constants: next });
  const edit = (index: number, part: Partial<Constant>) =>
    change(constants.map((it, at) => (at === index ? { ...it, ...part } : it)));

  return (
    <div className="vehicle-editor">
      <div className="row">
        <TextInput
          value={vehicle.name}
          aria-label={words.common.name}
          onCommit={(name) => {
            const trimmed = name.trim();
            if (trimmed) void saveVehicle({ ...vehicle, name: trimmed });
          }}
        />
        <button
          type="button"
          className="button bad"
          onClick={async () => {
            const { common } = text();
            if (await askSure(vehicle.name, common.delete, common.delete)) {
              await deleteVehicle(vehicle.id);
              useVehiclesDialog.setState({ selectedId: null });
            }
          }}
        >
          {words.common.delete}
        </button>
      </div>
      <p className="quiet">{words.maths.constantsHint}</p>
      <table>
        <thead>
          <tr>
            <th>{words.common.name}</th>
            <th className="left">{words.common.value}</th>
            <th className="left">{words.common.unit}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {constants.map((it, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: names change while typing
            <tr key={index}>
              <td>
                <TextInput
                  className="input figure"
                  value={it.name}
                  aria-label={words.common.name}
                  onCommit={(name) => edit(index, { name: formulaName(name) || it.name })}
                />
              </td>
              <td>
                <NumberInput
                  value={it.value}
                  aria-label={words.common.value}
                  onCommit={(value) => value !== undefined && edit(index, { value })}
                />
              </td>
              <td>
                <TextInput
                  value={it.unit}
                  aria-label={words.common.unit}
                  onCommit={(unit) => edit(index, { unit })}
                />
              </td>
              <td>
                <button
                  type="button"
                  className="button plain"
                  aria-label={words.common.delete}
                  onClick={() => change(constants.filter((one) => one !== it))}
                >
                  <Icon name="close" size={14} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div>
        <button
          type="button"
          className="button"
          onClick={() => {
            const name = constants.length === 0 ? "mass" : `constant_${constants.length + 1}`;
            change([...constants, { name, value: 200, unit: constants.length === 0 ? "kg" : "" }]);
          }}
        >
          <Icon name="plus" size={14} />
          {words.common.add}
        </button>
      </div>
    </div>
  );
}

function VehiclesDialogContent() {
  const words = useText();
  const vehicles = useStudio((state) => state.vehicles);
  const selectedId = useVehiclesDialog((state) => state.selectedId);
  const [preset, setPreset] = useState<VehiclePresetId>("moto");
  const [draftName, setDraftName] = useState("");

  const presetLabels: Record<VehiclePresetId, string> = {
    moto: words.vehicles.presetMoto,
    car: words.vehicles.presetCar,
    kart: words.vehicles.presetKart,
    blank: words.vehicles.presetBlank,
  };

  const active = vehicles.find((it) => it.id === selectedId) ?? vehicles[0] ?? null;

  const createVehicle = async () => {
    const name = draftName.trim() || presetLabels[preset];
    const id = newId();
    const constants = VEHICLE_PRESETS[preset].map((it) => ({ ...it }));
    await saveVehicle({ id, name, constants });
    setDraftName("");
    useVehiclesDialog.setState({ selectedId: id });
  };

  return (
    <Dialog
      title={words.vehicles.title}
      className="dialog wide-dialog"
      onClose={closeVehiclesDialog}
    >
      <div className="vehicles-split">
        <div className="vehicles-side">
          <div className="list">
            {vehicles.map((it) => (
              <button
                key={it.id}
                type="button"
                aria-current={it === active}
                onClick={() => useVehiclesDialog.setState({ selectedId: it.id })}
              >
                <Icon name="vehicle" size={15} />
                <span className="grow" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                  {it.name}
                </span>
                <small>{it.constants.length}</small>
              </button>
            ))}
          </div>
          {vehicles.length === 0 && <p className="quiet">{words.vehicles.empty}</p>}
          <hr className="sep" />
          <div className="chips">
            {PRESET_IDS.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={preset === id}
                onClick={() => setPreset(id)}
              >
                {presetLabels[id]}
              </button>
            ))}
          </div>
          <div className="row">
            <input
              className="input grow"
              value={draftName}
              placeholder={words.maths.newVehicle}
              aria-label={words.common.name}
              onChange={(event) => setDraftName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void createVehicle();
              }}
            />
            <button type="button" className="button main" onClick={() => void createVehicle()}>
              <Icon name="plus" size={14} />
              {words.common.add}
            </button>
          </div>
        </div>
        <div className="vehicles-main">
          {active ? (
            <VehicleEditor key={active.id} vehicle={active} />
          ) : (
            <div className="empty">
              <span className="quiet">{words.vehicles.empty}</span>
            </div>
          )}
        </div>
      </div>
      <div className="row end">
        <button type="button" className="button" onClick={closeVehiclesDialog}>
          {words.common.close}
        </button>
      </div>
    </Dialog>
  );
}

export function VehiclesDialogLayer() {
  const open = useVehiclesDialog((state) => state.open);
  return open ? <VehiclesDialogContent /> : null;
}
