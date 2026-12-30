import { useState } from "react";
import { create } from "zustand";
import { addSheet, addSheetFromTemplate, currentSheet } from "../layout/edit.ts";
import { useText } from "../state/studio.ts";
import { SHEET_TEMPLATES, type SheetTemplateId } from "../state/workbook.ts";
import { Field } from "./fields.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { Dialog } from "./menu.tsx";

const useSheetWizard = create<{ open: boolean }>(() => ({ open: false }));

export function openSheetWizard() {
  useSheetWizard.setState({ open: true });
}

export function closeSheetWizard() {
  useSheetWizard.setState({ open: false });
}

const TEMPLATE_ICONS: Record<SheetTemplateId, IconName> = {
  compare: "traces",
  corners: "corners",
  braking: "histogram",
  engine: "values",
  chassis: "scatter",
  blank: "plus",
};

function SheetWizardContent() {
  const words = useText();
  const titles: Record<SheetTemplateId, string> = {
    compare: words.sheets.compare,
    corners: words.sheets.corners,
    braking: words.sheets.braking,
    engine: words.sheets.engine,
    chassis: words.sheets.chassis,
    blank: words.sheets.blank,
  };
  const descriptions: Record<SheetTemplateId, string> = {
    compare: words.sheets.compareDesc,
    corners: words.sheets.cornersDesc,
    braking: words.sheets.brakingDesc,
    engine: words.sheets.engineDesc,
    chassis: words.sheets.chassisDesc,
    blank: words.sheets.blankDesc,
  };
  const [selected, setSelected] = useState<SheetTemplateId>("compare");
  const [name, setName] = useState(titles.compare);
  const [edited, setEdited] = useState(false);
  const current = currentSheet();

  const pickTemplate = (id: SheetTemplateId) => {
    setSelected(id);
    if (!edited) setName(titles[id]);
  };

  const createSheet = () => {
    closeSheetWizard();
    addSheetFromTemplate(name, selected);
  };

  return (
    <Dialog
      title={words.sheets.wizardTitle}
      className="dialog wide-dialog"
      onClose={closeSheetWizard}
    >
      <span className="label">{words.sheets.template}</span>
      <div className="wizard-grid">
        {SHEET_TEMPLATES.map((id) => (
          <button
            key={id}
            type="button"
            className="wizard-card"
            aria-pressed={selected === id}
            onClick={() => pickTemplate(id)}
          >
            <span className="wizard-card-icon">
              <Icon name={TEMPLATE_ICONS[id]} size={18} />
            </span>
            <span className="wizard-card-text">
              <strong>{titles[id]}</strong>
              <span className="quiet">{descriptions[id]}</span>
            </span>
          </button>
        ))}
      </div>
      <Field label={words.common.name}>
        <input
          className="input"
          value={name}
          placeholder={words.sheets.new}
          onChange={(event) => {
            setEdited(true);
            setName(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") createSheet();
          }}
        />
      </Field>
      <div className="row">
        {current && (
          <button
            type="button"
            className="button"
            onClick={() => {
              closeSheetWizard();
              addSheet(current);
            }}
          >
            {words.workbook.duplicateSheet}
          </button>
        )}
        <span className="grow" />
        <button type="button" className="button" onClick={closeSheetWizard}>
          {words.common.cancel}
        </button>
        <button type="button" className="button main" onClick={createSheet}>
          {words.sheets.create}
        </button>
      </div>
    </Dialog>
  );
}

export function SheetWizardLayer() {
  const open = useSheetWizard((state) => state.open);
  return open ? <SheetWizardContent /> : null;
}
