// The run's error type.

/** An illegal action, or a call that does not fit the run's current state. */
export class RunError extends Error {
  readonly action: string;
  constructor(action: string, message: string) {
    super(`${action}: ${message}`);
    this.name = 'RunError';
    this.action = action;
  }
}
