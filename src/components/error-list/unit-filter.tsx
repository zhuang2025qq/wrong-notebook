"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { apiClient } from "@/lib/api-client";
import { frontendLogger } from "@/lib/frontend-logger";

interface UnitFilterProps {
    value: string[];
    onChange: (value: string[]) => void;
    /** 年级学期变化时联动收窄单元选项；为空时显示全部单元 */
    gradeSemester?: string;
    subjectId?: string;
    /** 由外部（如组卷表单）提供选项时不再自行请求 */
    options?: string[];
}

/**
 * 按教材单元多选筛选的标签按钮：选项从题库动态去重获取，
 * 可选按年级学期收窄，支持任意多个单元组合筛选。
 */
export function UnitFilter({ value, onChange, gradeSemester, subjectId, options }: UnitFilterProps) {
    const { t } = useLanguage();
    const [fetchedOptions, setFetchedOptions] = useState<string[]>([]);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        if (options) return;
        let cancelled = false;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- 数据请求：错题本上下文变化时重新加载单元选项
        setLoading(true);
        const params = new URLSearchParams();
        if (subjectId) params.set("subjectId", subjectId);
        if (gradeSemester) params.set("gradeSemester", gradeSemester);
        apiClient
            .get<{ units: string[] }>(`/api/error-items/units${params.toString() ? `?${params.toString()}` : ""}`)
            .then((data) => {
                if (!cancelled) setFetchedOptions(data.units ?? []);
            })
            .catch((error) => {
                frontendLogger.error("[UnitFilter]", "Failed to fetch unit options", { error: error instanceof Error ? error.message : String(error) });
                if (!cancelled) setFetchedOptions([]);
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [options, subjectId, gradeSemester]);

    const unitOptions = options ?? fetchedOptions;

    // 已选中但不在当前选项里的值也渲染出来，避免切换年级后选中态丢失
    const extraSelected = value.filter((unit) => !unitOptions.includes(unit));

    const toggle = (unit: string) => {
        onChange(value.includes(unit) ? value.filter((v) => v !== unit) : [...value, unit]);
    };

    if (loading) {
        return <p className="text-sm text-muted-foreground">{t.common.loading}</p>;
    }

    if (unitOptions.length === 0 && extraSelected.length === 0) {
        return <p className="text-sm text-muted-foreground">{t.unit.empty}</p>;
    }

    return (
        <div className="flex flex-wrap gap-2">
            {[...unitOptions, ...extraSelected].map((unit) => (
                <Button
                    key={unit}
                    type="button"
                    variant={value.includes(unit) ? "default" : "outline"}
                    size="sm"
                    className="rounded-full"
                    onClick={() => toggle(unit)}
                >
                    {unit}
                </Button>
            ))}
        </div>
    );
}
