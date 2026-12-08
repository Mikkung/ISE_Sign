"use client";

import { useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { ListPlus } from "lucide-react";
import type { WorkflowTemplateRecord } from "@/lib/data";
import { intakeTemplateSteps } from "@/lib/intake";
import type { StudentWorkflowStepInput, WorkflowProfileOption, WorkflowStepRole } from "@/lib/student-workflow";
import { StudentWorkflowEditor } from "./student-workflow-editor";
import { IntakeSubmitButton } from "./intake-submit-button";

function ActivationFields({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return <fieldset disabled={disabled || pending} className="flex flex-wrap items-center gap-4 disabled:opacity-50">
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" required />Activate the saved workflow</label>
    <IntakeSubmitButton icon="activate" disabled={disabled}>Activate Workflow</IntakeSubmitButton>
  </fieldset>;
}

export function IntakeWorkflowEditor({ projectId, requesterId, initialSteps, profiles, templates, saveAction, activateAction, savedSequence }: {
  projectId: string; requesterId: string; initialSteps: StudentWorkflowStepInput[]; profiles: WorkflowProfileOption[];
  savedSequence?: ReactNode; templates: WorkflowTemplateRecord[]; saveAction: (data: FormData) => void; activateAction: () => void;
}) {
  const [steps, setSteps] = useState(initialSteps);
  const [revision, setRevision] = useState(0);
  const [templateId, setTemplateId] = useState("");
  const [roles, setRoles] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const template = templates.find((item) => item.id === templateId);
  const options = profiles.filter((person) => person.id !== requesterId);
  function loadConfiguration() {
    setError("");
    try {
      const next = template ? intakeTemplateSteps(template, roles) : (() => {
        if (!name.trim() || !["staff", "approver", "admin"].includes(role)) throw new Error("Enter a step name and choose its role.");
        return [{ name: name.trim(), role: role as WorkflowStepRole, mode: "parallel" as const,
          selectionMode: "any_active_role" as const, approverIds: [], completionRule: "any" as const,
          minimumApprovals: null, requiresSignature: false, dueAt: null }];
      })();
      if (dirty && !window.confirm("Replace the unsaved workflow configuration?")) return;
      setSteps(next); setRevision((value) => value + 1); setDirty(true);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Check the configuration."); }
  }
  async function save(data: FormData) {
    setBusy(true);
    try { await saveAction(data); } finally { setBusy(false); }
  }
  async function activate() {
    setBusy(true);
    try { await activateAction(); } finally { setBusy(false); }
  }
  return <section aria-busy={busy}><fieldset disabled={busy} className="min-w-0 space-y-4">
    <div className="space-y-3 border-y border-slate-200 py-4">
      <div className="flex flex-wrap items-center gap-3"><h3 className="font-semibold">Workflow Draft</h3>{dirty && <span role="status" className="text-xs font-semibold text-amber-800">Unsaved changes</span>}</div>
      <label className="block max-w-lg text-sm font-medium">Initial configuration
        <select value={templateId} onChange={(event) => { setTemplateId(event.target.value); setRoles([]); setError(""); }} className="mt-1 w-full rounded border border-slate-300 p-2">
          <option value="">Custom workflow</option>{templates.filter((item) => item.active && item.steps.length).map((item) => <option key={item.id} value={item.id}>{item.name}{item.projectTypeName ? ` (${item.projectTypeName})` : ""}</option>)}
        </select></label>
      {template ? <div className="grid gap-3 sm:grid-cols-2">{template.steps.map((step, index) => <label key={`${template.id}-${index}`} className="min-w-0 text-sm">
        <span className="break-words">{index + 1}. {step.name}</span><select aria-label={`Role for ${step.name}`} value={roles[index] ?? ""} onChange={(event) => setRoles((current) => { const next = [...current]; next[index] = event.target.value; return next; })} className="mt-1 w-full rounded border border-slate-300 p-2">
          <option value="">Select role</option><option value="staff">Staff</option><option value="approver">Faculty Approver</option><option value="admin">Admin</option>
        </select></label>)}</div> : <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">First step name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={200} className="mt-1 w-full rounded border border-slate-300 p-2" /></label>
        <label className="text-sm">First step role<select value={role} onChange={(event) => setRole(event.target.value)} className="mt-1 w-full rounded border border-slate-300 p-2">
          <option value="">Select role</option><option value="staff">Staff</option><option value="approver">Faculty Approver</option><option value="admin">Admin</option>
        </select></label>
      </div>}
      <button type="button" onClick={loadConfiguration} className="inline-flex items-center gap-2 rounded border border-slate-300 px-3 py-2 text-sm font-semibold"><ListPlus aria-hidden="true" className="h-4 w-4" />Load Configuration</button>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
    {steps.length > 0 && <div onChangeCapture={() => setDirty(true)} onClickCapture={(event) => {
      const button = (event.target as HTMLElement).closest("button");
      if (button?.type === "button") setDirty(true);
    }}><StudentWorkflowEditor key={`${projectId}-${revision}`} action={save} initialSteps={steps} profiles={options} locked={busy}
      lockReason={busy ? "Saving workflow..." : undefined} showModeControl officerManaged showRestoreDefault={false} /></div>}
    {savedSequence}
    <form action={activate} className="border-t border-slate-200 pt-4"><ActivationFields disabled={!initialSteps.length || dirty || busy} /></form>
  </fieldset></section>;
}
