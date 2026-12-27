import { createContainer } from "@/container";
import { evalProfileSchema } from "@/application/accounts";
import { migrate } from "@/infrastructure/migrate";

export const testUrl = process.env.TEST_DATABASE_URL ?? "postgres://twiggy@127.0.0.1:5544/twiggy_test";
export const makeContainer = (o: { stageSeconds?: number; confirmationTtlSeconds?: number } = {}) =>
  createContainer({ databaseUrl: testUrl, stageSeconds: 3600, confirmationTtlSeconds: 600, ...o });
export const prepare = (c: ReturnType<typeof makeContainer>) => migrate(c.db);
export async function newUser(c: ReturnType<typeof makeContainer>, profile: Record<string, unknown> = {}) {
  const token = await c.accounts.createEvalUser(evalProfileSchema.parse({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500, ...profile }));
  return (await c.accounts.authenticate(token))!;
}
export const code = (p: Promise<unknown>) => p.then(() => "OK", (e) => e.code ?? e.message);
