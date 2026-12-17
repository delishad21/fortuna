import { databaseContext } from "./database-context";
import { ledgerScoped } from "./ledger-scope";
import { PrismaClient } from "@prisma/client";

const prismaClientSingleton = () => {
  return new PrismaClient();
};

declare global {
  var prismaGlobal: undefined | ReturnType<typeof prismaClientSingleton>;
}

const prisma = globalThis.prismaGlobal ?? prismaClientSingleton();

// Domain services may join an outer approval transaction without opening a second connection.
// Every client it hands out leaves split parents and entries waiting for review out of
// transaction reads (ledger-scope.ts).
const scopedRoot = ledgerScoped(prisma);
const scopedPrisma: PrismaClient = new Proxy(prisma, {
  get(_target, property) {
    const context = databaseContext.getStore();
    const client =
      context?.client && context.client !== scopedPrisma ? ledgerScoped(context.client) : scopedRoot;
    if (property === "$transaction" && context?.transaction) {
      return (work: unknown) =>
        typeof work === "function"
          ? work(client)
          : Promise.all(work as Promise<unknown>[]);
    }
    const value = Reflect.get(client, property);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
export default scopedPrisma;

if (process.env.NODE_ENV !== "production") globalThis.prismaGlobal = prisma;
