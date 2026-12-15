import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { internalError, validationError } from "@/lib/api-errors";
import { createLogger } from "@/lib/logger";
import { trainingConfigUpdateSchema } from "@/lib/schemas/training";
import { getTrainingConfig, updateTrainingConfig } from "@/lib/training/training-queue";

const logger = createLogger("api:training:config");

/** GET /api/training/config：当前用户训练计划配置（不存在时按默认值创建） */
export const GET = withUser(async (_req: Request, { user }: AuthenticatedContext) => {
    try {
        const config = await getTrainingConfig(user.id);
        return NextResponse.json(config);
    } catch (error) {
        logger.error({ error }, "读取训练配置失败");
        return internalError("Failed to load training config");
    }
});

/** PUT /api/training/config：更新每日题数/薄弱占比/开关 */
export const PUT = withUser(async (req: Request, { user }: AuthenticatedContext) => {
    try {
        const parsed = trainingConfigUpdateSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return validationError("Invalid request body", parsed.error.issues);
        }
        const config = await updateTrainingConfig(user.id, parsed.data);
        return NextResponse.json(config);
    } catch (error) {
        logger.error({ error }, "更新训练配置失败");
        return internalError("Failed to update training config");
    }
});
