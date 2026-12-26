import { createContext, useContext } from 'react'

export type Store = {
  user: any
  connections: any[]
  scenes: any[]
  runs: any[]
  projects: any[]
  publications: any[]
  grants: any[]
  crickets: any[]
  cricketRanking: any[]
  promptBook: any
  hostedSettings?: any
  refresh: () => Promise<void>
  logout: () => Promise<void>
  notify: (message: string, tone?: 'ok' | 'error') => void
}
export const StoreContext = createContext<Store>(null as any)
export const useStore = () => useContext(StoreContext)
export const statusText: Record<string, string> = {
  ready: '就绪', lobby: '合作大厅', running: '运行中', waiting: '等待真人', paused: '已暂停', completed: '已完成', failed: '异常', cancelled: '已终止',
  todo: '待认领', claimed: '已认领', doing: '进行中', review: '待审核', done: '已完成', blocked: '阻塞',
  pending: '待审批', conflict: '基线冲突', approved: '已批准', ready_connection: '可用',
}
export const time = (value?: string) => value ? new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '尚未'
