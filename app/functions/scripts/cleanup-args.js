'use strict';

const USAGE =
  'Usage: node scripts/cleanup-legacy-tokens.js --project <id> [--apply]';

/**
 * The project is always explicit and writing needs --apply. Anything not
 * understood is an error, so a typo never changes what runs.
 */
function parseArgs(argv) {
  let project = null;
  let apply = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--apply') {
      apply = true;
    } else if (argv[i] === '--project' && project === null) {
      project = argv[++i] ?? '';
    } else {
      return { error: `Unknown argument: ${argv[i]}` };
    }
  }
  if (!project || project.startsWith('-')) {
    return { error: '--project <id> is required' };
  }
  return { project, apply };
}

module.exports = { parseArgs, USAGE };
