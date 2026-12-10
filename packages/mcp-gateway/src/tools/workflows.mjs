// Saved workflow tools.
// Handlers receive (args, ctx); ctx carries the dispatcher state resolved before the handler lookup.
import { runWorkflow } from "../dispatch/workflow-store.mjs";
import { workflowStore } from "../dispatch/runtime-config.mjs";
import { asText } from "../dispatch/result-helpers.mjs";
import { childResultText } from "../registry/child-registry.mjs";

async function handle_workflow_save(args, ctx) {
        // ─── Registry / Bootstrap passthrough tools ───

return asText({ ok: true, workflow: await workflowStore.save(args, Boolean(args.overwrite)) });
}

async function handle_workflow_list(args, ctx) {
  return asText({ workflows: await workflowStore.list() });
}

async function handle_workflow_get(args, ctx) {
  return asText(await workflowStore.get(args.name));
}

async function handle_workflow_delete(args, ctx) {
  return asText(await workflowStore.delete(args.name));
}

async function handle_workflow_run(args, ctx) {
  const { context, dispatchGatewayTool } = ctx;
  const workflow = await workflowStore.get(args.name);
  return asText(await runWorkflow(workflow, {
    dryRun: Boolean(args.dry_run),
    execute: async (tool, toolArgs) => {
      const result = await dispatchGatewayTool(tool, toolArgs, { context });
      const text = childResultText(result);
      if (result?.isError) throw new Error(text || `Tool ${tool} failed`);
      try {
        const parsed = JSON.parse(text);
        if (parsed?.exit_code !== undefined && parsed.exit_code !== 0) throw new Error(`Tool ${tool} exited with code ${parsed.exit_code}`);
        if (parsed?.ok === false) throw new Error(parsed.error || `Tool ${tool} reported failure`);
      } catch (error) {
        if (error instanceof SyntaxError) { /* Non-JSON output can still be successful. */ }
        else throw error;
      }
      return text;
    },
  }));
}

export const workflowsHandlers = {
  workflow_save: handle_workflow_save,
  workflow_list: handle_workflow_list,
  workflow_get: handle_workflow_get,
  workflow_delete: handle_workflow_delete,
  workflow_run: handle_workflow_run,
};
