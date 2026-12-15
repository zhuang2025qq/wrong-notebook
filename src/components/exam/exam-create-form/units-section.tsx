"use client";

import { Label } from "@/components/ui/label";
import { UnitFilter } from "@/components/error-list/unit-filter";
import { useLanguage } from "@/contexts/LanguageContext";

interface UnitsSectionProps {
    units: string[];
    options: string[];
    onUnitsChange: (value: string[]) => void;
}

/** 组卷按教材单元多选：可与题型、来源、卷别自由组合 */
export function UnitsSection({ units, options, onUnitsChange }: UnitsSectionProps) {
    const { t } = useLanguage();
    return (
        <div className="space-y-2">
            <Label>{t.unit.label}</Label>
            {options.length > 0 ? (
                <UnitFilter value={units} onChange={onUnitsChange} options={options} />
            ) : (
                <p className="text-sm text-muted-foreground">{t.unit.empty}</p>
            )}
        </div>
    );
}
