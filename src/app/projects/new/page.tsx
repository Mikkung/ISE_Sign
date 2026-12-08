import Link from "@/components/ui/navigation-link";
import { CreateProjectForm } from "./create-project-form";
import { listProjectAdvisors } from "@/lib/data";
import { getAuthenticatedRequesterIdentity } from "@/lib/student-directory";

export default async function NewProjectPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const [requester, advisors, { error }] = await Promise.all([
    getAuthenticatedRequesterIdentity(), listProjectAdvisors(), searchParams
  ]);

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
      <CreateProjectForm advisors={advisors} requester={requester} error={error} />
    </div>
  );
}
