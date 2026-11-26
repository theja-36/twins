import { authReset } from "@/bff/handlers";
export const dynamic = "force-dynamic";
export const POST = (req: Request) => authReset(req);
