import { NextResponse, type NextRequest } from "next/server";
import { ZodError, type z } from "zod";
import { SESSION_COOKIE, userFromSession, type CurrentUser } from "./auth";
import { AppError } from "./db";

/**
 * Wraps a route handler: session auth, same-origin check for mutations (CSRF defence on top of
 * SameSite=Lax cookies), and error mapping to RFC 9457-style problem responses.
 */

type Params = Record<string, string>;
interface Ctx<P extends Params> {
  req: NextRequest;
  user: CurrentUser;
  params: P;
}

export function problem(status: number, code: string, message: string, details?: unknown) {
  return NextResponse.json({ type: code, title: message, status, details }, { status });
}

export function toResponse(err: unknown) {
  if (err instanceof AppError) return problem(err.status, err.code, err.message, err.details);
  if (err instanceof ZodError) {
    return problem(422, "validation_error", "Some fields are invalid.",
      err.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
  }
  if (err && typeof err === "object" && "code" in err && (err as { code: string }).code === "22P02") {
    return problem(404, "not_found", "Not found");
  }
  console.error(err);
  return problem(500, "internal_error", "Something went wrong.");
}

export function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site";
  try {
    return new URL(origin).host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  } catch {
    return false;
  }
}

export function route<P extends Params = Params>(handler: (ctx: Ctx<P>) => Promise<unknown>) {
  return async (req: NextRequest, context: { params: Promise<P> }) => {
    try {
      if (req.method !== "GET" && req.method !== "HEAD" && !sameOrigin(req)) {
        return problem(403, "bad_origin", "Cross-origin request refused.");
      }
      const user = await userFromSession(req.cookies.get(SESSION_COOKIE)?.value);
      if (!user) return problem(401, "unauthenticated", "Sign in to continue.");
      const params = (await context.params) ?? ({} as P);
      const result = await handler({ req, user, params });
      if (result instanceof Response) return result;
      return NextResponse.json(result ?? { ok: true });
    } catch (err) {
      return toResponse(err);
    }
  };
}

export async function body<S extends z.ZodType>(req: NextRequest, schema: S): Promise<z.output<S>> {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    throw new AppError(400, "bad_json", "Request body must be JSON.");
  }
  return schema.parse(json);
}
