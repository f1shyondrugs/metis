// Research plan/report/progress and image/file attachment tools.
// Handlers receive (args, ctx); ctx carries the dispatcher state resolved before the handler lookup.
import { internalLeaseHeaders, INTERNAL_FILE_URL } from "../dispatch/runtime-config.mjs";
import { readInternalJson, provideFile } from "../dispatch/execution-context.mjs";
import { asText } from "../dispatch/result-helpers.mjs";

async function handle_research_plan(args, ctx) {
  const { options, context, researchWorkflow } = ctx;
  return asText(await researchWorkflow.plan(args, context, options));
}

async function handle_research_report(args, ctx) {
  const { context, researchWorkflow } = ctx;
  return asText(await researchWorkflow.report(args, context));
}

async function handle_research_progress(args, ctx) {
  const { context, researchWorkflow } = ctx;
  return asText(await researchWorkflow.progress(args, context));
}

async function handle_inspect_image(args, ctx) {
  const { context } = ctx;
  if(!context.userId||!context.chatId||!context.jobId)throw Error("Image inspection requires an authenticated chat run.");
  const response=await fetch(INTERNAL_FILE_URL,{method:"POST",headers:{
    "Content-Type":"application/json",Authorization:`Bearer ${String(process.env.MCP_BEARER_TOKEN||"").trim()}`,
    "X-AI-Chat-Id":context.chatId,"X-AI-Chat-User-Id":context.userId,"X-AI-Chat-Job-Id":context.jobId,...internalLeaseHeaders(context)
  },body:JSON.stringify({action:"inspect_image",attachment_id:args.attachment_id,...(args.crop!==undefined?{crop:args.crop}:{})}),signal:AbortSignal.timeout(30_000)});
  return await readInternalJson(response,"Image inspection");
}

async function handle_provide_file(args, ctx) {
  const { context } = ctx;
  return asText(await provideFile(args, context));
}

export const attachmentsHandlers = {
  research_plan: handle_research_plan,
  research_report: handle_research_report,
  research_progress: handle_research_progress,
  inspect_image: handle_inspect_image,
  provide_file: handle_provide_file,
};
