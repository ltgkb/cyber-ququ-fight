export function createRuntime(dataDir: string, options?: any): Promise<{ core: any; runtime: any }>
export function handleApi(core: any, runtime: any, req: any, res: any): Promise<void>
export function apiPlugin(core: any, runtime: any): any
