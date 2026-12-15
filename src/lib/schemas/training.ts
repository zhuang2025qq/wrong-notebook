import { z } from "zod";

/** YYYY-MM-DD 日历日（应用时区） */
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** PUT /api/training/config 请求体 */
export const trainingConfigUpdateSchema = z.object({
    dailyCount: z.number().int().min(3).max(50).optional(),
    weakRatio: z.number().int().min(0).max(100).optional(),
    enabled: z.boolean().optional(),
});

/** GET /api/training/week 查询参数（start 为周内任意一天，服务端归一化到周一） */
export const trainingWeekQuerySchema = z.object({
    start: dateString.optional(),
});

/** POST /api/training/regenerate 请求体 */
export const trainingRegenerateSchema = z.object({
    date: dateString,
});

/** POST /api/training/items 请求体（手动加题） */
export const trainingAddItemSchema = z.object({
    errorItemId: z.string().trim().min(1),
    date: dateString,
});

/** PATCH /api/training/items/[id] 请求体 */
export const trainingPatchItemSchema = z
    .object({
        status: z.enum(["pending", "done", "skipped"]).optional(),
        date: dateString.optional(),
    })
    .refine((value) => value.status !== undefined || value.date !== undefined, {
        message: "status or date is required",
    });

/** GET /api/training/search 查询参数（手动加题的候选搜索） */
export const trainingSearchQuerySchema = z.object({
    query: z.string().trim().max(200).optional(),
    subjectId: z.string().trim().min(1).optional(),
});
