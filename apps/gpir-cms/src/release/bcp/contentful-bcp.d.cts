export function sync(
    records: unknown[],
    snapshot: string,
    env: NodeJS.ProcessEnv,
    fetchImpl?: typeof fetch,
    options?: { existingModelOnly?: boolean; maxOutputLength?: number; redirect?: 'manual'; recordLimit?: number; sleep?: (ms: number) => Promise<void> },
): Promise<unknown[]>

export function syncSecondarySummary(
    approved: { publicationId: string; entryId: string | null; canonicalUrl: string; supabaseRecordId: string; summary: string },
    env: NodeJS.ProcessEnv,
    fetchImpl?: typeof fetch,
    options?: { redirect?: 'manual'; sleep?: (ms: number) => Promise<void>; beforeUpdate?: () => Promise<void> },
): Promise<{ entryId: string; digest: string; outcome: 'UNCHANGED' | 'UPDATED' }>
