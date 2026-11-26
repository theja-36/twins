import { authAdminRequestResend } from "@/bff/handlers";
export const dynamic = "force-dynamic";
export const POST = async (req: Request, ctx: { params: Promise<{ id: string }> }) => authAdminRequestResend(req, (await ctx.params).id);
