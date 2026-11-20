import {
  GET as getTransactions,
  POST as createTransaction,
} from "@/app/api/expenses/route";

export async function GET(request: Request) {
  return getTransactions(request);
}

export async function POST(request: Request) {
  return createTransaction(request);
}
