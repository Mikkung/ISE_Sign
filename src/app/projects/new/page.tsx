import Link from "@/components/ui/navigation-link";
import { CreateProjectForm } from "./create-project-form";
import { listProjectAdvisors } from "@/lib/data";
import { notFound } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { z } from "zod";
import { projectTypeCategories, type ProjectTypeCategory } from "@/lib/project-request-validation";
import { getAuthenticatedRequesterIdentity } from "@/lib/student-directory";

export default async function NewProjectPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string; planningUnit?: string }>;
}) {
  const [requester, advisors, { error, planningUnit }] = await Promise.all([
    getAuthenticatedRequesterIdentity(), listProjectAdvisors(), searchParams
  ]);

  let planningLabel: string | undefined;
  let planningCategory: ProjectTypeCategory | undefined;
  if (planningUnit) {
    if (!z.string().uuid().safeParse(planningUnit).success) notFound();
    const supabase = await createSupabaseServerClient();
    if (!supabase || !(await supabase.rpc("planning_can_submit", { p_unit: planningUnit })).data) notFound();
    const { data } = await supabase.from("planning_units").select("label,window_id").eq("id", planningUnit).maybeSingle();
    if (!data) notFound();
    planningLabel = data.label;
    const { data: window } = await supabase.from("planning_windows").select("category").eq("id", data.window_id).maybeSingle();
    planningCategory = projectTypeCategories.find(category => category === window?.category && category !== "Other");
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link href="/projects" className="inline-flex text-sm font-semibold text-ise-maroon hover:underline">
        ← Back to Projects
      </Link>
      <div>
        <h2 className="text-2xl font-semibold text-slate-950">Create Project</h2>
        <p className="mt-1 text-sm text-slate-500">
          Confirm your authenticated requester identity, add project details, attach supporting files, then save a draft or submit.
        </p>
      </div>
      {planningLabel && <p className="rounded border border-slate-200 bg-white p-3 text-sm">Planning submission for <strong>{planningLabel}</strong></p>}
      <CreateProjectForm advisors={advisors} requester={requester} error={error} planningUnitId={planningUnit} planningCategory={planningCategory} />
    </div>
  );
}
