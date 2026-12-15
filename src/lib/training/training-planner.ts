import { formatDateTime } from "@/lib/date-time";

/** 每日题数上下限 */
export const TRAINING_MIN_DAILY_COUNT = 3;
export const TRAINING_MAX_DAILY_COUNT = 50;

/** 任务来源与状态（训练队列自有状态，独立于练习记录） */
export type TrainingSource = "weak" | "due" | "manual";
export type TrainingStatus = "pending" | "done" | "skipped";

/** 日期字符串（YYYY-MM-DD，应用时区日历日） */
export function toDateString(date: Date, timeZone = "Asia/Shanghai"): string {
    return formatDateTime(date, "yyyy-MM-dd", timeZone);
}

/** 任意日期字符串归一化为所在周的周一（纯日期运算，UTC 锚点避免时区偏移） */
export function getWeekStartString(dateStr: string): string {
    const date = new Date(`${dateStr}T00:00:00Z`);
    const dow = (date.getUTCDay() + 6) % 7; // 周一=0
    date.setUTCDate(date.getUTCDate() - dow);
    return date.toISOString().slice(0, 10);
}

/** 日期字符串加 n 天（纯日期运算） */
export function addDaysToString(dateStr: string, days: number): string {
    const date = new Date(`${dateStr}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

/** 弱项池条目：按薄弱程度排序的原料 */
export interface WeakCandidate {
    id: string;
    unit: string | null;
    masteryLevel: number;
    masteryProbability: number | null;
}

export interface PlanDayInput {
    date: string;
    dueIds: string[];
    manualPendingCount: number;
}

/**
 * 纯函数：把到期池与弱项池分配到各天。
 * - 每天容量 = dailyCount - 该天已存在的手动待办数
 * - 到期题优先占位（配额 = 容量 - 薄弱份额），弱项题补足薄弱占比
 * - 任一池耗尽时由另一池补满容量
 * - 跨天不重复（excludeIds + 池内游标）；弱项按单元轮转取题保证覆盖面
 */
export function planDays(
    days: PlanDayInput[],
    dailyCount: number,
    weakRatio: number,
    weakPool: WeakCandidate[],
    excludeIds: ReadonlySet<string>,
): { date: string; assignments: { errorItemId: string; source: TrainingSource }[] }[] {
    const excluded = new Set(excludeIds);
    const unitCursor = new Map<string, number>();
    const units: string[] = [];

    // 弱项池按单元分组（调用方保证组内已按薄弱度排序），单元间轮转取题
    const byUnit = new Map<string, WeakCandidate[]>();
    for (const candidate of weakPool) {
        if (excluded.has(candidate.id)) continue;
        const key = candidate.unit ?? "__none__";
        const bucket = byUnit.get(key);
        if (bucket) bucket.push(candidate);
        else {
            byUnit.set(key, [candidate]);
            units.push(key);
        }
    }

    const weakRemaining = (): number => {
        let count = 0;
        for (const unit of units) {
            const cursor = unitCursor.get(unit) ?? 0;
            count += Math.max(0, (byUnit.get(unit)?.length ?? 0) - cursor);
        }
        return count;
    };

    const takeNextWeak = (): WeakCandidate | null => {
        if (weakRemaining() === 0) return null;
        for (const unit of units) {
            const bucket = byUnit.get(unit)!;
            let cursor = unitCursor.get(unit) ?? 0;
            while (cursor < bucket.length) {
                const candidate = bucket[cursor];
                cursor += 1;
                unitCursor.set(unit, cursor);
                if (!excluded.has(candidate.id)) {
                    excluded.add(candidate.id);
                    return candidate;
                }
            }
        }
        return null;
    };

    return days.map((day) => {
        const capacity = Math.max(0, dailyCount - day.manualPendingCount);
        const weakShare = Math.round((capacity * weakRatio) / 100);
        const dueCap = Math.max(0, capacity - weakShare);

        const assignments: { errorItemId: string; source: TrainingSource }[] = [];
        let dueTaken = 0;
        for (const id of day.dueIds) {
            if (assignments.length >= capacity) break;
            if (excluded.has(id)) continue;
            // 到期配额用完且还有弱项可补时停手，把到期题留给其他天
            if (dueTaken >= dueCap && weakRemaining() > 0) break;
            excluded.add(id);
            assignments.push({ errorItemId: id, source: "due" });
            dueTaken += 1;
        }

        while (assignments.length < capacity) {
            const candidate = takeNextWeak();
            if (!candidate) break;
            assignments.push({ errorItemId: candidate.id, source: "weak" });
        }

        // 弱项耗尽时，剩余容量允许被到期题填满
        for (const id of day.dueIds) {
            if (assignments.length >= capacity) break;
            if (excluded.has(id)) continue;
            excluded.add(id);
            assignments.push({ errorItemId: id, source: "due" });
        }

        return { date: day.date, assignments };
    });
}

/** 薄弱错题池排序：未掌握在前、概率低的在前，并按单元交错排布 */
export function sortWeakCandidates(
    rows: { id: string; unit: string | null; masteryLevel: number; masteryProbability: number | null }[],
): WeakCandidate[] {
    const sorted = [...rows].sort((a, b) => {
        if (a.masteryLevel !== b.masteryLevel) return a.masteryLevel - b.masteryLevel;
        const pa = a.masteryProbability ?? 0.5;
        const pb = b.masteryProbability ?? 0.5;
        if (pa !== pb) return pa - pb;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    const byUnit = new Map<string, WeakCandidate[]>();
    for (const row of sorted) {
        const key = row.unit ?? "__none__";
        const bucket = byUnit.get(key);
        if (bucket) bucket.push(row);
        else byUnit.set(key, [row]);
    }
    const unitOrder = [...byUnit.keys()].sort((a, b) => avgIndex(byUnit.get(a)!) - avgIndex(byUnit.get(b)!));
    const result: WeakCandidate[] = [];
    const cursors = new Map<string, number>();
    for (;;) {
        let progressed = false;
        for (const unit of unitOrder) {
            const bucket = byUnit.get(unit)!;
            const cursor = cursors.get(unit) ?? 0;
            if (cursor < bucket.length) {
                result.push(bucket[cursor]);
                cursors.set(unit, cursor + 1);
                progressed = true;
            }
        }
        if (!progressed) break;
    }
    return result;

    /** 组内顺序即薄弱顺序，用平均组内位置近似平均薄弱度 */
    function avgIndex(bucket: WeakCandidate[]): number {
        return bucket.reduce((sum, _, index) => sum + index, 0) / Math.max(1, bucket.length);
    }
}
