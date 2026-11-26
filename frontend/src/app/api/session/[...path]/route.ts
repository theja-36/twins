import { relay, relayWrite } from "@/bff/handlers";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ path: string[] }> };
const read = async (req: Request, ctx: Ctx) => relay(req, (await ctx.params).path);
const write = async (req: Request, ctx: Ctx) => relayWrite(req, (await ctx.params).path);
// GET relays allow-listed reads. POST relays ONLY approve, reject and cancel of one decision (Stage 09.7), behind same-origin, CSRF, throttle and strict body validation. PUT, PATCH and DELETE answer 405 from the read handler.
export const GET = read, POST = write, PUT = read, PATCH = read, DELETE = read;
