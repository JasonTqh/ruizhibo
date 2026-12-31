import { NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";

// Keep class assignment and guardian binding stable through read marking or sending.
export async function lockActiveConversation(
  db: Prisma.TransactionClient,
  conversationId: string,
  actor: { teacherId: string } | { parentId: string },
) {
  const owner =
    "teacherId" in actor
      ? Prisma.sql`c."teacherId" = ${actor.teacherId}`
      : Prisma.sql`c."parentId" = ${actor.parentId}`;
  const matches = await db.$queryRaw<{ id: string }[]>`
    SELECT c.id FROM "Conversation" c
    JOIN "Student" s ON s.id = c."studentId"
    JOIN "Class" k ON k.id = s."classId" AND k."teacherId" = c."teacherId"
    JOIN "StudentGuardian" g ON g."studentId" = s.id AND g."parentId" = c."parentId"
    WHERE c.id = ${conversationId} AND ${owner} AND g.status = 'active'
    FOR SHARE OF s, k, g
  `;
  if (!matches.length)
    throw new NotFoundException("当前会话已不可用，请刷新会话列表");
}

export async function readConversation(
  db: Prisma.TransactionClient,
  conversationId: string,
  actor: { teacherId: string } | { parentId: string },
) {
  await lockActiveConversation(db, conversationId, actor);
  const reader = "teacherId" in actor ? actor.teacherId : actor.parentId;
  await db.message.updateMany({
    where: { conversationId, senderId: { not: reader }, readAt: null },
    data: { readAt: new Date() },
  });
  return {
    data: await db.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: "asc" },
    }),
  };
}
