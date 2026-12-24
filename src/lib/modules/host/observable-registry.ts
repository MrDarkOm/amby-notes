export class ObservableRegistry {
  private version = 0
  private listeners = new Set<() => void>()

  getVersion(): number {
    return this.version
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  protected notify(): void {
    this.version += 1
    for (const listener of this.listeners) {
      listener()
    }
  }
}
