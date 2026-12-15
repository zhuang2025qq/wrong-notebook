import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { badRequest, internalError, notFound, validationError } from "@/lib/api-errors";
import { getAppTimeZone } from "@/lib/config";
import { createLogger } from "@/lib/logger";
import { accessibleErrorItemWhere, getNotebookAccessSets } from "@/lib/notebook-access";
import { prisma } from "@/lib/prisma";
import { trainingAddItemSchema } from "@/lib/schemas/training";
import { toDateString } from "@/lib/training/training-planner";

const logger = createLogger("api:training:items");

/** 可读范围（本人错题 + 共享错题本）的查询条件 */
async function readableErrorItemWhere(userId: string) {
    const access = await getNotebookAccessSets(userId);
    return accessibleErrorItemWhere(userId, access.readIds);
}

/** POST /api/training/items：手动把一道错题加入某天的训练清单 */
export const POST = withUser(async (req: Request, { user }: AuthenticatedContext) => {
    try {
        const parsed = trainingAddItemSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return validationError("Invalid request body", parsed.error.issues);
        }
        const timeZone = getAppTimeZone();
        const { errorItemId, date } = parsed.data;
        if (date < toDateString(new Date(), timeZone)) {
            return badRequest("Cannot add items to past days");
        }

        const item = await prisma.errorItem.findFirst({
            where: { AND: [await readableErrorItemWhere(user.id), { id: errorItemId }] },
            select: { id: true },
        });
        if (!item) {
            return notFound("Error item not found");
        }

        const created = await prisma.trainingQueueItem.upsert({
            where: {
                userId_errorItemId_date: { userId: user.id, errorItemId, date },
            },
            update: { status: "pending", source: "manual" },
            create: { userId: user.id, errorItemId, date, source: "manual" },
        });
        return NextResponse.json({ id: created.id, source: created.source, status: created.status });
    } catch (error) {
        logger.error({ error }, "手动添加训练任务失败");
        return internalError("Failed to add training item");
    }
});
