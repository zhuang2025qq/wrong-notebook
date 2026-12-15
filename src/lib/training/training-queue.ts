import "server-only";

import { getAppTimeZone } from "@/lib/config";
import { accessibleErrorItemWhere, getNotebookAccessSets } from "@/lib/notebook-access";
import { prisma } from "@/lib/prisma";
import { getReviewPlan, type ReviewRecord } from "@/lib/review-schedule";
import {
    addDaysToString,
    getWeekStartString,
    planDays,
    sortWeakCandidates,
    toDateString,
    TRAINING_MAX_DAILY_COUNT,
    TRAINING_MIN_DAILY_COUNT,
    type PlanDayInput,
    type TrainingSource,
    type TrainingStatus,
    type WeakCandidate,
} from "@/lib/training/training-planner";

export { TRAINING_MAX_DAILY_COUNT, TRAINING_MIN_DAILY_COUNT };
export type { TrainingSource, TrainingStatus };

export interface TrainingConfigData {
    userId: string;
    dailyCount: number;
    weakRatio: number;
    enabled: boolean;
}

/** 周视图任务行（API 返回结构） */
export interface TrainingQueueItemView {
    id: string;
    errorItemId: string;
    source: TrainingSource;
    status: TrainingStatus;
    seqNo: number | null;
    shortId: string | null;
    subjectId: string | null;
    questionType: string | null;
    unit: string | null;
    masteryLevel: number | null;
    questionExcerpt: string | null;
    nextReviewAt: string | null;
}

export interface TrainingDayView {
    date: string;
    total: number;
    done: number;
    skipped: number;
    completionRate: number;
    items: TrainingQueueItemView[];
}

/** 取默认配置（不存在则按默认值创建） */
export async function getTrainingConfig(userId: string): Promise<TrainingConfigData> {
    const found = await prisma.trainingConfig.findUnique({ where: { userId } });
    if (found) {
        return { userId: found.userId, dailyCount: found.dailyCount, weakRatio: found.weakRatio, enabled: found.enabled };
    }
    const created = await prisma.trainingConfig.create({ data: { userId } });
    return { userId: created.userId, dailyCount: created.dailyCount, weakRatio: created.weakRatio, enabled: created.enabled };
}

/** 更新配置（数值夹紧到合法范围） */
export async function updateTrainingConfig(
    userId: string,
    patch: { dailyCount?: number; weakRatio?: number; enabled?: boolean },
): Promise<TrainingConfigData> {
    const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));
    const dailyCount = patch.dailyCount !== undefined ? clamp(patch.dailyCount, TRAINING_MIN_DAILY_COUNT, TRAINING_MAX_DAILY_COUNT) : undefined;
    const weakRatio = patch.weakRatio !== undefined ? clamp(patch.weakRatio, 0, 100) : undefined;
    const enabled = patch.enabled;
    await prisma.trainingConfig.upsert({
        where: { userId },
        update: {
            ...(dailyCount !== undefined ? { dailyCount } : {}),
            ...(weakRatio !== undefined ? { weakRatio } : {}),
            ...(enabled !== undefined ? { enabled } : {}),
        },
        create: {
            userId,
            ...(dailyCount !== undefined ? { dailyCount } : {}),
            ...(weakRatio !== undefined ? { weakRatio } : {}),
            ...(enabled !== undefined ? { enabled } : {}),
        },
    });
    return getTrainingConfig(userId);
}

/** 参与到期推算的作答结果（与复习计划语义一致） */
const TRAINING_ANSWERED_RESULTS = ["correct", "wrong"];
/** 到期候选扫描上限（按录入时间倒序取最近的题目） */
const TRAINING_DUE_CANDIDATE_LIMIT = 1000;

/** 可读范围（本人错题 + 共享错题本）的查询条件 */
async function readableErrorItemWhere(userId: string) {
    const access = await getNotebookAccessSets(userId);
    return accessibleErrorItemWhere(userId, access.readIds);
}

/** 各天的到期题 ID：与复习页同源的内存推算（覆盖共享错题本），逾期题归入今天 */
async function fetchDueIdsByDate(
    userId: string,
    dates: string[],
    timeZone: string,
    excludeIds: ReadonlySet<string>,
): Promise<Map<string, string[]>> {
    const buckets = new Map<string, { id: string; nextReviewAt: Date }[]>(
        dates.map((date) => [date, []]),
    );
    const dateSet = new Set(dates);
    const todayStr = toDateString(new Date(), timeZone);

    const candidates = await prisma.errorItem.findMany({
        where: await readableErrorItemWhere(userId),
        orderBy: { createdAt: "desc" },
        select: { id: true, createdAt: true },
        take: TRAINING_DUE_CANDIDATE_LIMIT,
    });
    if (candidates.length === 0) {
        return new Map(dates.map((date) => [date, [] as string[]]));
    }

    const answeredRecords = await prisma.practiceRecord.findMany({
        where: {
            userId,
            errorItemId: { in: candidates.map((candidate) => candidate.id) },
            result: { in: TRAINING_ANSWERED_RESULTS },
        },
        select: { errorItemId: true, result: true, createdAt: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const recordsByItem = new Map<string, ReviewRecord[]>();
    for (const { errorItemId, result, createdAt } of answeredRecords) {
        if (!errorItemId) continue;
        const list = recordsByItem.get(errorItemId) ?? [];
        list.push({ result, createdAt });
        recordsByItem.set(errorItemId, list);
    }

    for (const candidate of candidates) {
        if (excludeIds.has(candidate.id)) continue;
        const plan = getReviewPlan(candidate.createdAt, recordsByItem.get(candidate.id) ?? [], timeZone);
        if (!plan.nextReviewAt) continue;
        const dateStr = toDateString(plan.nextReviewAt, timeZone);
        // 当周到期进对应天；逾期归入今天；周外到期不排
        const target = dateSet.has(dateStr) ? dateStr : dateStr < todayStr && dateSet.has(todayStr) ? todayStr : null;
        if (!target) continue;
        buckets.get(target)!.push({ id: candidate.id, nextReviewAt: plan.nextReviewAt });
    }

    const result = new Map<string, string[]>();
    for (const [date, entries] of buckets) {
        entries.sort((a, b) => a.nextReviewAt.getTime() - b.nextReviewAt.getTime());
        result.set(date, entries.map((entry) => entry.id));
    }
    return result;
}

/** 薄弱候选池查询（可读范围内未掌握的题，排除已排过的） */
async function fetchWeakPool(userId: string, excludeIds: ReadonlySet<string>, limit: number): Promise<WeakCandidate[]> {
    const rows = await prisma.errorItem.findMany({
        where: {
            AND: [
                await readableErrorItemWhere(userId),
                { masteryLevel: { lt: 2 } },
                { id: { notIn: [...excludeIds] } },
            ],
        },
        orderBy: [{ masteryLevel: "asc" }, { id: "asc" }],
        select: { id: true, unit: true, masteryLevel: true, masteryProbability: true },
        take: limit * 3,
    });
    return sortWeakCandidates(rows).slice(0, limit);
}

/**
 * 确保某一周（周一至周日）的计划存在：只为「今天及以后且尚未生成过」的天生成，
 * 过去的天与已生成过的天保持原样（手动稳定性优先）。
 */
export async function ensureWeekPlan(userId: string, weekStartStr: string, timeZone = getAppTimeZone()): Promise<void> {
    const config = await getTrainingConfig(userId);
    if (!config.enabled) return;

    const dates = Array.from({ length: 7 }, (_, i) => addDaysToString(weekStartStr, i));
    const existing = await prisma.trainingQueueItem.findMany({
        where: { userId, date: { in: dates } },
        select: { id: true, errorItemId: true, date: true, source: true, status: true },
    });

    const usedIds = new Set(existing.map((row) => row.errorItemId));
    const todayStr = toDateString(new Date(), timeZone);
    const generatedDates = new Set(existing.filter((row) => row.source !== "manual").map((row) => row.date));
    const manualPendingByDate = new Map<string, number>();
    for (const row of existing) {
        if (row.source === "manual" && row.status === "pending") {
            manualPendingByDate.set(row.date, (manualPendingByDate.get(row.date) ?? 0) + 1);
        }
    }

    const daysToPlan = dates.filter((date) => date >= todayStr && !generatedDates.has(date));
    if (daysToPlan.length === 0) return;

    const dueIdsByDate = await fetchDueIdsByDate(userId, daysToPlan, timeZone, usedIds);
    const weakPool = await fetchWeakPool(userId, usedIds, config.dailyCount * 7 + 100);

    const planInput: PlanDayInput[] = daysToPlan.map((date) => ({
        date,
        dueIds: dueIdsByDate.get(date) ?? [],
        manualPendingCount: manualPendingByDate.get(date) ?? 0,
    }));
    const planned = planDays(planInput, config.dailyCount, config.weakRatio, weakPool, usedIds);

    const rows = planned.flatMap((day) =>
        day.assignments.map((assignment) => ({
            userId,
            errorItemId: assignment.errorItemId,
            date: day.date,
            source: assignment.source,
        })),
    );
    if (rows.length > 0) {
        await prisma.trainingQueueItem.createMany({ data: rows });
    }
}

/**
 * 重新生成某一天：删除该天待办的自动项（weak/due，保留 done/skipped/manual），重新混排。
 */
export async function regenerateDay(userId: string, dateStr: string, timeZone = getAppTimeZone()): Promise<void> {
    const config = await getTrainingConfig(userId);
    if (!config.enabled) return;

    const weekStartStr = getWeekStartString(dateStr);
    const weekDates = Array.from({ length: 7 }, (_, i) => addDaysToString(weekStartStr, i));
    const weekItems = await prisma.trainingQueueItem.findMany({
        where: { userId, date: { in: weekDates } },
        select: { id: true, errorItemId: true, date: true, source: true, status: true },
    });

    const todayStr = toDateString(new Date(), timeZone);
    if (dateStr < todayStr) return; // 过去的天不重新生成

    const usedElsewhere = new Set(weekItems.filter((row) => row.date !== dateStr).map((row) => row.errorItemId));
    const keepIds = new Set(
        weekItems
            .filter((row) => row.date === dateStr && (row.status !== "pending" || row.source === "manual"))
            .map((row) => row.errorItemId),
    );
    const manualPendingCount = weekItems.filter(
        (row) => row.date === dateStr && row.source === "manual" && row.status === "pending",
    ).length;

    const excluded = new Set([...usedElsewhere, ...keepIds]);
    const dueIds = (await fetchDueIdsByDate(userId, [dateStr], timeZone, excluded)).get(dateStr) ?? [];
    const weakPool = await fetchWeakPool(userId, excluded, config.dailyCount + 60);

    const planned = planDays(
        [{ date: dateStr, dueIds, manualPendingCount }],
        config.dailyCount,
        config.weakRatio,
        weakPool,
        excluded,
    );

    await prisma.trainingQueueItem.deleteMany({
        where: { userId, date: dateStr, status: "pending", source: { in: ["weak", "due"] } },
    });
    const rows = planned[0]?.assignments ?? [];
    if (rows.length > 0) {
        await prisma.trainingQueueItem.createMany({
            data: rows.map((assignment) => ({
                userId,
                errorItemId: assignment.errorItemId,
                date: dateStr,
                source: assignment.source,
            })),
        });
    }
}

/** 周视图读取：生成缺失计划后返回 7 天任务与完成率 */
export async function getWeekView(userId: string, weekStartStr: string, timeZone = getAppTimeZone()): Promise<{
    config: TrainingConfigData;
    weekStart: string;
    days: TrainingDayView[];
}> {
    const config = await getTrainingConfig(userId);
    await ensureWeekPlan(userId, weekStartStr, timeZone);

    const dates = Array.from({ length: 7 }, (_, i) => addDaysToString(weekStartStr, i));
    const items = await prisma.trainingQueueItem.findMany({
        where: { userId, date: { in: dates } },
        select: {
            id: true,
            errorItemId: true,
            date: true,
            source: true,
            status: true,
        },
    });

    const itemIds = [...new Set(items.map((row) => row.errorItemId))];
    const details = itemIds.length
        ? await prisma.errorItem.findMany({
              where: { id: { in: itemIds } },
              select: {
                  id: true,
                  seqNo: true,
                  shortId: true,
                  subjectId: true,
                  questionType: true,
                  unit: true,
                  masteryLevel: true,
                  questionText: true,
                  nextReviewAt: true,
              },
          })
        : [];
    const detailById = new Map(details.map((detail) => [detail.id, detail]));

    const itemsByDate = new Map<string, TrainingQueueItemView[]>();
    for (const row of items) {
        const detail = detailById.get(row.errorItemId);
        if (!detail) continue; // 错题已删除，任务行失效
        const list = itemsByDate.get(row.date) ?? [];
        list.push({
            id: row.id,
            errorItemId: row.errorItemId,
            source: row.source as TrainingSource,
            status: row.status as TrainingStatus,
            seqNo: detail.seqNo,
            shortId: detail.shortId,
            subjectId: detail.subjectId,
            questionType: detail.questionType,
            unit: detail.unit,
            masteryLevel: detail.masteryLevel,
            questionExcerpt: detail.questionText ? detail.questionText.slice(0, 80) : null,
            nextReviewAt: detail.nextReviewAt ? detail.nextReviewAt.toISOString() : null,
        });
        itemsByDate.set(row.date, list);
    }

    const days: TrainingDayView[] = dates.map((date) => {
        const dayItems = itemsByDate.get(date) ?? [];
        const done = dayItems.filter((item) => item.status === "done").length;
        const skipped = dayItems.filter((item) => item.status === "skipped").length;
        return {
            date,
            total: dayItems.length,
            done,
            skipped,
            completionRate: dayItems.length > 0 ? Math.round((done / dayItems.length) * 100) : 0,
            items: dayItems,
        };
    });

    return { config, weekStart: weekStartStr, days };
}
