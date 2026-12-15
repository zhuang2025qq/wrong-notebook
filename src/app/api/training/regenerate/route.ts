import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { badRequest, internalError, validationError } from "@/lib/api-errors";
import { getAppTimeZone } from "@/lib/config";
import { createLogger } from "@/lib/logger";
import { trainingRegenerateSchema } from "@/lib/schemas/training";
import { toDateString } from "@/lib/training/training-planner";
import { regenerateDay } from "@/lib/training/training-queue";

const logger = createLogger("api:training:regenerate");

/** POST /api/training/regenerate：重排某一天（保留已做/跳过/手动项，替换自动项） */
export const POST = withUser(async (req: Request, { user }: AuthenticatedContext) => {
    try {
        const parsed = trainingRegenerateSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return validationError("Invalid request body", parsed.error.issues);
        }
        const timeZone = getAppTimeZone();
        const date = parsed.data.date;
        // 防御异常日期（如 2026-02-30）：必须能按 UTC 锚点原样往返
        if (new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
            return badRequest("Invalid date");
        }
        if (date < toDateString(new Date(), timeZone)) {
            return badRequest("Cannot regenerate past days");
        }
        await regenerateDay(user.id, date, timeZone);
        return NextResponse.json({ ok: true });
    } catch (error) {
        logger.error({ error }, "重排训练日失败");
        return internalError("Failed to regenerate training day");
    }
});
