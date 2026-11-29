/** Rounds floating-point display artifacts such as 0.8 * 100. */
export function displayNumber(value: number): string {
  return String(Number(value.toFixed(10)));
}
