import { z } from "zod";
import { requireHostAdmin as requireAdmin } from "@/server/auth/api-auth";
import {
  createManagedUser,
  listAdminUsers,
} from "@/server/auth/admin-users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if ("error" in auth && auth.error) return auth.error;
  return Response.json({ users: listAdminUsers() });
}

export async function POST(req: Request) {
  const auth = await requireAdmin(req);
  if ("error" in auth && auth.error) return auth.error;
  const parsed = z.object({
    username: z.string(), password: z.string(), workspaceRoot: z.string().optional(),
    isAdmin: z.boolean().optional(), privilegedMapping: z.boolean().optional(), osUsername: z.string().optional(),
  }).strict().safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid account details." }, { status: 400 });
  const body = parsed.data;
  try {
    const user = createManagedUser({
      username: body.username || "",
      password: body.password || "",
      workspaceRoot: body.workspaceRoot,
      isAdmin: body.isAdmin,
      actorUserId: auth.userId,
      privilegedMapping: body.privilegedMapping === true,
      osUsername: body.osUsername,
    });
    return Response.json({ user }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create user.";
    const status = /already taken/i.test(message) ? 409 : message === "Forbidden" ? 403 : 400;
    return Response.json({ error: message }, { status });
  }
}
