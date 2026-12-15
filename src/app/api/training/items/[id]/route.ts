import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { badRequest, internalError, notFound, validationError } from "@/lib/api-errors";
import { getAppTimeZone } from "@/lib/config";
import { createLogger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { trainingPatchItemSchema } from "@/lib/schemas/training";
import { toDateString } from "@/lib/training/training-planner";

const logger = createLogger("api:training:items:id");

type RouteContext = { params: Promise<{ id: string }> };

/** PATCH /api/training/items/[id]：勾选完成/跳过，或把任务移到另一天 */
export const PATCH = withUser(async (req: Request, { user, params }: RouteContext & AuthenticatedContext) => {
    const { id } = await params;
    try {
        const parsed = trainingPatchItemSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return validationError("Invalid request body", parsed.error.issues);
        }
        const timeZone = getAppTimeZone();
        const existing = await prisma.trainingQueueItem.findUnique({
            where: { id },
            select: { id: true, userId: true, date: true },
        });
        if (!existing || existing.userId !== user.id) {
            return notFound("Training item not found");
        }
        if (parsed.data.date && parsed.data.date < toDateString(new Date(), timeZone)) {
            return badRequest("Cannot move items to past days");
        }

        const updated = await prisma.trainingQueueItem.update({
            where: { id },
            data: {
                ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
                ...(parsed.data.date !== undefined ? { date: parsed.data.date } : {}),
            },
            select: { id: true, status: true, date: true, source: true },
        });
        return NextResponse.json(updated);
    } catch (error) {
        logger.error({ error }, "更新训练任务失败");
        return internalError("Failed to update training item");
    }
});
