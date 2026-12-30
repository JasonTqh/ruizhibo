BEGIN;
ALTER TABLE "ResearchActivity" ADD COLUMN "attendanceTakenAt" TIMESTAMP(3);
ALTER TABLE "LessonPlan" ADD COLUMN "taughtAt" TIMESTAMP(3);
ALTER TABLE "TeachingRecord" ADD COLUMN "lessonPlanId" TEXT;
ALTER TABLE "HomeworkSubmission" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;
UPDATE "HomeworkSubmission" SET "revision" = 1
WHERE "submittedAt" IS NOT NULL OR "status" IN ('submitted', 'reviewed');

-- A legacy label is only evidence when both owners and classes match.
-- Keep ambiguous records and duplicates intact. Link the first unambiguous record.
WITH candidates AS (
  SELECT DISTINCT r."id", r."createdAt", p."id" AS plan_id
  FROM "TeachingRecord" r
  CROSS JOIN LATERAL unnest(r."tags") AS t(tag)
  JOIN "LessonPlan" p ON t.tag = 'lesson-plan:' || p."id"
    AND p."teacherId" = r."teacherId" AND p."classId" = r."classId"
), unambiguous AS (
  SELECT * FROM candidates WHERE "id" IN (
    SELECT "id" FROM candidates GROUP BY "id" HAVING COUNT(*) = 1
  )
), first_record AS (
  SELECT DISTINCT ON (plan_id) "id", plan_id
  FROM unambiguous ORDER BY plan_id, "createdAt", "id"
)
UPDATE "TeachingRecord" r SET "lessonPlanId" = f.plan_id
FROM first_record f WHERE r."id" = f."id";

UPDATE "LessonPlan" p SET "taughtAt" = r."createdAt"
FROM "TeachingRecord" r WHERE r."lessonPlanId" = p."id";

CREATE UNIQUE INDEX "TeachingRecord_lessonPlanId_key" ON "TeachingRecord"("lessonPlanId");
ALTER TABLE "TeachingRecord" ADD CONSTRAINT "TeachingRecord_lessonPlanId_fkey"
FOREIGN KEY ("lessonPlanId") REFERENCES "LessonPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;
COMMIT;
