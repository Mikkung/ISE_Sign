"use client";

import { useState } from "react";
import { getClosureDeadline, getOpeningDeadline, travelRequirements, travelRequirementLabels, type TravelRequirement } from "@/lib/project-deadlines";
import type { Project } from "@/lib/types";

export function ProjectDateFields({ project }: { project: Pick<Project, "startDate" | "endDate" | "travelRequirement" | "openingDeadline" | "closureDeadline"> }) {
  const [startDate, setStartDate] = useState(project.startDate ?? "");
  const [endDate, setEndDate] = useState(project.endDate ?? "");
  const [travel, setTravel] = useState<TravelRequirement>(project.travelRequirement ?? "non_immigration");
  const standardOpening = startDate ? getOpeningDeadline(startDate, travel) : "";
  const customOpening = project.startDate && project.openingDeadline &&
    project.openingDeadline !== getOpeningDeadline(project.startDate, project.travelRequirement ?? "non_immigration");
  const opening = customOpening && project.openingDeadline! < standardOpening ? project.openingDeadline : standardOpening;
  const customClosure = project.endDate && project.closureDeadline && project.closureDeadline !== getClosureDeadline(project.endDate);
  const closure = customClosure ? project.closureDeadline : endDate ? getClosureDeadline(endDate) : "";
  return (
    <>
      <label className="block">
        <span className="text-sm font-medium text-slate-700">Travel / Visa Requirement</span>
        <select name="travelRequirement" value={travel} onChange={(event) => setTravel(event.target.value as TravelRequirement)}
          className="mt-1 w-full rounded border border-slate-300 px-3 py-2">
          {travelRequirements.map((value) => <option key={value} value={value}>{travelRequirementLabels[value]}</option>)}
        </select>
      </label>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="block">
          <span className="text-sm font-medium text-slate-700">Start Date</span>
          <input name="startDate" type="date" required value={startDate} onChange={(event) => setStartDate(event.target.value)} className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
        </label>
        <label className="block">
          <span className="text-sm font-medium text-slate-700">End Date</span>
          <input name="endDate" type="date" required value={endDate} onChange={(event) => setEndDate(event.target.value)} className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
        </label>
      </div>
      <dl className="grid gap-4 text-sm md:grid-cols-2">
        <div><dt className="font-medium text-slate-700">Project Opening Deadline</dt><dd>{opening || "-"}</dd></div>
        <div><dt className="font-medium text-slate-700">Project Closeout Deadline</dt><dd>{closure || "-"}</dd></div>
      </dl>
    </>
  );
}
