import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { internalError } from "@/lib/api-errors";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { getNotebookAccessSets } from "@/lib/notebook-access";

/**
 * 列出可筛选的教材单元（去重）：供筛选栏与组卷表单的单元多选下拉使用。
 * 支持按错题本与年级学期收窄，保证「四年级上册」只显示该学期实际存在的单元。
 */
export const GET = withUser(async (req: Request, { user }: AuthenticatedContext) => {
    const { searchParams } = new URL(req.url);
    const subjectId = searchParams.get("subjectId") ?? undefined;
    const gradeSemester = searchParams.get("gradeSemester") ?? undefined;

    try {
        const access = await getNotebookAccessSets(user.id);
        const where: Prisma.ErrorItemWhereInput = { unit: { not: null } };
        if (access.readIds.length === 0) {
            where.userId = user.id;
            where.subjectId = null;
        } else {
            where.OR = [{ userId: user.id, subjectId: null }, { subjectId: { in: access.readIds } }];
        }
        if (subjectId) {
            where.subjectId = subjectId;
        }
        if (gradeSemester) {
            where.gradeSemester = gradeSemester;
        }

        const rows = await prisma.errorItem.findMany({
            where,
            distinct: ["unit"],
            select: { unit: true },
            orderBy: { unit: "asc" },
        });

        return NextResponse.json({ units: rows.map((row) => row.unit).filter((unit): unit is string => Boolean(unit)) });
    } catch (error) {
        return internalError("Failed to fetch units");
    }
});
