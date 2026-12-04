import { toNextJsHandler } from "better-auth/next-js";
import { auth, authDbReady } from "@/server/auth/auth";

// Sign-in, sign-out and Google's return all come through here: reopen the database connection first
// when an earlier attempt failed (see authDbReady).
export const { GET, POST } = toNextJsHandler(async (request: Request) => {
  await authDbReady();
  return auth.handler(request);
});
