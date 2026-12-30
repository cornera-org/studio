import { useState } from "react";
import { create } from "zustand";
import { formulaName } from "../screens/maths.tsx";
import { saveFormulas, useStudio, useText } from "../state/studio.ts";
import { Field } from "./fields.tsx";
import { Dialog } from "./menu.tsx";

export interface FormulaTemplate {
  id: string;
  name: string;
  text: string;
}

export const FORMULA_TEMPLATES: readonly FormulaTemplate[] = [
  {
    id: "coasting",
    name: "coasting",
    text: "if(abs(long_g) < 0.08 g and speed > 30 km/h, 1, 0)",
  },
  {
    id: "gps_lean",
    name: "gps_lean",
    text: "atan(lat_g / g) in deg",
  },
  {
    id: "trail_braking",
    name: "trail_braking",
    text: "gate(brake, abs(lat_g) > 0.3 g)",
  },
  {
    id: "full_throttle",
    name: "full_throttle",
    text: "if(throttle > 95 %, 1, 0)",
  },
  {
    id: "fork_velocity",
    name: "fork_velocity",
    text: "derivative(smooth(fork_travel, 0.1 s)) in mm/s",
  },
  {
    id: "wheel_power",
    name: "wheel_power",
    text: "gate(mass * long_g * speed, long_g > 0 g) in kW",
  },
  {
    id: "custom",
    name: "my_formula",
    text: "speed",
  },
];

const useFormulaWizard = create<{
  open: boolean;
  onCreated: ((name: string) => void) | null;
}>(() => ({ open: false, onCreated: null }));

export function openFormulaWizard(onCreated: (name: string) => void) {
  useFormulaWizard.setState({ open: true, onCreated });
}

export function closeFormulaWizard() {
  useFormulaWizard.setState({ open: false, onCreated: null });
}

function FormulaWizardContent({ onCreated }: { onCreated: (name: string) => void }) {
  const words = useText();
  const [selected, setSelected] = useState<FormulaTemplate>(
    FORMULA_TEMPLATES[0] ?? { id: "custom", name: "my_formula", text: "speed" },
  );
  const [name, setName] = useState(selected.name);
  const [edited, setEdited] = useState(false);

  const labels: Record<string, [string, string]> = {
    coasting: [words.maths.presetCoasting, words.maths.presetCoastingDesc],
    gps_lean: [words.maths.presetLean, words.maths.presetLeanDesc],
    trail_braking: [words.maths.presetTrail, words.maths.presetTrailDesc],
    full_throttle: [words.maths.presetWot, words.maths.presetWotDesc],
    fork_velocity: [words.maths.presetForkVel, words.maths.presetForkVelDesc],
    wheel_power: [words.maths.presetPower, words.maths.presetPowerDesc],
    custom: [words.maths.custom, words.maths.customDesc],
  };

  const pick = (tpl: FormulaTemplate) => {
    setSelected(tpl);
    if (!edited) setName(tpl.name);
  };

  const createFormula = async () => {
    const slug = formulaName(name) || selected.name;
    const current = useStudio.getState().formulas;
    if (!current.some((it) => it.name === slug)) {
      await saveFormulas([...current, { name: slug, text: selected.text }]);
    }
    onCreated(slug);
    closeFormulaWizard();
  };

  return (
    <Dialog
      title={words.maths.wizardTitle}
      className="dialog wide-dialog"
      onClose={closeFormulaWizard}
    >
      <div className="wizard-grid">
        {FORMULA_TEMPLATES.map((tpl) => {
          const [title, desc] = labels[tpl.id] ?? [tpl.name, ""];
          return (
            <button
              key={tpl.id}
              type="button"
              className="wizard-card"
              aria-pressed={selected.id === tpl.id}
              onClick={() => pick(tpl)}
            >
              <span className="wizard-card-text">
                <strong>{title}</strong>
                <span className="quiet">{desc}</span>
                <code className="formula-code-preview">{tpl.text}</code>
              </span>
            </button>
          );
        })}
      </div>
      <Field label={words.common.name}>
        <input
          className="input figure"
          value={name}
          placeholder={selected.name}
          onChange={(event) => {
            setEdited(true);
            setName(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") void createFormula();
          }}
        />
      </Field>
      <div className="row end">
        <button type="button" className="button" onClick={closeFormulaWizard}>
          {words.common.cancel}
        </button>
        <button type="button" className="button main" onClick={() => void createFormula()}>
          {words.common.add}
        </button>
      </div>
    </Dialog>
  );
}

export function FormulaWizardLayer() {
  const { open, onCreated } = useFormulaWizard();
  return open && onCreated ? <FormulaWizardContent onCreated={onCreated} /> : null;
}
