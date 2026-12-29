import { serviceClient } from "@/lib/server/db";
import { requireStaff } from "@/lib/server/staff";

export const dynamic = "force-dynamic";

/** The saved 4x6 label PDF, staff only. It carries a customer's name and address: never cached. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireStaff("fulfill");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  const { data } = await serviceClient().from("shipping_labels").select("tracking_number, label_pdf").eq("order_id", id).is("cancelled_at", null).maybeSingle();
  if (!data?.label_pdf) return new Response("Not found", { status: 404 });
  return new Response(Buffer.from(data.label_pdf, "base64"), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="label-${data.tracking_number}.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
