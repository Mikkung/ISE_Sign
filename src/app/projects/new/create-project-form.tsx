"use client";

import { type FormEvent, useRef, useState } from "react";
import {
  cleanupPreparedProjectUploadAction,
  finalizeProjectUploadAction,
  prepareProjectUploadAction
} from "@/app/actions/projects";
import {
  academicPrograms,
  allowedAttachmentMimeTypes,
  maxAttachmentBytes,
  projectAttachmentFieldName,
  projectTypeCategories,
  type ProjectTypeCategory
} from "@/lib/project-request-validation";
import Link from "@/components/ui/navigation-link";
import { FeedbackNotice } from "@/components/ui/feedback-notice";
import { PendingContent, SlowOperationNotice } from "@/components/ui/pending-button";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { AuthenticatedRequesterIdentity } from "@/lib/student-directory";
import type { ProjectAdvisor } from "@/lib/types";
import { bangkokDate, getClosureDeadline, getDefaultProjectStartDate, getOpeningDeadline, getProjectOpeningError, shiftCalendarMonths, travelRequirements, travelRequirementLabels, type TravelRequirement } from "@/lib/project-deadlines";

function SubmitButton({
  children,
  disabled,
  loading,
  pendingLabel,
  value
}: {
  children: string;
  disabled?: boolean;
  loading: boolean;
  pendingLabel: string;
  value: "draft" | "submit";
}) {
  return (
    <button
      type="submit"
      name="intent"
      value={value}
      disabled={disabled || loading}
      aria-busy={loading}
      aria-label={loading ? pendingLabel : undefined}
      className={
        value === "submit"
          ? "rounded bg-ise-maroon px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-300"
          : "rounded border border-slate-300 px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:text-slate-400"
      }
    >
      <PendingContent pending={loading} label={pendingLabel}>{children}</PendingContent>
    </button>
  );
}

export function CreateProjectForm({
  advisors,
  error,
  requester,
  planningUnitId,
  planningCategory
}: {
  advisors: ProjectAdvisor[];
  error?: string;
  requester: AuthenticatedRequesterIdentity | null;
  planningUnitId?: string;
  planningCategory?: ProjectTypeCategory;
}) {
  const [projectType, setProjectType] = useState<string>(planningCategory ?? "CSR Trip");
  const [advisorId, setAdvisorId] = useState(() => advisors[0]?.id ?? "");
  const [travelRequirement, setTravelRequirement] = useState<TravelRequirement>("non_immigration");
  const [startDate, setStartDate] = useState(() => getDefaultProjectStartDate("non_immigration", bangkokDate()));
  const [endDate, setEndDate] = useState(() => shiftCalendarMonths(startDate, 1));
  const [endDateEdited, setEndDateEdited] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [submittingIntent, setSubmittingIntent] = useState<"draft" | "submit" | null>(null);
  const [clientError, setClientError] = useState("");
  const [progress, setProgress] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const submissionLock = useRef(false);
  const dateError = startDate && endDate && startDate > endDate ? "Start Date must not be later than End Date." : "";
  const fileError = files.find((file) => file.size > maxAttachmentBytes)
    ? "Each attachment must be 50 MB or smaller."
    : files.find((file) => !allowedAttachmentMimeTypes.includes((file.type || "application/octet-stream") as never))
      ? "One or more selected files use an unsupported file type."
      : "";
  const fileDescriptions = [
    "attachment-help",
    files.length > 0 ? "attachment-list" : "",
    fileError ? "attachment-error" : ""
  ].filter(Boolean).join(" ");
  const advisorError = advisors.length === 0
    ? "Project advisors are not configured yet."
    : !advisorId
      ? "Choose a project advisor."
      : "";
  const closureDeadline = endDate ? getClosureDeadline(endDate) : "";
  const openingDeadline = startDate ? getOpeningDeadline(startDate, travelRequirement) : "";
  const openingError = startDate ? getProjectOpeningError({ role: requester?.role ?? "student", startDate, travelRequirement }) : "";
  const submitDisabled = Boolean(!requester || dateError || fileError || advisorError || openingError);
  const isSubmitting = submittingIntent !== null;

  function updateStartDate(value: string) {
    setStartDate(value);
    if (!endDateEdited && value) {
      setEndDate(shiftCalendarMonths(value, 1));
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submissionLock.current || uncertain) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const intent: "draft" | "submit" = submitter?.value === "submit" ? "submit" : "draft";

    setClientError("");

    if (!requester) {
      setClientError("Sign in with a verified email before creating a project request.");
      return;
    }

    if (dateError || fileError || advisorError || openingError) {
      setClientError(dateError || fileError || advisorError || openingError || "");
      return;
    }

    if (intent === "submit" && files.length === 0) {
      setClientError("Add at least one attachment before submitting the project. You can save it as a draft without an attachment.");
      return;
    }

    submissionLock.current = true;
    setSubmittingIntent(intent);
    setProgress("Preparing secure upload…");

    const formData = new FormData(event.currentTarget);
    const payload = {
      title: String(formData.get("title") ?? ""),
      abstract: String(formData.get("abstract") ?? ""),
      academicProgram: String(formData.get("academicProgram") ?? ""),
      advisorId: String(formData.get("advisorId") ?? ""),
      travelRequirement,
      projectTypeCategory: String(formData.get("projectTypeCategory") ?? ""),
      projectTypeCustom: String(formData.get("projectTypeCustom") ?? ""),
      startDate: String(formData.get("startDate") ?? ""),
      endDate: String(formData.get("endDate") ?? ""),
      intent,
      planningUnitId,
      files: files.map((file, index) => ({
        clientFileId: `${index}:${file.name}:${file.size}:${file.lastModified}`,
        name: file.name,
        size: file.size,
        type: file.type || "application/octet-stream"
      }))
    };

    let preparedProjectId = "";
    let preparedStoragePaths: string[] = [];
    let uploadAuthorization = "";
    let finalizing = false;
    let navigating = false;

    async function cleanupPreparedFiles() {
      if (!preparedProjectId || preparedStoragePaths.length === 0) return;
      // A failed cleanup request must not overwrite the original upload feedback.
      await cleanupPreparedProjectUploadAction({
        projectId: preparedProjectId, uploadAuthorization, storagePaths: preparedStoragePaths
      }).catch(() => undefined);
    }

    try {
      const prepared = await prepareProjectUploadAction(payload);

      if (!prepared.ok) {
        setClientError(prepared.message);
        return;
      }

      preparedProjectId = prepared.projectId;
      uploadAuthorization = prepared.uploadAuthorization;
      preparedStoragePaths = prepared.files.map((file) => file.storagePath);

      if (prepared.files.length > 0) {
        const supabase = createSupabaseBrowserClient();
        const fileByClientId = new Map(payload.files.map((file, index) => [file.clientFileId, files[index]]));

        for (const upload of prepared.files) {
          const file = fileByClientId.get(upload.clientFileId);

          if (!file) {
            throw new Error("The selected file list changed before upload.");
          }

          setProgress(`Uploading ${file.name}…`);
          const { error: uploadError } = await supabase.storage
            .from("project-documents")
            .uploadToSignedUrl(upload.storagePath, upload.token, file, {
              contentType: upload.type,
              upsert: false
            });

          if (uploadError) {
            throw new Error(uploadError.message);
          }
        }
      }

      finalizing = true;
      setProgress(prepared.files.length > 0 ? "Verifying files and finalizing project…" : "Finalizing project…");
      const finalized = await finalizeProjectUploadAction({
        ...payload,
        projectId: prepared.projectId,
        uploadAuthorization,
        files: prepared.files.map((file) => ({
          clientFileId: file.clientFileId,
          documentId: file.documentId,
          storagePath: file.storagePath,
          name: file.name,
          size: file.size,
          type: file.type
        }))
      });

      if (!finalized.ok) {
        setClientError(finalized.message);
        await cleanupPreparedFiles();
        return;
      }

      setProgress(intent === "draft" ? "Draft saved. Opening project…" : "Project submitted. Opening project…");
      window.location.assign(finalized.redirectTo);
      navigating = true;
    } catch {
      if (finalizing) {
        setUncertain(true);
      } else {
        setClientError("The attachment upload could not be completed. Check your connection and selected files.");
        await cleanupPreparedFiles();
      }
    } finally {
      if (!navigating) {
        submissionLock.current = false;
        setSubmittingIntent(null);
        setProgress("");
      }
    }
  }

  return (
    <div className="space-y-5">
      <section className="rounded border border-slate-200 bg-white p-5 shadow-panel">
        <h3 className="font-semibold text-slate-950">Authenticated Requester</h3>
        {requester ? (
          <dl className="mt-4 grid gap-3 text-sm md:grid-cols-2">
            <div>
              <dt className="text-slate-500">Name</dt>
              <dd className="font-medium text-slate-900">{requester.displayName}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Email</dt>
              <dd className="font-medium text-slate-900">{requester.email}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Requester Type</dt>
              <dd className="font-medium capitalize text-slate-900">{requester.requesterType}</dd>
            </div>
            {requester.studentId ? (
              <div>
                <dt className="text-slate-500">Student ID</dt>
                <dd className="font-medium text-slate-900">{requester.studentId}</dd>
              </div>
            ) : null}
            {requester.organization ? (
              <div>
                <dt className="text-slate-500">Organization / Department</dt>
                <dd className="font-medium text-slate-900">{requester.organization}</dd>
              </div>
            ) : null}
          </dl>
        ) : (
          <p className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            Sign in with a verified email before creating a project request.
          </p>
        )}
      </section>

      <form onSubmit={handleSubmit} className="space-y-4 rounded border border-slate-200 bg-white p-5 shadow-panel">
        {error || clientError ? (
          <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {clientError || error}
          </p>
        ) : null}
        <label className="block">
          <span className="text-sm font-medium text-slate-700">Project Title</span>
          <input name="title" required className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
        </label>
        <label className="block">
          <span className="text-sm font-medium text-slate-700">Abstract</span>
          <textarea name="abstract" rows={5} className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
        </label>
        <label className="block">
          <span className="text-sm font-medium text-slate-700">Travel / Visa Requirement</span>
          <select name="travelRequirement" value={travelRequirement}
            onChange={(event) => setTravelRequirement(event.target.value as TravelRequirement)}
            className="mt-1 w-full rounded border border-slate-300 px-3 py-2">
            {travelRequirements.map((value) => <option key={value} value={value}>{travelRequirementLabels[value]}</option>)}
          </select>
        </label>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Academic Program</span>
            <select name="academicProgram" className="mt-1 w-full rounded border border-slate-300 px-3 py-2">
              <option value="">Select an academic program</option>
              {academicPrograms.map((program) => <option key={program} value={program}>{program}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Project Type</span>
            <select
              name="projectTypeCategory"
              value={projectType}
              onChange={(event) => setProjectType(event.target.value)}
              required
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2"
            >
              {projectTypeCategories.map((type) => <option key={type} value={type}>{type}</option>)}
            </select>
          </label>
        </div>
        {projectType === "Other" ? (
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Specify Project Type</span>
            <input name="projectTypeCustom" required maxLength={120} className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
          </label>
        ) : null}
        <label className="block">
          <span className="text-sm font-medium text-slate-700">Project Advisor</span>
          <select
            name="advisorId"
            value={advisorId}
            onChange={(event) => setAdvisorId(event.target.value)}
            required
            className="mt-1 w-full rounded border border-slate-300 px-3 py-2"
          >
            <option value="">Select a project advisor</option>
            {advisors.map((advisor) => (
              <option key={advisor.id} value={advisor.id}>
                {advisor.displayName} ({advisor.primaryEmail})
              </option>
            ))}
          </select>
          {advisorError ? <span className="mt-1 block text-sm text-red-700">{advisorError}</span> : null}
        </label>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Start Date</span>
            <input name="startDate" type="date" value={startDate} onChange={(event) => updateStartDate(event.target.value)} required className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
          </label>
          <label className="block">
            <span className="text-sm font-medium text-slate-700">End Date</span>
            <input
              name="endDate"
              type="date"
              value={endDate}
              onChange={(event) => {
                setEndDateEdited(true);
                setEndDate(event.target.value);
              }}
              required
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2"
            />
          </label>
        </div>
        <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
          <p className="font-medium text-slate-700">Project Opening Deadline</p>
          <p className="mt-1 text-slate-900">{openingDeadline || "-"}</p>
        </div>
        {openingError ? <p role="alert" className="text-sm text-red-700">{openingError}</p> : null}
        <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
          <p className="font-medium text-slate-700">Project Closeout Deadline</p>
          <p className="mt-1 text-slate-900">{closureDeadline || "-"}</p>
        </div>
        {dateError ? <p className="text-sm text-red-700">{dateError}</p> : null}
        <label className="block">
          <span className="text-sm font-medium text-slate-700">Attachment</span>
          <input
            name={projectAttachmentFieldName}
            type="file"
            multiple
            accept={allowedAttachmentMimeTypes.join(",")}
            aria-describedby={fileDescriptions}
            onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
            className="mt-1 w-full rounded border border-slate-300 px-3 py-2"
          />
        </label>
        <p id="attachment-help" className="text-sm text-slate-500">
          At least one attachment is required when submitting a project. You can save a draft without an attachment.
        </p>
        {files.length > 0 ? (
          <ul id="attachment-list" className="rounded border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
            {files.map((file) => {
              const mimeType = file.type || "application/octet-stream";
              const validationMessage = file.size > maxAttachmentBytes
                ? "File is larger than 50 MB."
                : !allowedAttachmentMimeTypes.includes(mimeType as (typeof allowedAttachmentMimeTypes)[number])
                  ? "Unsupported file type."
                  : "";

              return (
                <li className="break-words" key={`${file.name}-${file.size}`}>
                  <span>{file.name} ({Math.ceil(file.size / 1024)} KB)</span>
                  {validationMessage ? <span className="ml-2 text-red-700">{validationMessage}</span> : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {fileError ? <p id="attachment-error" className="text-sm text-red-700">{fileError}</p> : null}
        {uncertain && <FeedbackNotice tone="warning">
          We could not confirm whether the project was saved. Check <Link href="/projects" className="underline">Projects</Link> before trying again.
        </FeedbackNotice>}
        {progress && <p role="status" className="break-words text-sm text-slate-700">{progress}</p>}
        {isSubmitting && <SlowOperationNotice state="project list" />}
        <div className="flex flex-wrap justify-end gap-2">
          <SubmitButton
            value="draft"
            pendingLabel="Saving draft…"
            loading={submittingIntent === "draft"}
            disabled={submitDisabled || isSubmitting || uncertain}
          >
            Save Draft
          </SubmitButton>
          <SubmitButton
            value="submit"
            pendingLabel="Submitting project…"
            loading={submittingIntent === "submit"}
            disabled={submitDisabled || isSubmitting || uncertain}
          >
            Submit Project
          </SubmitButton>
        </div>
      </form>
    </div>
  );
}
