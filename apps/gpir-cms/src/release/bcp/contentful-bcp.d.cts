export function sync(
    records: unknown[],
    snapshot: string,
    env: NodeJS.ProcessEnv,
    fetchImpl?: typeof fetch,
    options?: { existingModelOnly?: boolean; maxOutputLength?: number; redirect?: 'manual'; entryLimit?: number; sleep?: (ms: number) => Promise<void> },
): Promise<unknown[]>
