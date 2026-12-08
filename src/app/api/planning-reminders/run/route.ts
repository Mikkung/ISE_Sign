import { NextResponse } from "next/server";
import { createEmailProvider, smtpFailureDiagnostic } from "@/lib/email";
import { bangkokDisplay, type PlanningRule } from "@/lib/planning";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 30;

type Delivery = {
  title: string; email: string; kind: PlanningRule; channel: "in_app" | "email";
  window_id: string; recipient_id: string | null; opens_at: string; closes_at: string;
};

const subjects: Record<PlanningRule, string> = {
  prepare: "Prepare for an upcoming submission window",
  opening: "A project submission window is open",
  closing: "Project submissions are due soon",
  missing: "A planned project submission is missing",
  extension: "A project submission deadline was extended"
};

export async function POST(request: Request) {
  const secret = process.env.SCHEDULER_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const supabase = createSupabaseAdminClient();
  if (!supabase) return NextResponse.json({ error: "Planning scheduler unavailable." }, { status: 503 });
  const { data, error } = await supabase.rpc("planning_claim_delivery", { p_limit: 4 });
  if (error) return NextResponse.json({ error: "Could not claim planning deliveries." }, { status: 500 });
  const email = createEmailProvider();

  const results = await Promise.all(((data ?? []) as { id: string }[]).map(async ({ id }) => {
    const { data: checked, error: checkError } = await supabase.rpc("planning_delivery_eligible", { p_id: id });
    const item = (checked as Delivery[] | null)?.[0];
    let status = checkError ? "failed" : "suppressed";
    if (item) {
      const subject = subjects[item.kind];
      const text = `Opens ${bangkokDisplay(item.opens_at)}. Closes ${bangkokDisplay(item.closes_at)}. Bangkok time. Open ISE Sign and select Planning & Calendar for details.`;
      if (item.channel === "in_app") {
        const { error: insertError } = await supabase.from("notification_logs").insert({
          recipient_id: item.recipient_id, planning_window_id: item.window_id,
          channel: "in_app", type: `planning_${item.kind}`,
          subject, body: `${item.title}. ${text}`, status: "sent", sent_at: new Date().toISOString(), dedupe_key: `planning:${id}`
        });
        status = !insertError || insertError.code === "23505" ? "sent" : "unknown";
      } else {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          // Email uses trusted fixed text and dates. Staff-entered titles never enter the email.
          const sent = await Promise.race([
            email.send({ to: item.email, subject, text, html: `<p>${text.replace("&", "&amp;")}</p>` }),
            new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 12_000); })
          ]);
          status = sent === null ? "unknown" : sent.sent ? "sent" : "skipped";
        } catch (failure) {
          status = smtpFailureDiagnostic(failure).responseCode ? "failed" : "unknown";
        } finally {
          clearTimeout(timer);
        }
      }
    }
    const { error: finishError } = await supabase.rpc("planning_finish_delivery", { p_id: id, p_status: status });
    return finishError ? "unconfirmed" : status;
  }));

  return NextResponse.json({ processed: results.length, results });
}
