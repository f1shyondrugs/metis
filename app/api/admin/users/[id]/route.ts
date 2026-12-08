import { z } from "zod";
import { requireHostAdmin as requireAdmin } from "@/server/auth/api-auth";
import { deleteManagedUser, patchManagedUser } from "@/server/auth/admin-users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const updateSchema = z.object({
  username: z.string(), isAdmin: z.boolean(), password: z.string(),
  workspaceRoot: z.string(), osUsername: z.string().nullable(),
}).partial().strict().refine(value => Object.keys(value).length > 0);

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Params) {
  const auth = await requireAdmin(req);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await params;
  const body = updateSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Invalid account update." }, { status: 400 });
  try {
    const user = patchManagedUser(id, { ...body.data, actorUserId: auth.userId });
    return Response.json({ user });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update user.";
    const status = /not found/i.test(message) ? 404 : message === "Forbidden" ? 403 : /last admin|own account|unavailable|retired/i.test(message) ? 409 : 400;
    return Response.json({ error: message }, { status });
  }
}

export async function DELETE(req: Request, { params }: Params) {
  const auth = await requireAdmin(req);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await params;
  try {
    deleteManagedUser(id, auth.userId);
    return Response.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete user.";
    const status = /not found/i.test(message)
      ? 404
      : message === "Forbidden" ? 403 : /own account|last admin/i.test(message)
        ? 409
        : 400;
    return Response.json({ error: message }, { status });
  }
}
