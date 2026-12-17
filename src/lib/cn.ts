/**
 * Lightweight class name combiner for conditional Tailwind classes.
 */
export function cn(
  ...inputs: Array<string | false | null | undefined>
): string {
  return inputs.filter(Boolean).join(" ");
}
