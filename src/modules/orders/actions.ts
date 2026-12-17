"use server";
import { changeOrder } from "./server";
import type { Place, Cancel } from "./policy";
export async function changeOrderAction(command: Place | Cancel) {
  return changeOrder(command);
}
