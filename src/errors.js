// An expected failure with an HTTP status and a message that is safe to show the user.
export class WorkError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
