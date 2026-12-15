import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { internalError, validationError } from "@/lib/api-errors";
import { getAppTimeZone } from "@/lib/config";
import { createLogger } from "@/lib/logger";
import { trainingWeekQuerySchema } from "@/lib/schemas/training";
import { getWeekStartString } from "@/lib/training/training-planner";
import { getWeekView } from "@/lib/training/training-queue";

const logger = createLogger("api:training:week");

/** GET /api/training/week?start=YYYY-MM-DD：周视图（start 缺省为本周，服务端归一化到周一） */
export const GET = withUser(async (req: Request, { user }: AuthenticatedContext) => {
    try {
        const { searchParams } = new URL(req.url);
        const parsed = trainingWeekQuerySchema.safeParse({
            start: searchParams.get("start") ?? undefined,
        });
        if (!parsed.success) {
            return validationError("Invalid query parameters", parsed.error.issues);
        }
        const weekStart = getWeekStartString(parsed.data.start ?? new Date().toISOString().slice(0, 10));
        const view = await getWeekView(user.id, weekStart, getAppTimeZone());
        return NextResponse.json(view);
    } catch (error) {
        logger.error({ error }, "读取训练周视图失败");
        return internalError("Failed to load training week");
    }
});
