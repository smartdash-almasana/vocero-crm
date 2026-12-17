import { withApiKey } from "@/server/api-v1/handler";
import * as h from "@/server/http/booking-item";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };
const runPatch = withApiKey("operate", h.PATCH);

export const PATCH = (req: Request, ctx: Params) => runPatch(req, ctx);
