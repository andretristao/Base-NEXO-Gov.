import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(req: NextRequest, ctx: RouteContext<"/[orgao]/central/sair">) {
  const { orgao: slug } = await ctx.params;
  const supabase = await createClient();
  await supabase.auth.signOut();
  return NextResponse.redirect(new URL(`/${slug}/central`, req.url), { status: 303 });
}
