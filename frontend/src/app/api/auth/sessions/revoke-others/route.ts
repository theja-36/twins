import { revokeOtherSessions } from "@/bff/handlers";
export const dynamic = "force-dynamic";
export const POST = (req: Request) => revokeOtherSessions(req);
