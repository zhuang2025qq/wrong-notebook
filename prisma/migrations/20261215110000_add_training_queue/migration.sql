-- 训练队列：每日训练计划配置与任务清单
-- CREATE TABLE 语句由 prisma migrate diff 生成后手工校对，SQLite 语法

-- SQLite 不支持直接添加带非空默认值以外约束的表级变更，此处均为新表，直接 CREATE
CREATE TABLE "TrainingConfig" (
    "userId" TEXT NOT NULL PRIMARY KEY,
    "dailyCount" INTEGER NOT NULL DEFAULT 10,
    "weakRatio" INTEGER NOT NULL DEFAULT 60,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "TrainingConfig_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "TrainingQueueItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "errorItemId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'weak',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TrainingQueueItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TrainingQueueItem_errorItemId_fkey" FOREIGN KEY ("errorItemId") REFERENCES "ErrorItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "TrainingQueueItem_userId_errorItemId_date_key" ON "TrainingQueueItem"("userId", "errorItemId", "date");
CREATE INDEX "TrainingQueueItem_userId_date_idx" ON "TrainingQueueItem"("userId", "date");
