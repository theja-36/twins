import { traderLogin } from "@/bff/handlers";
export const dynamic = "force-dynamic";
export const POST = (req: Request) => traderLogin(req);
