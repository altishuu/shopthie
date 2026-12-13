import "server-only";
import { createPublicAccountHandlers } from "./handlers.ts";

// Shipped composition: no runtime configuration, authority or provider credentials.
export const closedPublicAccount = createPublicAccountHandlers({
  registration: "closed",
  recovery: false,
});
