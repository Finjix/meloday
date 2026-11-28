// Replaces the native addon only in the Worker bundle. All Worker database
// access must take place within the Durable Object's request or alarm context.
export default class NativeDatabaseUnavailable {
  constructor() {
    throw new Error("SQLite access requires a Meloday Durable Object context");
  }
}
