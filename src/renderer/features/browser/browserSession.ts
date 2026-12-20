/** Private App lifetime only. Screen namespaces never share folder/search/selection state. */
export class BrowserSession {
  private readonly values = new Map<string, unknown>();
  read<T>(key: string, fallback: T): T {
    return this.values.has(key) ? (this.values.get(key) as T) : fallback;
  }
  write(key: string, value: unknown): void {
    this.values.delete(key);
    this.values.set(key, value);
    while (this.values.size > 64) {
      const oldest = this.values.keys().next().value;
      if (oldest === undefined) break;
      this.values.delete(oldest);
    }
  }
}
