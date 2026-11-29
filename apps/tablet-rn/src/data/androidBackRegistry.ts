/** 返回键显式优先级：弹窗 > 看图 > 抽屉 > 沉浸 > 局部工具 > 根路由。 */
export class AndroidBackRegistry {
  private next = 0;
  private entries = new Map<number, { priority: number; handler: () => boolean }>();
  add(priority: number, handler: () => boolean): () => void {
    const id = ++this.next;
    this.entries.set(id, { priority, handler });
    return () => { this.entries.delete(id); };
  }
  dispatch(): boolean {
    const entries = [...this.entries.entries()].sort((a,b) => b[1].priority - a[1].priority || b[0] - a[0]);
    for (const [, entry] of entries) if (entry.handler()) return true;
    return false;
  }
}
