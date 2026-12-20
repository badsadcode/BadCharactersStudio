/**
 * Most tests here are long stretches of pure computation. Run back to back they never let the event
 * loop turn, so the worker can't answer the runner and it gives up ("Timeout calling onTaskUpdate"),
 * losing results. One breath after every test keeps the line open.
 */
import { afterEach } from 'vitest';

afterEach(() => new Promise<void>((done) => setTimeout(done, 0)));
