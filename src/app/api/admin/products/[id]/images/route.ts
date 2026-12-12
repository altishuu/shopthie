import { changeProductImage } from "@/modules/product-catalog/images.server";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const form = await request.formData();
  const { id } = await params;
  form.set("product", id);
  const result = await changeProductImage(form);
  const status = result.status === "denied" ? 403 : result.status === "invalid" ? 400 : 200;
  return Response.json(result, { status });
}
