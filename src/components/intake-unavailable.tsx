import { AlertTriangle } from "lucide-react";
import Link from "@/components/ui/navigation-link";
import { intakeUnavailableMessage } from "@/lib/intake";

export function IntakeUnavailable({ message = intakeUnavailableMessage }: { message?: string }) {
  return <section role="alert" className="space-y-3 border-l-4 border-amber-600 bg-amber-50 p-4 text-sm text-amber-950">
    <h2 className="flex items-center gap-2 text-lg font-semibold"><AlertTriangle aria-hidden="true" className="h-5 w-5" />Project Intake Unavailable</h2>
    <p>{message}</p><Link href="/projects" className="font-semibold underline">Back to Projects</Link>
  </section>;
}
