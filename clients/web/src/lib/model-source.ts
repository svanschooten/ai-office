/** Where a position's model comes from, in words (ADR-040). */
export function modelSource(
  position: {
    backend?: string | undefined;
    model?: string | undefined;
    modelKept?: boolean | undefined;
  },
  ceo: { backend: string; model: string } | undefined
): string {
  const { backend, model, modelKept } = position;
  if (backend === undefined && model === undefined) {
    if (ceo === undefined) return 'As the CEO';
    return ceo.backend === ''
      ? 'As the CEO (no model connected yet)'
      : `As the CEO (${ceo.model} on ${ceo.backend})`;
  }
  const named = `${model ?? ceo?.model ?? "the CEO's model"} on ${backend ?? ceo?.backend ?? "the CEO's backend"}`;
  return modelKept === true ? `${named}, kept from before 0.9.0` : named;
}
