-- 错题表新增教材单元字段：支持「四年级上册 + 第2单元」式筛选与按单元组合出卷
ALTER TABLE "ErrorItem" ADD COLUMN "unit" TEXT;
-- 单元筛选常用索引：按用户 + 单元检索
CREATE INDEX "ErrorItem_userId_unit_idx" ON "ErrorItem"("userId", "unit");
