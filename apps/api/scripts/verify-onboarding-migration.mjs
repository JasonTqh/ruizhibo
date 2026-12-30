// Run with PGLITE_MODULE pointing to an isolated installation of @electric-sql/pglite.
// Never reads DATABASE_URL or connects to an existing database.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
const { PGlite } = await import(
  process.env.PGLITE_MODULE || "@electric-sql/pglite"
);
const db = new PGlite();
const root = new URL("../prisma/migrations/", import.meta.url);
const target = "20261112060000_teacher_onboarding";
for (const name of (await readdir(root)).sort()) {
  if (name >= target || name === "migration_lock.toml") continue;
  await db.exec(await readFile(new URL(`${name}/migration.sql`, root), "utf8"));
}
await db.exec(`
  INSERT INTO "User" (id, role, name, phone, "wechatOpenid", "updatedAt") VALUES
  ('old-teacher', 'teacher', 'Historical teacher', '13800000001', 'wx-existing', now()),
  ('parent', 'parent', 'Parent', '13800000001', 'wx-existing', now()),
  ('admin', 'admin', 'Admin', NULL, NULL, now());
  INSERT INTO "Campus" (id,name,"updatedAt") VALUES ('campus','Campus',now());
  INSERT INTO "Class" (id,name,"campusId","teacherId","updatedAt") VALUES ('class','Class','campus','old-teacher',now());
  INSERT INTO "Student" (id,name,"classId","updatedAt") VALUES ('student','Fixture Student','class',now());
  INSERT INTO "TrainingAssignment" (id,"teacherId","campusId","roundNumber","dueAt","updatedAt") VALUES ('old-training','old-teacher','campus',1,now(),now());
  INSERT INTO "TrainingSafetyCredential" (id,"teacherId","campusId",status,"validUntil","updatedAt") VALUES ('safety','old-teacher','campus','valid',now()+interval '1 year',now());
`);
const snapshots = {};
for (const name of [
  "User",
  "Class",
  "Student",
  "TrainingAssignment",
  "TrainingSafetyCredential",
])
  snapshots[name] = (
    await db.query(`SELECT * FROM "${name}" ORDER BY id`)
  ).rows;
await db.exec(await readFile(new URL(`${target}/migration.sql`, root), "utf8"));
for (const [name, before] of Object.entries(snapshots)) {
  const after = (await db.query(`SELECT * FROM "${name}" ORDER BY id`)).rows;
  for (let i = 0; i < before.length; i++)
    for (const key of Object.keys(before[i]))
      assert.deepEqual(
        after[i][key],
        before[i][key],
        `${name}.${key} preserved`,
      );
}
assert.equal(
  (
    await db.query(
      `SELECT "legacyTeacherAccess" FROM "User" WHERE id='old-teacher'`,
    )
  ).rows[0].legacyTeacherAccess,
  true,
);
assert.equal(
  (await db.query(`SELECT "legacyTeacherAccess" FROM "User" WHERE id='parent'`))
    .rows[0].legacyTeacherAccess,
  false,
);
await db.exec(
  `INSERT INTO "User" (id,role,name,phone,"wechatOpenid","employmentStatus","updatedAt") VALUES ('new','teacher','New','13800000003','wx-new','prehire',now());`,
);
assert.equal(
  (await db.query(`SELECT "legacyTeacherAccess" FROM "User" WHERE id='new'`))
    .rows[0].legacyTeacherAccess,
  false,
);
await assert.rejects(
  db.exec(
    `INSERT INTO "User" (id,role,name,phone,"updatedAt") VALUES ('duplicate','teacher','Duplicate','13800000003',now());`,
  ),
  /unique/i,
);
await assert.rejects(
  db.exec(
    `INSERT INTO "User" (id,role,name,"wechatOpenid","updatedAt") VALUES ('duplicate','teacher','Duplicate','wx-new',now());`,
  ),
  /unique/i,
);
await db.exec(
  `INSERT INTO "TrainingAssignment" (id,"teacherId",scope,"roundNumber","dueAt","updatedAt","activeSlot") VALUES ('central','new','central',1,now(),now(),'new');`,
);
await assert.rejects(
  db.exec(
    `INSERT INTO "TrainingAssignment" (id,"teacherId",scope,"campusId","roundNumber","dueAt","updatedAt") VALUES ('bad','new','central','campus',2,now(),now());`,
  ),
  /scope_campus_check/,
);
await assert.rejects(
  db.exec(
    `INSERT INTO "TrainingAssignment" (id,"teacherId","roundNumber","dueAt","updatedAt") VALUES ('bad','new',2,now(),now());`,
  ),
  /scope_campus_check/,
);
await assert.rejects(
  db.exec(
    `INSERT INTO "TrainingAssignment" (id,"teacherId",scope,"roundNumber","dueAt","updatedAt","activeSlot") VALUES ('duplicate','new','central',2,now(),now(),'new');`,
  ),
  /unique/i,
);
await db.exec(
  `INSERT INTO "TeacherPlacement" (id,"teacherId","campusId",position,"createdById") VALUES ('placement','new','campus','teacher','admin');`,
);
await assert.rejects(
  db.exec(
    `INSERT INTO "TeacherPlacement" (id,"teacherId","campusId",position,"createdById") VALUES ('duplicate','new','campus','teacher','admin');`,
  ),
  /unique/i,
);
await db.exec(
  `INSERT INTO "TeacherInvitation" (id,"tokenDigest","createdById","expiresAt","maxUses") VALUES ('invite','digest','admin',now()+interval '1 day',1);`,
);
await db.exec(
  `INSERT INTO "TeacherInvitationUse" (id,"invitationId","teacherId") VALUES ('use','invite','new');`,
);
await assert.rejects(
  db.exec(
    `INSERT INTO "TeacherInvitationUse" (id,"invitationId","teacherId") VALUES ('duplicate','invite','new');`,
  ),
  /unique/i,
);
await assert.rejects(
  db.exec(`UPDATE "TeacherInvitation" SET "usedCount"=2 WHERE id='invite';`),
  /usage_check/,
);
await db.close();
console.log(
  "PASS: full migration replay, historical data preservation, role identities, central scope, placement and invitation uniqueness/limits",
);
