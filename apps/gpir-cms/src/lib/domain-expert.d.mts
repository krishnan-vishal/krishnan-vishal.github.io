export const expertPrefix: 'gpir-expert:'
export function expertError(key: string, value: unknown, role: string | null, now?: Date): string | null

export function calculateExpertTenure(periods: unknown, asOf: unknown): { days: number; completedYears: number; asOf: string }
