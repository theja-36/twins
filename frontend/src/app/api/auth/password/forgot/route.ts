import { authForgot } from "@/bff/handlers";
export const dynamic = "force-dynamic";
export const POST = (req: Request) => authForgot(req);
