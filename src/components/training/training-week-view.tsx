"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight, Plus, RefreshCw, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadErrorState } from "@/components/ui/load-error-state";
import { PageHeader } from "@/components/ui/page-header";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { useLanguage } from "@/contexts/LanguageContext";
import { apiClient } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { TrainingConfigData, TrainingDayView } from "@/lib/training/training-queue";

interface TrainingWeekResponse {
    config: TrainingConfigData;
    weekStart: string;
    days: TrainingDayView[];
}

interface SearchCandidate {
    id: string;
    seqNo: number | null;
    questionText: string | null;
}

function todayString(): string {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

function mondayOf(dateStr: string): string {
    const date = new Date(`${dateStr}T00:00:00Z`);
    const dow = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - dow);
    return date.toISOString().slice(0, 10);
}

function shiftDateString(dateStr: string, days: number): string {
    const date = new Date(`${dateStr}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

export function TrainingWeekView() {
    const { t, language } = useLanguage();
    const tr = t.training;

    const [weekStart, setWeekStart] = useState<string>(() => mondayOf(todayString()));
    const [data, setData] = useState<TrainingWeekResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(false);
    const [selectedDate, setSelectedDate] = useState<string>(() => todayString());
    const [regeneratedDate, setRegeneratedDate] = useState<string | null>(null);
    const [savingConfig, setSavingConfig] = useState(false);

    // 配置编辑（本地草稿，点保存后 PUT）
    const [draftDailyCount, setDraftDailyCount] = useState<number | null>(null);
    const [draftWeakRatio, setDraftWeakRatio] = useState<number | null>(null);
    const [draftEnabled, setDraftEnabled] = useState<boolean | null>(null);

    const [addDialogDate, setAddDialogDate] = useState<string | null>(null);
    const [addQuery, setAddQuery] = useState("");
    const [addResults, setAddResults] = useState<SearchCandidate[]>([]);
    const [addSearching, setAddSearching] = useState(false);
    const [addedIds, setAddedIds] = useState<Set<string>>(new Set());

    const load = useCallback(async (start: string) => {
        setLoading(true);
        setLoadError(false);
        try {
            const response = await apiClient.get<TrainingWeekResponse>(`/api/training/week?start=${start}`);
            setData(response);
            setDraftDailyCount(response.config.dailyCount);
            setDraftWeakRatio(response.config.weakRatio);
            setDraftEnabled(response.config.enabled);
        } catch {
            setLoadError(true);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- 数据请求：切换周时重新加载
        void load(weekStart);
    }, [load, weekStart]);

    const dayByDate = useMemo(() => {
        const map = new Map<string, TrainingDayView>();
        for (const day of data?.days ?? []) map.set(day.date, day);
        return map;
    }, [data]);

    const selectedDay = dayByDate.get(selectedDate);

    const patchItem = useCallback(
        async (itemId: string, body: { status?: string; date?: string }) => {
            try {
                const updated = await apiClient.patch<{ id: string; status: string; date: string; source: string }>(
                    `/api/training/items/${itemId}`,
                    body,
                );
                setData((prev) => {
                    if (!prev) return prev;
                    const days = prev.days.map((day) => {
                        const target = day.items.find((item) => item.id === itemId);
                        if (!target) return day;
                        const items = day.items
                            .map((item) => (item.id === itemId ? { ...item, status: updated.status as TrainingDayView["items"][number]["status"] } : item))
                            .filter((item) => !(item.id === itemId && body.date && body.date !== day.date));
                        const done = items.filter((item) => item.status === "done").length;
                        return {
                            ...day,
                            items,
                            total: items.length,
                            done,
                            completionRate: items.length > 0 ? Math.round((done / items.length) * 100) : 0,
                        };
                    });
                    return { ...prev, days };
                });
            } catch {
                // 更新失败静默保留原状态，由用户重试
            }
        },
        [],
    );

    const saveConfig = useCallback(async () => {
        if (!data || draftDailyCount === null || draftWeakRatio === null || draftEnabled === null) return;
        setSavingConfig(true);
        try {
            const config = await apiClient.put<TrainingConfigData>("/api/training/config", {
                dailyCount: draftDailyCount,
                weakRatio: draftWeakRatio,
                enabled: draftEnabled,
            });
            setData((prev) => (prev ? { ...prev, config } : prev));
            // 配置变化影响本周排布：重载（已生成过的天不会被覆盖，只有未来天按新配置生成）
            await load(weekStart);
        } catch {
            // 保存失败保持草稿，用户可再次点保存
        } finally {
            setSavingConfig(false);
        }
    }, [data, draftDailyCount, draftWeakRatio, draftEnabled, load, weekStart]);

    const regenerate = useCallback(
        async (date: string) => {
            try {
                await apiClient.post("/api/training/regenerate", { date });
                setRegeneratedDate(date);
                await load(weekStart);
            } catch {
                // 重排失败保持原样
            }
        },
        [load, weekStart],
    );

    const searchCandidates = useCallback(async () => {
        setAddSearching(true);
        try {
            const params = new URLSearchParams({ pageSize: "10" });
            if (addQuery.trim()) params.set("query", addQuery.trim());
            const response = await apiClient.get<{ items: SearchCandidate[] }>(`/api/error-items/list?${params.toString()}`);
            setAddResults(response.items ?? []);
        } catch {
            setAddResults([]);
        } finally {
            setAddSearching(false);
        }
    }, [addQuery]);

    const addManual = useCallback(
        async (candidate: SearchCandidate) => {
            if (!addDialogDate) return;
            try {
                await apiClient.post("/api/training/items", { errorItemId: candidate.id, date: addDialogDate });
                setAddedIds((prev) => new Set(prev).add(candidate.id));
                await load(weekStart);
            } catch {
                // 添加失败由用户重试
            }
        },
        [addDialogDate, load, weekStart],
    );

    const configDirty =
        data !== null &&
        (draftDailyCount !== data.config.dailyCount ||
            draftWeakRatio !== data.config.weakRatio ||
            draftEnabled !== data.config.enabled);

    const weekdayLabel = useCallback(
        (dateStr: string) => {
            const date = new Date(`${dateStr}T00:00:00Z`);
            return new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en-US", { weekday: "short", timeZone: "UTC" }).format(date);
        },
        [language],
    );

    const shortDateLabel = (dateStr: string) => {
        const [, month, day] = dateStr.split("-");
        return `${Number(month)}/${Number(day)}`;
    };

    const isToday = (dateStr: string) => dateStr === todayString();

    const sourceBadge = (source: string) => {
        const map: Record<string, { label: string; variant: "default" | "secondary" | "outline" }> = {
            weak: { label: tr.item.sourceWeak, variant: "default" },
            due: { label: tr.item.sourceDue, variant: "secondary" },
            manual: { label: tr.item.sourceManual, variant: "outline" },
        };
        const config = map[source] ?? { label: source, variant: "outline" as const };
        return <Badge variant={config.variant}>{config.label}</Badge>;
    };

    if (loading && !data) {
        return (
            <div className="flex min-h-[40vh] items-center justify-center">
                <div className="animate-pulse text-sm text-muted-foreground">{tr.title}</div>
            </div>
        );
    }

    if (loadError || !data) {
        return (
            <LoadErrorState
                title={tr.loadError}
                description={tr.loadError}
                retryLabel={tr.retry}
                onRetry={() => void load(weekStart)}
            />
        );
    }

    return (
        <div className="space-y-6">
            <PageHeader title={tr.title} description={tr.description} />

            {/* 配置栏 */}
            <div className="rounded-2xl border bg-card p-4">
                <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
                    <div className="flex items-center gap-2">
                        <Switch
                            checked={draftEnabled ?? data.config.enabled}
                            onCheckedChange={(checked) => setDraftEnabled(checked)}
                            id="training-enabled"
                        />
                        <Label htmlFor="training-enabled">{tr.config.enabled}</Label>
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="training-daily-count">{tr.config.dailyCount}</Label>
                        <Input
                            id="training-daily-count"
                            type="number"
                            min={3}
                            max={50}
                            value={draftDailyCount ?? data.config.dailyCount}
                            onChange={(event) => setDraftDailyCount(Number(event.target.value) || 0)}
                            className="w-24"
                        />
                    </div>
                    <div className="min-w-48 flex-1 space-y-1.5">
                        <div className="flex items-baseline justify-between">
                            <Label htmlFor="training-weak-ratio">{tr.config.weakRatio}</Label>
                            <span className="text-sm font-medium text-primary">{draftWeakRatio ?? data.config.weakRatio}%</span>
                        </div>
                        <Slider
                            id="training-weak-ratio"
                            min={0}
                            max={100}
                            step={10}
                            value={[draftWeakRatio ?? data.config.weakRatio]}
                            onValueChange={(values) => setDraftWeakRatio(values[0])}
                        />
                        <p className="text-xs text-muted-foreground">{tr.config.weakRatioHint}</p>
                    </div>
                    <Button size="sm" disabled={!configDirty || savingConfig} onClick={() => void saveConfig()}>
                        {savingConfig ? tr.config.saving : configDirty ? tr.config.save : tr.config.saved}
                    </Button>
                </div>
                {(draftEnabled ?? data.config.enabled) === false && (
                    <p className="mt-3 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">{tr.config.disabledHint}</p>
                )}
            </div>

            {/* 周导航 */}
            <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => setWeekStart(shiftDateString(weekStart, -7))}>
                    <ChevronLeft className="h-4 w-4" />
                    {tr.week.prev}
                </Button>
                <Button variant="outline" size="sm" onClick={() => setWeekStart(mondayOf(todayString()))}>
                    <CalendarDays className="h-4 w-4" />
                    {tr.week.thisWeek}
                </Button>
                <Button variant="outline" size="sm" onClick={() => setWeekStart(shiftDateString(weekStart, 7))}>
                    {tr.week.next}
                    <ChevronRight className="h-4 w-4" />
                </Button>
                <span className="ml-2 text-sm text-muted-foreground">
                    {shortDateLabel(weekStart)} – {shortDateLabel(shiftDateString(weekStart, 6))}
                </span>
            </div>

            {/* 7 天任务卡片 */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
                {(data.days ?? []).map((day) => {
                    const selected = day.date === selectedDate;
                    const today = isToday(day.date);
                    return (
                        <button
                            key={day.date}
                            type="button"
                            onClick={() => setSelectedDate(day.date)}
                            className={cn(
                                "flex flex-col gap-2 rounded-2xl border p-3 text-left transition-all",
                                selected ? "border-primary bg-primary/5 shadow-sm" : "bg-card hover:border-primary/40",
                            )}
                        >
                            <div className="flex items-baseline justify-between">
                                <span className="font-semibold">{shortDateLabel(day.date)}</span>
                                <span className={cn("text-xs", today ? "font-medium text-primary" : "text-muted-foreground")}>
                                    {today ? tr.week.today : weekdayLabel(day.date)}
                                </span>
                            </div>
                            {day.total > 0 ? (
                                <>
                                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                                        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${day.completionRate}%` }} />
                                    </div>
                                    <span className="text-xs text-muted-foreground">
                                        {tr.day.doneCount.replace("{done}", String(day.done)).replace("{total}", String(day.total))}
                                    </span>
                                </>
                            ) : (
                                <span className="text-xs text-muted-foreground">{tr.day.empty}</span>
                            )}
                        </button>
                    );
                })}
            </div>

            {/* 选中日的任务清单 */}
            {selectedDay && (
                <div className="space-y-3 rounded-2xl border bg-card p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                            <h2 className="font-semibold">
                                {shortDateLabel(selectedDay.date)} · {tr.day.completionRate.replace("{rate}", String(selectedDay.completionRate))}
                            </h2>
                            {regeneratedDate === selectedDay.date && <Badge variant="secondary">{tr.day.regenerateDone}</Badge>}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <Button variant="outline" size="sm" onClick={() => void regenerate(selectedDay.date)}>
                                <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                                {tr.day.regenerate}
                            </Button>
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                    setAddDialogDate(selectedDay.date);
                                    setAddQuery("");
                                    setAddResults([]);
                                    setAddedIds(new Set());
                                }}
                            >
                                <Plus className="mr-1.5 h-3.5 w-3.5" />
                                {tr.day.addItem}
                            </Button>
                        </div>
                    </div>

                    {selectedDay.items.length === 0 ? (
                        <EmptyState icon={CalendarDays} title={tr.day.empty} />
                    ) : (
                        <ul className="divide-y">
                            {selectedDay.items.map((item) => (
                                <li key={item.id} className="flex flex-wrap items-center gap-2 py-2.5">
                                    <span className="w-14 shrink-0 font-mono text-xs text-muted-foreground">
                                        {item.seqNo ? `#${item.seqNo}` : item.shortId ?? ""}
                                    </span>
                                    {sourceBadge(item.source)}
                                    {item.unit && <Badge variant="outline">{item.unit}</Badge>}
                                    <span
                                        className={cn(
                                            "min-w-0 flex-1 truncate text-sm",
                                            item.status === "done" ? "text-muted-foreground line-through" : "text-foreground",
                                        )}
                                    >
                                        {item.questionExcerpt ?? tr.item.noText}
                                    </span>
                                    <div className="flex shrink-0 items-center gap-1.5">
                                        {item.status === "pending" ? (
                                            <>
                                                <Button variant="ghost" size="sm" onClick={() => void patchItem(item.id, { status: "done" })}>
                                                    {tr.item.markDone}
                                                </Button>
                                                <Button variant="ghost" size="sm" onClick={() => void patchItem(item.id, { status: "skipped" })}>
                                                    {tr.item.skip}
                                                </Button>
                                            </>
                                        ) : (
                                            <Button variant="ghost" size="sm" onClick={() => void patchItem(item.id, { status: "pending" })}>
                                                {item.status === "done" ? tr.item.unmarkDone : tr.item.unskip}
                                            </Button>
                                        )}
                                        <Button variant="outline" size="sm" asChild>
                                            <Link href={`/error-items/${item.errorItemId}`}>{tr.item.practice}</Link>
                                        </Button>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}

            {/* 手动加题对话框 */}
            <Dialog open={addDialogDate !== null} onOpenChange={(open) => !open && setAddDialogDate(null)}>
                <DialogContent className="max-w-lg">
                    <DialogHeader>
                        <DialogTitle>{tr.add.title}</DialogTitle>
                        <DialogDescription>
                            {shortDateLabel(addDialogDate ?? todayString())} · {tr.day.completionRate.replace("{rate}", "")}
                        </DialogDescription>
                    </DialogHeader>
                    <div className="flex items-center gap-2">
                        <Input
                            value={addQuery}
                            onChange={(event) => setAddQuery(event.target.value)}
                            placeholder={tr.add.queryPlaceholder}
                            onKeyDown={(event) => event.key === "Enter" && void searchCandidates()}
                        />
                        <Button variant="outline" size="sm" onClick={() => void searchCandidates()} disabled={addSearching}>
                            <Search className="mr-1.5 h-3.5 w-3.5" />
                            {tr.add.search}
                        </Button>
                    </div>
                    <div className="max-h-64 space-y-1 overflow-y-auto">
                        {addResults.length === 0 ? (
                            <p className="py-6 text-center text-sm text-muted-foreground">{tr.add.empty}</p>
                        ) : (
                            addResults.map((candidate) => (
                                <div key={candidate.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-accent">
                                    <span className="w-14 shrink-0 font-mono text-xs text-muted-foreground">
                                        {candidate.seqNo ? `#${candidate.seqNo}` : ""}
                                    </span>
                                    <span className="min-w-0 flex-1 truncate text-sm">
                                        {candidate.questionText ? candidate.questionText.slice(0, 60) : tr.item.noText}
                                    </span>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        disabled={addedIds.has(candidate.id)}
                                        onClick={() => void addManual(candidate)}
                                    >
                                        {addedIds.has(candidate.id) ? tr.add.added : tr.add.add}
                                    </Button>
                                </div>
                            ))
                        )}
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setAddDialogDate(null)}>
                            {t.common.close}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
