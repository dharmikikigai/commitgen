import { execSync, execFileSync } from 'node:child_process';
import { program } from 'commander';
import chalk from 'chalk';
import { select, input } from '@inquirer/prompts';
import ora from 'ora';

function checkClaudeCLI() {
  try {
    execFileSync('claude', ['--version'], { stdio: 'pipe' });
  } catch {
    console.error(chalk.red('Error: Claude Code CLI is not installed or not in PATH.'));
    console.error(chalk.dim('Install it from: https://docs.anthropic.com/en/docs/claude-code'));
    process.exit(1);
  }
}

function getStagedDiff() {
  try {
    const diff = execSync('git diff --cached', { encoding: 'utf-8' });
    return diff.trim();
  } catch {
    console.error(chalk.red('Error: Not a git repository or git is not installed.'));
    process.exit(1);
  }
}

function buildPrompt(diff, short) {
  const format = short
    ? 'a single-line conventional commit message (type(scope): description). No body, no footer.'
    : `a conventional commit message with:
- A subject line in the format type(scope): description (max 72 chars)
- A blank line
- An optional body explaining what and why (wrap at 72 chars)

Only include a body if the changes are complex enough to warrant explanation.`;

  return `Based on the following git diff, generate ${format}

Use one of these types: feat, fix, docs, style, refactor, perf, test, build, ci, chore.
Only include a scope if it's clearly relevant.
Do NOT wrap the message in a code block or quotes. Output ONLY the raw commit message text, nothing else.

${diff}`;
}

async function generateMessage(diff, short) {
  const prompt = buildPrompt(diff, short);
  try {
    const result = execFileSync('claude', ['-p', prompt], {
      encoding: 'utf-8',
      maxBuffer: 10 * 1024 * 1024,
      timeout: 60000,
    });
    return result.trim();
  } catch (err) {
    if (err.killed) {
      throw new Error('Claude CLI timed out after 60 seconds.');
    }
    throw new Error(`Claude CLI failed: ${err.message}`);
  }
}

function formatBox(message) {
  const lines = message.split('\n');
  const maxLen = Math.max(...lines.map((l) => l.length));
  const width = Math.min(Math.max(maxLen + 4, 40), 80);
  const top = chalk.cyan('╭' + '─'.repeat(width - 2) + '╮');
  const bottom = chalk.cyan('╰' + '─'.repeat(width - 2) + '╯');
  const empty = chalk.cyan('│') + ' '.repeat(width - 2) + chalk.cyan('│');

  const body = lines.map((line) => {
    const padded = line.padEnd(width - 4);
    return chalk.cyan('│') + '  ' + chalk.white(padded) + chalk.cyan('│');
  });

  console.log();
  console.log(top);
  console.log(empty);
  body.forEach((l) => console.log(l));
  console.log(empty);
  console.log(bottom);
  console.log();
}

function commitChanges(message) {
  try {
    execFileSync('git', ['commit', '-m', message], { stdio: 'inherit' });
    return true;
  } catch {
    return false;
  }
}

async function promptUser(message, dryRun) {
  while (true) {
    const action = await select({
      message: 'What would you like to do?',
      choices: [
        { name: 'Commit', value: 'commit', description: 'Create the commit with this message' },
        { name: 'Edit', value: 'edit', description: 'Edit the message before committing' },
        { name: 'Regenerate', value: 'regenerate', description: 'Generate a new message' },
        { name: 'Cancel', value: 'cancel', description: 'Abort without committing' },
      ],
    });

    switch (action) {
      case 'commit':
        if (dryRun) {
          console.log(chalk.yellow('\n[dry-run] Would commit with message:'));
          console.log(chalk.dim(message));
        } else {
          const ok = commitChanges(message);
          if (ok) {
            console.log(chalk.green('\nCommit created successfully!'));
          } else {
            console.error(chalk.red('\nFailed to create commit.'));
          }
        }
        return null;

      case 'edit': {
        const edited = await input({
          message: 'Edit commit message:',
          default: message,
        });
        const trimmed = edited.trim();
        if (trimmed) {
          message = trimmed;
          formatBox(message);
        }
        break;
      }

      case 'regenerate':
        return 'regenerate';

      case 'cancel':
        console.log(chalk.dim('\nCancelled.'));
        return null;
    }
  }
}

export async function run() {
  program
    .name('commitgen')
    .description('AI-powered commit message generator using Claude Code')
    .version('1.0.0')
    .option('-s, --short', 'Generate a short single-line commit message')
    .option('-d, --dry-run', 'Preview without actually committing')
    .parse();

  const opts = program.opts();

  checkClaudeCLI();

  const diff = getStagedDiff();
  if (!diff) {
    console.log(chalk.yellow('No staged changes found. Stage files with `git add` first.'));
    process.exit(0);
  }

  console.log(chalk.dim(`Found staged changes (${diff.split('\n').length} lines of diff)`));

  let shouldRegenerate = true;

  while (shouldRegenerate) {
    const spinner = ora({
      text: 'Generating commit message with Claude...',
      color: 'cyan',
    }).start();

    let message;
    try {
      message = await generateMessage(diff, opts.short);
      spinner.succeed('Commit message generated');
    } catch (err) {
      spinner.fail(err.message);
      process.exit(1);
    }

    formatBox(message);

    const result = await promptUser(message, opts.dryRun);
    shouldRegenerate = result === 'regenerate';
  }
}
