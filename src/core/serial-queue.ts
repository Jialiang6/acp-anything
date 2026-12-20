export class SerialQueue {
  private tail: Promise<void> = Promise.resolve();
  private pending = 0;
  private readonly limit: number;
  private readonly onError: (error: unknown) => void;

  constructor(
    limit = 20,
    onError: (error: unknown) => void = (error) => {
      console.error("[serial-queue]", error);
    },
  ) {
    this.limit = limit;
    this.onError = onError;
  }

  enqueue(task: () => Promise<void>): boolean {
    if (this.pending >= this.limit) return false;
    this.pending += 1;
    this.tail = this.tail
      .then(task)
      .catch((error: unknown) => this.onError(error))
      .finally(() => {
        this.pending -= 1;
      });
    return true;
  }

  drain(): Promise<void> {
    return this.tail;
  }
}
