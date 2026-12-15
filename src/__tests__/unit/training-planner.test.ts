import { describe, expect, it } from "vitest";
import {
    addDaysToString,
    getWeekStartString,
    planDays,
    sortWeakCandidates,
} from "@/lib/training/training-planner";

describe("getWeekStartString / addDaysToString", () => {
    it("归一化到周一", () => {
        // 2026-12-15 是周二
        expect(getWeekStartString("2026-12-15")).toBe("2026-12-14");
        expect(getWeekStartString("2026-12-14")).toBe("2026-12-14");
        expect(getWeekStartString("2026-12-20")).toBe("2026-12-14");
    });

    it("跨月加天", () => {
        expect(addDaysToString("2026-12-30", 3)).toBe("2027-01-02");
        expect(addDaysToString("2026-12-14", 6)).toBe("2026-12-20");
    });
});

describe("sortWeakCandidates", () => {
    it("未掌握在前、概率低的在前", () => {
        const rows = [
            { id: "a", unit: "U1", masteryLevel: 1, masteryProbability: 0.9 },
            { id: "b", unit: "U1", masteryLevel: 0, masteryProbability: 0.2 },
            { id: "c", unit: "U2", masteryLevel: 0, masteryProbability: 0.4 },
        ];
        const result = sortWeakCandidates(rows);
        // 单元间交错：U2 只有 c（最薄弱单元先出），U1 内 b 先于 a；a（已复习中+高概率）排最后
        expect(result.length).toBe(3);
        expect(result.at(-1)?.id).toBe("a");
        expect(result.findIndex((item) => item.id === "b")).toBeLessThan(result.findIndex((item) => item.id === "a"));
    });
});

describe("planDays", () => {
    const weak = (id: string, unit: string | null, prob: number) => ({
        id,
        unit,
        masteryLevel: 0,
        masteryProbability: prob,
    });

    it("按薄弱占比混排：到期占非薄弱份额，弱项补足", () => {
        const result = planDays(
            [{ date: "2026-12-14", dueIds: ["d1", "d2", "d3", "d4"], manualPendingCount: 0 }],
            10,
            60,
            Array.from({ length: 10 }, (_, i) => weak(`w${i}`, "U1", i / 20)),
            new Set(),
        );
        const assignments = result[0].assignments;
        expect(assignments.length).toBe(10);
        const dueCount = assignments.filter((a) => a.source === "due").length;
        const weakCount = assignments.filter((a) => a.source === "weak").length;
        expect(dueCount).toBe(4); // 10 - round(10*0.6)
        expect(weakCount).toBe(6);
    });

    it("手动待办占容量，总题数不超过每天上限", () => {
        const result = planDays(
            [{ date: "2026-12-14", dueIds: ["d1", "d2", "d3"], manualPendingCount: 4 }],
            10,
            60,
            Array.from({ length: 10 }, (_, i) => weak(`w${i}`, "U1", i / 20)),
            new Set(),
        );
        expect(result[0].assignments.length).toBe(6);
    });

    it("跨天不重复", () => {
        const weakPool = Array.from({ length: 30 }, (_, i) => weak(`w${i}`, "U1", i / 60));
        const result = planDays(
            [
                { date: "2026-12-14", dueIds: [], manualPendingCount: 0 },
                { date: "2026-12-15", dueIds: [], manualPendingCount: 0 },
            ],
            10,
            100,
            weakPool,
            new Set(),
        );
        const day1 = result[0].assignments.map((a) => a.errorItemId);
        const day2 = result[1].assignments.map((a) => a.errorItemId);
        expect(new Set([...day1, ...day2]).size).toBe(20);
    });

    it("弱项耗尽时由到期题补满容量", () => {
        const result = planDays(
            [{ date: "2026-12-14", dueIds: ["d1", "d2", "d3", "d4"], manualPendingCount: 0 }],
            10,
            60,
            [weak("w0", "U1", 0.1)],
            new Set(),
        );
        const assignments = result[0].assignments;
        expect(assignments.length).toBe(5); // 容量10：到期配额4 + 弱项1（到期把弱项份额之外的容量也填上）
        expect(assignments.filter((a) => a.source === "due").length).toBe(4);
        expect(assignments.filter((a) => a.source === "weak").length).toBe(1);
    });

    it("到期题多于配额且弱项充足时，多余的到期题留给其他天", () => {
        const weakPool = Array.from({ length: 20 }, (_, i) => weak(`w${i}`, "U1", i / 40));
        const result = planDays(
            [
                { date: "2026-12-14", dueIds: ["d1", "d2", "d3", "d4", "d5"], manualPendingCount: 0 },
                { date: "2026-12-15", dueIds: [], manualPendingCount: 0 },
            ],
            4,
            50,
            weakPool,
            new Set(),
        );
        const day1 = result[0].assignments;
        expect(day1.filter((a) => a.source === "due").length).toBe(2); // 容量4 - 薄弱份额2
        expect(day1.filter((a) => a.source === "weak").length).toBe(2);
        // 第二天容量仍有 4
        expect(result[1].assignments.length).toBe(4);
    });

    it("尊重排除名单", () => {
        const result = planDays(
            [{ date: "2026-12-14", dueIds: ["d1", "d2"], manualPendingCount: 0 }],
            4,
            50,
            [weak("w0", null, 0.1), weak("w1", null, 0.2)],
            new Set(["w0", "d1"]),
        );
        const ids = result[0].assignments.map((a) => a.errorItemId);
        expect(ids).not.toContain("w0");
        expect(ids).not.toContain("d1");
    });
});
