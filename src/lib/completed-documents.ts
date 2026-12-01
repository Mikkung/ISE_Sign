import type { Project, ProjectDocument } from "./types";

export const completedDocumentType = "Completed Document";
export const activitySummaryReportDocumentType = "Activity Summary Report";

export function getCompletedDocument(project: Project): ProjectDocument | undefined {
  return project.documents.find((document) => document.documentType === completedDocumentType);
}

export function getActivitySummaryReport(project: Project): ProjectDocument | undefined {
  return project.documents.find((document) => document.documentType === activitySummaryReportDocumentType);
}

export function isCompletedDocument(document: ProjectDocument): boolean {
  return document.documentType === completedDocumentType;
}

export function isActivitySummaryReport(document: ProjectDocument): boolean {
  return document.documentType === activitySummaryReportDocumentType;
}
