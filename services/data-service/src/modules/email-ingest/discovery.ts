import prisma from "../../lib/prisma";

/**
 * The user's choices about senders: an ignored sender's emails are dropped by
 * the email reader before any parsing or AI. Kept apart from the reader so
 * the review queue can record an answer without loading it.
 */

const normal = (sender: string) => sender.trim().toLowerCase();

export async function ignoreSender(userId: string, sender: string) {
  const address = normal(sender);
  const state = await prisma.emailIngestState.upsert({
    where: { userId },
    create: { userId, ignoredSenders: [address] },
    update: {},
  });
  if (!state.ignoredSenders.includes(address))
    await prisma.emailIngestState.update({ where: { userId }, data: { ignoredSenders: [...state.ignoredSenders, address] } });
  return address;
}

export async function unignoreSender(userId: string, sender: string) {
  const address = normal(sender);
  const state = await prisma.emailIngestState.findUnique({ where: { userId } });
  if (state?.ignoredSenders.includes(address))
    await prisma.emailIngestState.update({
      where: { userId },
      data: { ignoredSenders: state.ignoredSenders.filter((item) => item !== address) },
    });
  return address;
}
