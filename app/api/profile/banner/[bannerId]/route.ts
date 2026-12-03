import { getAuthenticatedUser } from "@/server/auth/auth";
import { profileBannerResponse } from "@/server/account/profile-banners";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(req: Request, {params}: {params:Promise<{bannerId:string}>}) {
  const [{bannerId}, user] = await Promise.all([params, getAuthenticatedUser(req)]);
  return profileBannerResponse(bannerId, user?.id, req.headers.get("if-none-match"));
}
