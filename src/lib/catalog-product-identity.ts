// Newly authored items use the literal URL segment as their product ID.
export function validProductSlug(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 80 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*(?![\s\S])/.test(value)
  );
}

export const standardVariantId = "standard";
export const standardVariantLabel = "Standard";
export const maxDemoStock = 5;
