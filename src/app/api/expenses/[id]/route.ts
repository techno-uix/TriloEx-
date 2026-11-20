import { deleteTransaction } from "@/lib/transactions/delete";

export async function DELETE(
  request: Request,
  context: RouteContext<"/api/expenses/[id]">,
) {
  const { id } = await context.params;
  return deleteTransaction(request, id);
}
