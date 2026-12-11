export function sync(
    records: unknown[],
    snapshot: string,
    env: NodeJS.ProcessEnv,
    fetchImpl?: typeof fetch,
    options?: { existingModelOnly?: boolean; sleep?: (ms: number) => Promise<void> },
): Promise<unknown[]>
