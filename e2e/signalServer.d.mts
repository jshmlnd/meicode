export function startSignalServer(): Promise<{ port: number; rooms: Map<string, unknown>; close(): Promise<void> }>
