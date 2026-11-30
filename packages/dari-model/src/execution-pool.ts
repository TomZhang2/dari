type Executor = {
    request(request: unknown, signal?: AbortSignal): Promise<unknown>;
    close(): void;
};

type Work = {
    request: unknown;
    signal?: AbortSignal;
    abort?: () => void;
    resolve(value: any): void;
    reject(error: unknown): void;
};

export class ExecutionPool {
    private readonly workers = new Set<Executor>();
    private readonly idle = new Set<Executor>();
    private readonly waiting: Work[] = [];
    private closed = false;

    private readonly capacity: number;
    private readonly create: (onClose: () => void) => Executor;

    constructor(capacity: number, create: (onClose: () => void) => Executor) {
        this.capacity = capacity;
        this.create = create;
    }

    request(request: unknown, signal?: AbortSignal): Promise<any> {
        signal?.throwIfAborted();
        if (this.closed) throw Error('DARI execution pool is closed');
        return new Promise((resolve, reject) => {
            const work: Work = {request, signal, resolve, reject};
            work.abort = () => {
                const index = this.waiting.indexOf(work);
                if (index < 0) return;
                this.waiting.splice(index, 1);
                reject(signal?.reason);
            };
            signal?.addEventListener('abort', work.abort, {once: true});
            this.waiting.push(work);
            this.dispatch();
        });
    }

    private dispatch() {
        while (!this.closed && this.waiting.length) {
            let worker = this.idle.values().next().value;
            if (!worker && this.workers.size >= this.capacity) return;
            const work = this.waiting.shift()!;
            work.signal?.removeEventListener('abort', work.abort!);
            try {
                if (!worker) {
                    const created = this.create(() => {
                        this.workers.delete(created);
                        this.idle.delete(created);
                    });
                    this.workers.add(created);
                    worker = created;
                }
                this.idle.delete(worker);
                const active = worker;
                void Promise.resolve().then(() => active.request(work.request, work.signal))
                    .then(work.resolve, work.reject).finally(() => {
                        if (this.workers.has(active)) this.idle.add(active);
                        this.dispatch();
                    });
            } catch (error) {
                work.reject(error);
            }
        }
    }

    close() {
        this.closed = true;
        for (const work of this.waiting.splice(0)) {
            work.signal?.removeEventListener('abort', work.abort!);
            work.reject(Error('DARI execution pool is closed'));
        }
        for (const worker of this.workers) worker.close();
        this.workers.clear();
        this.idle.clear();
    }
}
