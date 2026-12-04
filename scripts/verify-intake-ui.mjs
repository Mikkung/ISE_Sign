import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import { browserLaunchOptions } from "./browser-launch-options.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(root, "presentation-build", "intake-uat");
const local = createRequire(path.join(root, "package.json"));
const tooling = createRequire(path.join(process.env.INTAKE_BROWSER_TOOLS || path.join(os.tmpdir(), "ise-intake-browser-tools"), "package.json"));
const { build } = tooling("esbuild");
const { chromium } = tooling("playwright");
await mkdir(output, { recursive: true });

const entry = `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {IntakeWorkspace} from '@/components/intake-workspace';
import {IntakeCaseActions} from '@/components/intake-case-actions';
import {IntakeDocuments} from '@/components/intake-documents';
import {IntakeWorkflowEditor} from '@/components/intake-workflow-editor';
import {IntakeUnavailable} from '@/components/intake-unavailable';
import {parseIntakeFilters,intakeTabs} from '@/lib/intake';
const owner='11111111-1111-4111-8111-111111111111', requester='22222222-2222-4222-8222-222222222222', other='33333333-3333-4333-8333-333333333333';
window.__fixtureEvents=[];
window.__fixtureAction=async(action,data)=>{window.__fixtureEvents.push({action,...(data instanceof FormData?Object.fromEntries(data):data)});await new Promise(r=>setTimeout(r,350));};
const profiles=[{id:owner,displayName:'Alex Morgan',role:'admin',isActive:true,position:'Intake officer'},{id:other,displayName:'Jordan Lee',role:'admin',isActive:true,position:'Intake officer'},{id:'44444444-4444-4444-8444-444444444444',displayName:'Dr Taylor Chen',role:'approver',isActive:true,position:'Faculty'}];
const docs=[{id:'document',documentType:'Attachment',versions:[{id:'55555555-5555-4555-8555-555555555555',active:true,fileSize:1024,uploadedAt:'2026-12-01T06:00:00Z',mimeType:'image/png',originalFileName:'Community-outreach-proposal-for-initial-review.png',versionNumber:2,sha256Hash:'a'.repeat(64)},{id:'66666666-6666-4666-8666-666666666666',active:false,fileSize:100,uploadedAt:'2026-11-30T06:00:00Z',mimeType:'image/png',originalFileName:'proposal-previous.png',versionNumber:1,sha256Hash:'b'.repeat(64)}]}];
const project={id:'77777777-7777-4777-8777-777777777777',title:'International community outreach and student engineering programme',code:'ISE-2026-0042',intakeModel:'officer_v1',status:'staff_review',initialReviewStatus:'in_review',assignedStaff:{id:owner,displayName:'Alex Morgan'},student:{id:requester},documents:docs,workflow:[]};
const steps=[{name:'Faculty certification',role:'approver',mode:'sequential',selectionMode:'any_active_role',approverIds:[],completionRule:'any',minimumApprovals:null,requiresSignature:true,dueAt:null}];
const templates=[{id:'template',name:'Academic project certification',active:true,projectTypeName:null,steps:[{name:'Faculty certification',mode:'sequential',completionRule:'any',minimumApprovals:null,certificationRequired:true},{name:'Administrative review',mode:'parallel',completionRule:'any',minimumApprovals:null,certificationRequired:false}]}];
const rows=Array.from({length:33},(_,i)=>({id:project.id+'-'+i,code:'ISE-2026-'+String(i+1).padStart(4,'0'),title:i%2?'Student engineering community outreach':'International project planning and faculty research collaboration',status:['submitted','staff_review','revision_required','staff_approved','approval_pending','completed'][i%6],type:i%2?'Community Service':'Academic Activity',requester:'Student '+(i+1),requesterEmail:'student'+(i+1)+'@example.invalid',ownerId:i%6===0?null:owner,ownerName:i%6===0?null:'Alex Morgan',submittedAt:'2026-12-01T06:00:00Z',updatedAt:'2026-12-01T06:00:00Z',initialReviewStatus:i%6===3?'passed':'in_review',workflowActivatedAt:i%6===4?'2026-12-01':null}));
function App(){
 const params=new URLSearchParams(location.search),view=params.get('view')||(location.pathname.startsWith('/admin/intake/')?'review':'list');
 const filters=parseIntakeFilters(Object.fromEntries(params));
 const selected=rows.filter(r=>(!filters.q||(r.title+' '+r.code).toLowerCase().includes(filters.q.toLowerCase()))&&(!filters.requester||(r.requester+' '+r.requesterEmail).toLowerCase().includes(filters.requester.toLowerCase()))&&(!filters.type||r.type.toLowerCase().includes(filters.type.toLowerCase()))&&(!filters.status||r.status===filters.status)&&(!filters.owner||(filters.owner==='unassigned'?!r.ownerId:r.ownerId===filters.owner)));
 const tabRows=t=>selected.filter(r=>t==='incoming'?r.status==='submitted'&&!r.ownerId:t==='my'?r.ownerId===owner&&!['completed','rejected','cancelled'].includes(r.status):t==='revision'?r.status==='revision_required':t==='awaiting'?r.status==='staff_approved':t==='approval'?r.status==='approval_pending':t==='history'?r.status==='completed':true);
 const counts=Object.fromEntries(intakeTabs.map(t=>[t,tabRows(t).length])),total=counts[filters.tab],pages=Math.max(1,Math.ceil(total/25)),page=Math.min(filters.page,pages);
 return <><header className="border-b border-slate-200 bg-white p-4"><div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3"><b className="text-ise-maroon">ISE Project Approval</b><span className="text-xs text-slate-500">ISOLATED FIXTURE | No login, database or email</span><nav aria-label="Fixture scenes" className="flex flex-wrap gap-4 text-sm">{['list','incoming','review','workflow','unavailable'].map(v=><a key={v} href={'/?view='+v}>{v}</a>)}</nav></div></header><main className="mx-auto max-w-7xl space-y-4 px-4 py-6">
 {view==='list'?<IntakeWorkspace filters={filters} items={tabRows(filters.tab).slice((page-1)*25,page*25)} counts={counts} total={total} pages={pages} page={page} officers={profiles.filter(p=>p.role==='admin')}/>:view==='workflow'?<><h2 className="text-2xl font-semibold">Approval Workflow</h2><IntakeWorkflowEditor projectId={project.id} requesterId={requester} initialSteps={steps} profiles={profiles} templates={templates} saveAction={d=>window.__fixtureAction('save',d)} activateAction={()=>window.__fixtureAction('activate',{})}/></>:view==='unavailable'?<IntakeUnavailable/>:<><p className="text-sm text-slate-500">{project.code}</p><h2 className="break-words text-2xl font-semibold">{project.title}</h2><p className="text-sm">Case owner: {view==='incoming'?'Unassigned':'Alex Morgan'}</p><IntakeDocuments documents={docs}/><IntakeCaseActions project={view==='incoming'?{...project,status:'submitted',assignedStaff:undefined,initialReviewStatus:'not_started'}:project} actorId={owner} officers={profiles.filter(p=>p.role==='admin')} reviewedVersionId={docs[0].versions[0].id}/></>}
 </main></>;
}
createRoot(document.getElementById('root')).render(<App/>);
`;

await writeFile(path.join(output, "fixture.jsx"), entry);
await build({ stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, format: "esm", platform: "browser", jsx: "automatic",
  outfile: path.join(output, "bundle.js"), logLevel: "silent", plugins: [{ name: "isolate-server-boundaries", setup(api) {
    api.onResolve({ filter: /^@\/app\/actions\/intake$/ }, () => ({ path: "actions", namespace: "fixture" }));
    api.onResolve({ filter: /^@\/lib\/data$/ }, () => ({ path: "data", namespace: "fixture" }));
    api.onResolve({ filter: /^next\/link$/ }, () => ({ path: "link", namespace: "fixture" }));
    api.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path: name }) => ({ contents: name === "actions" ? "export const transitionIntakeProjectAction=async(id,data)=>window.__fixtureAction('transition',data);" : name === "data" ? "export const intakePageSize=25;" : "import React from 'react';export default function Link({href,children,...rest}){return React.createElement('a',{href,...rest},children)}", resolveDir: root }));
    api.onResolve({ filter: /^@\// }, ({ path: name }) => ({ path: path.join(root, "src", `${name.slice(2)}${name.includes("components/") ? ".tsx" : ".ts"}`) }));
  } }] });
const postcss = local("postcss"), tailwind = local("tailwindcss");
const css = await postcss([tailwind({ content: [{ raw: entry, extension: "tsx" }, path.join(root, "src/components/intake-*.tsx"), path.join(root, "src/components/student-workflow-editor.tsx"), path.join(root, "src/components/ui/status-badge.tsx")],
  theme: { extend: { colors: { ise: { maroon: "#8B2332", maroonDark: "#651927", mist: "#F8F5F6" } } } }, plugins: [] })])
  .process(await readFile(path.join(root, "src/app/globals.css"), "utf8"), { from: undefined });
await writeFile(path.join(output, "style.css"), css.css);
const html = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Intake isolated fixture</title><link rel="stylesheet" href="/style.css"><body class="bg-slate-50"><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>';
await writeFile(path.join(output, "index.html"), html);
// A local PNG fixture replaces the secured document response; no storage is contacted.
let png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64");
const server = createServer(async (request, response) => {
  if (!["GET", "HEAD"].includes(request.method)) { response.writeHead(405).end(); return; }
  const url = new URL(request.url, "http://127.0.0.1");
  const asset = url.pathname === "/bundle.js" ? ["text/javascript", await readFile(path.join(output, "bundle.js"))] : url.pathname === "/style.css" ? ["text/css", css.css] :
    url.pathname.startsWith("/api/documents/") ? ["image/png", png] : ["text/html", html];
  response.writeHead(200, { "content-type": asset[0], "cache-control": "no-store" }); response.end(asset[1]);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const receipt = { startedAt: new Date().toISOString(), scope: "isolated component fixture, NOT full E2E or deployed RLS", server: "ephemeral loopback only", sourceComponents: ["IntakeWorkspace", "IntakeCaseActions", "IntakeDocuments", "IntakeWorkflowEditor", "StudentWorkflowEditor"], checks: [], screenshots: [], externalRequests: [], consoleErrors: [] };
let browser;
try {
  browser = await chromium.launch(browserLaunchOptions());
  const context = await browser.newContext();
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    receipt.externalRequests.push(route.request().url().split("?")[0]); return route.abort();
  });
  const documentPage = await context.newPage();
  await documentPage.setViewportSize({ width: 900, height: 620 });
  await documentPage.setContent('<main style="font:20px Arial;padding:42px;color:#17202a"><p style="color:#8b2332">ISE | ISOLATED DOCUMENT FIXTURE</p><h1>Community Outreach Proposal</h1><hr><p>Project: ISE-2026-0042</p><p>Requester: Student Fixture</p><p>Activity: Engineering design workshop</p><h2>Initial Review Attachments</h2><p>Programme, activity dates and budget summary.</p><p>This is synthetic browser evidence, not a real student document.</p></main>');
  png = await documentPage.screenshot({ path: path.join(output, "document-fixture.png") });
  await documentPage.close();
  const page = await context.newPage();
  page.on("pageerror", (error) => receipt.consoleErrors.push(error.message));
  const open = async (url) => { await page.goto(origin + url); await page.waitForSelector("main"); };
  const check = (name) => receipt.checks.push(name);
  const capture = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: page horizontal overflow`);
    await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
    receipt.screenshots.push(`${name}.png`);
  };
  for (const [size, viewport] of [["desktop", { width: 1440, height: 1000 }], ["mobile", { width: 390, height: 844 }]]) {
    await page.setViewportSize(viewport);
    await open("/admin/intake?tab=all"); await capture(`${size}-list`);
    assert.equal(await page.getByRole("navigation", { name: "Intake views" }).getByRole("link").count(), 7);
    await page.getByLabel("Project title or code").fill("outreach"); await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.waitForURL(/q=outreach/); assert((await page.locator("tbody tr").count()) > 0); check(`${size}: GET search filters`);
    await page.getByRole("link", { name: /Revision/ }).click(); await page.waitForURL(/tab=revision/); check(`${size}: tab preserves search`);
    await open("/admin/intake?tab=all"); await page.getByRole("link", { name: "Next page", exact: true }).click(); await page.waitForURL(/page=2/); check(`${size}: pagination`);
    await open("/?view=review"); await capture(`${size}-review`);
    const revision = page.locator('form').filter({ has: page.locator('input[name="action"][value="revision"]') });
    await revision.getByRole("button").click(); assert.equal(await page.evaluate(() => window.__fixtureEvents.length), 0);
    await revision.getByLabel("Reason", { exact: true }).fill("Please add the approved project budget."); await revision.getByRole("button").click();
    await page.waitForFunction(() => window.__fixtureEvents.some((event) => event.action === "revision")); check(`${size}: revision required reason and stub-only submit`);
    await open("/?view=incoming"); await page.getByRole("button", { name: "Claim Case" }).click();
    await page.waitForFunction(() => window.__fixtureEvents.some((event) => event.action === "claim")); check(`${size}: claim stub-only submit`);
    await open("/?view=workflow");
    await page.getByLabel("Initial configuration").selectOption("template"); await page.getByRole("button", { name: "Load Configuration" }).click();
    assert.match(await page.getByRole("alert").textContent(), /Choose a role/);
    await page.getByLabel("Role for Faculty certification", { exact: true }).selectOption("approver");
    await page.getByLabel("Role for Administrative review", { exact: true }).selectOption("admin");
    await page.getByRole("button", { name: "Load Configuration" }).click();
    const signatures = page.locator("label").filter({ has: page.getByText("Signature Required", { exact: true }) }).locator("select");
    assert.equal(await signatures.nth(0).inputValue(), "true"); assert.equal(await signatures.nth(1).inputValue(), "false");
    await capture(`${size}-template-signatures`); check(`${size}: explicit template roles and true/false signature preservation`);
    await page.getByRole("button", { name: "Save Workflow", exact: true }).click();
    await page.waitForFunction(() => window.__fixtureEvents.some((event) => event.action === "save"));
    assert(await page.getByRole("button", { name: "Activate Workflow" }).isDisabled()); check(`${size}: draft save stub and no implicit activation`);
    await open("/?view=workflow"); await page.getByLabel("Activate the saved workflow", { exact: true }).check();
    await page.getByRole("button", { name: "Activate Workflow", exact: true }).click(); await page.waitForFunction(() => window.__fixtureEvents.some((event) => event.action === "activate")); check(`${size}: explicit activation stub`);
    await open("/?view=unavailable"); await capture(`${size}-unavailable`);
  }
  assert.deepEqual(receipt.externalRequests, []); assert.deepEqual(receipt.consoleErrors, []);
  receipt.status = "pass";
} catch (error) { receipt.status = "fail"; receipt.failure = error.stack; process.exitCode = 1; }
finally {
  if (browser) await browser.close();
  await new Promise((resolve) => server.close(resolve));
  receipt.finishedAt = new Date().toISOString();
  await writeFile(path.join(output, "receipt.json"), JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify(receipt, null, 2));
}
