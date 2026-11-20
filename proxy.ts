import { NextResponse, type NextRequest } from "next/server";

const protectedPrefixes = [
  "/dashboard",
  "/job-cards",
  "/expenses",
  "/users",
  "/api/job-cards",
  "/api/expenses",
  "/api/export",
];
const sessionCookieName = process.env.SESSION_COOKIE_NAME || "gw_session";

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const user = request.cookies.get(sessionCookieName)?.value;

  const isProtectedPath = protectedPrefixes.some((prefix) =>
    pathname.startsWith(prefix),
  );

  if (!user && isProtectedPath) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/login";
    return NextResponse.redirect(redirectUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/job-cards/:path*",
    "/expenses/:path*",
    "/users/:path*",
    "/api/job-cards/:path*",
    "/api/expenses/:path*",
    "/api/export/:path*",
    "/login",
  ],
};
