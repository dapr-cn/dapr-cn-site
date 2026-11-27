// Minimal argument parsing for the official-sync commands: `--name value`, `--flag`, and positional words.
export function parseCli(argv) {
  const flags = {};
  const positionals = [];
  for (let index = 0; index < argv.length; index += 1) {
    const word = argv[index];
    // pnpm forwards a bare `--` that separates its own options from the script's; it carries no meaning here.
    if (word === '--') continue;
    if (!word.startsWith('--')) {
      positionals.push(word);
      continue;
    }
    const name = word.slice(2);
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) {
      flags[name] = true;
    } else {
      flags[name] = next;
      index += 1;
    }
  }
  return { flags, positionals };
}

/** Prints an error and sets a non-zero exit code. */
export function fail(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exitCode = code;
}
