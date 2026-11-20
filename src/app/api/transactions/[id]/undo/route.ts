import { undoTransaction } from "@/lib/transactions/delete";

export async function POST(
  _request: Request,
  context: RouteContext<"/api/transactions/[id]/undo">,
) {
  const { id } = await context.params;
  return undoTransaction(id);
}
