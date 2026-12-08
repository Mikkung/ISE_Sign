"use client";

import { useRef, useState } from "react";
import { planningEmails, type PlanningUnit } from "@/lib/planning";

export type UnitFields = Pick<PlanningUnit, "kind" | "label"> & {
  expected: number | null; submitters: string; notify: string; group: string;
};

const blank: UnitFields = { kind: "individual", label: "", expected: 1, submitters: "", notify: "", group: "" };

export function UnitsEditor({ initial, groups }: { initial: UnitFields[]; groups: { id: string; name: string; emails: string[] }[] }) {
  const [units, setUnits] = useState(() => (initial.length ? initial : [blank]).map((unit, id) => ({ ...unit, id })));
  const nextId = useRef(units.length);
  return <fieldset className="space-y-3">
    <legend className="font-semibold">Submission responsibilities</legend>
    <p className="text-sm text-slate-600">Set one target per responsible person or group. Notification-only recipients cannot submit on its behalf.</p>
    {units.map((unit, index) => {
      const update = (patch: Partial<UnitFields>) => setUnits(current => current.map(row => row.id === unit.id ? { ...row, ...patch } : row));
      const canSubmit = new Set(planningEmails(unit.submitters));
      const group = groups.find(item => item.id === unit.group);
      const recipients = new Set([...canSubmit, ...planningEmails(unit.notify), ...(group?.emails ?? [])]);
      return <fieldset key={unit.id} className="grid gap-3 rounded border border-slate-200 p-3 sm:grid-cols-2">
        <legend className="px-1 text-sm font-medium">Responsibility {index + 1}</legend>
        <label>Name<input name="label" required maxLength={120} value={unit.label} onChange={e => update({ label: e.target.value })} /></label>
        <label>Type<select name="kind" value={unit.kind} onChange={e => update({ kind: e.target.value as PlanningUnit["kind"] })}>
          <option value="individual">Individual</option><option value="organization">Organization or committee</option>
          <option value="program">Academic program</option><option value="open">Open submissions</option>
        </select></label>
        <label>Expected submissions<input name="expected" type="number" min={1} max={1000} readOnly={unit.kind === "open"}
          value={unit.kind === "open" ? "" : unit.expected ?? ""} required={unit.kind !== "open"}
          onChange={e => update({ expected: e.target.value ? Number(e.target.value) : null })} /></label>
        <label>Notification group<select name="group" value={unit.group} onChange={e => update({ group: e.target.value })}>
          <option value="">None</option>{groups.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>Authorized submitter emails<textarea name="submitters" rows={2} value={unit.submitters} onChange={e => update({ submitters: e.target.value })} /></label>
        <label>Additional notification emails<textarea name="notify" rows={2} value={unit.notify} onChange={e => update({ notify: e.target.value })} /></label>
        <p className="text-sm text-slate-600">{canSubmit.size} authorized to submit · {recipients.size} notification recipients</p>
        <button type="button" className="justify-self-start text-sm font-medium text-ise-maroon" onClick={() => setUnits(current => current.filter(row => row.id !== unit.id))}>Remove responsibility {index + 1}</button>
      </fieldset>;
    })}
    <button type="button" className="text-sm font-semibold text-ise-maroon" onClick={() => { const id = nextId.current++; setUnits(current => [...current, { ...blank, id }]); }}>Add responsibility</button>
  </fieldset>;
}
