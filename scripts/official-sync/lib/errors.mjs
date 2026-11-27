/** A source (`pages` or `blog`) could not be read or parsed. The other source is still read. */
export class SourceError extends Error {
  constructor(source, message) {
    super(`${source}: ${message}`);
    this.name = 'SourceError';
    this.source = source;
  }
}
